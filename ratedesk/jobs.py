"""One in-memory estimate per tab. The rate library is the only durable application data."""

from collections import Counter, defaultdict
from contextlib import closing
from threading import BoundedSemaphore, Event, RLock, Thread
from time import time

from . import excel
from .gemini import LookupFailure, RetryLater
from .rates import EDITIONS, ZONES, compatible, integer, section_for, signature


class Job:
    def __init__(self, sheets, db, ai, slots):
        self.lock = RLock()
        self.sheets = sheets
        self.db, self.ai, self.slots = db, ai, slots
        self.rows = []
        self.state = "mapping"
        self.message = ""
        self.until = 0
        self.last = time()
        self.cancel = Event()
        self.online = False
        self.edition = "revised"
        self.zone = "all"
        self.version = 0
        self.calls = 0
        self.groups = defaultdict(list)

    @property
    def busy(self):
        return self.state in ("working", "waiting")

    def begin(self, cfg):
        with self.lock:
            if self.state != "mapping":
                raise ValueError("This workbook was already submitted.")
            if cfg.get("edition") not in EDITIONS or cfg.get("zone") not in [
                "all",
                *ZONES,
            ]:
                raise ValueError("Invalid region or schedule.")
            self.edition = cfg["edition"]
            self.zone = cfg["zone"]
            self.rows = excel.mapped(self.sheets, cfg["sheets"])
            self.sheets = None
            for row in self.rows:
                if not row["invalid"]:
                    self.groups[signature(row)].append(row["id"])
            self.online = bool(cfg.get("online")) and bool(self.ai.keys)
            self.launch(list(self.groups.values()), self.online)

    def info(self):
        with self.lock:
            counts = Counter(r["state"] for r in self.rows)
            return dict(
                state=self.state,
                total=len(self.rows),
                processed=len(self.rows) - counts["queued"],
                counts=counts,
                edition=self.edition,
                zone=self.zone,
                version=self.version,
                calls=self.calls,
                online=self.online,
                until=self.until,
                message=self.message,
            )

    def page(self, params):
        start = integer(params.get("cursor", 0), 0, len(self.rows))
        q = params.get("q", "").casefold().strip()
        status = params.get("state", "")
        with self.lock:
            matches = [
                r
                for r in self.rows
                if (not status or r["state"] == status)
                and (
                    not q
                    or q
                    in (
                        r["code"]
                        + " "
                        + r["description"]
                        + " "
                        + (r["rate"] or {}).get("code", "")
                    ).casefold()
                )
            ]
            return dict(
                items=matches[start : start + 30],
                total=len(matches),
                next=start + 30 if start + 30 < len(matches) else None,
                version=self.version,
            )

    def put(self, ids, state, note="", rate=None, candidate=None):
        with self.lock:
            for i in ids:
                self.rows[i] = {
                    **self.rows[i],
                    "state": state,
                    "note": note,
                    "rate": rate,
                    "candidate": candidate,
                }
            self.version += 1

    def launch(self, groups, online=True, force=False, section=""):
        if self.busy:
            raise ValueError("Processing is already in progress.")
        self.cancel.clear()
        self.state = "working"
        self.message = "Checking the rate library"
        self.until = 0
        Thread(
            target=self.worker, args=(groups, online, force, section), daemon=True
        ).start()

    def retry(self, data):
        with self.lock:
            if not self.rows or self.busy:
                raise ValueError("Wait for processing to finish.")
            groups = []
            sec = data.get("section", "")
            if "id" in data:
                i = integer(data["id"], 0, len(self.rows) - 1)
                if not self.rows[i]["invalid"]:
                    groups = [[i]]
            else:
                for ids in self.groups.values():
                    pending = [i for i in ids if not self.rows[i]["rate"]]
                    if pending:
                        groups.append(pending)
            if not groups:
                raise ValueError("There are no eligible rows to retry.")
            force = "id" in data
            if force and not self.online:
                raise ValueError("Online lookup is disabled for this estimate.")
            for g in groups:
                if not force:
                    self.put(g, "queued")
            self.launch(groups, self.online, force, sec)

    def select(self, data):
        with self.lock:
            if self.busy or not self.rows:
                raise ValueError("Wait for processing to finish.")
            i = integer(data["id"], 0, len(self.rows) - 1)
            row = self.rows[i]
            if row["invalid"]:
                raise ValueError("Correct the input row and upload again.")
            if data.get("clear"):
                self.put([i], "review", "Cleared for manual review.")
                return
            ids = self.groups[signature(row)] if data.get("duplicates") else [i]
            rate = self.db.approve(
                self.edition,
                row,
                data["rate_id"],
                data["updated"],
                bool(data.get("remember")),
            )
            self.put(ids, "approved", "Confirmed by operator.", rate)

    def mark_review(self, ids, reason, candidate=None):
        # A failed manual refresh must not remove an already accepted price.
        with self.lock:
            previous = self.rows[ids[0]].get("rate")
            if previous is not None and candidate is None:
                self.put(
                    ids,
                    self.rows[ids[0]]["state"],
                    "Previous price retained. " + reason,
                    previous,
                )
            else:
                self.put(ids, "review", reason, candidate=candidate)

    def lookup(self, sec, items):
        tries = 0
        while not self.cancel.is_set():
            try:
                self.state = "working"
                self.until = 0
                self.message = "Reading PWD chapter " + sec + " with Gemini"
                answer = self.ai.lookup(self.edition, sec, items)
                self.calls += 1
                return answer
            except RetryLater as e:
                pacing = str(e).startswith("Waiting for")
                if not pacing:
                    tries += 1
                if tries > 4:
                    raise LookupFailure(
                        "Automatic retries paused. Check API limits and retry remaining rows."
                    ) from None
                delay = max(0.1, e.seconds) if pacing else max(e.seconds, 2**tries)
                self.until = time() + delay
                self.message = str(e)
                self.state = "waiting"
                if self.cancel.wait(delay):
                    break
        return {}

    def worker(self, groups, online, force, section):
        trouble = ""
        try:
            with self.slots:
                todo = defaultdict(list)
                items = (self.rows[g[0]] for g in groups)
                with closing(self.db.lookup(self.edition, items)) as matches:
                    for ids in groups:
                        if self.cancel.is_set():
                            return
                        item = self.rows[ids[0]]
                        rate, exact = (None, False) if force else next(matches)
                        if exact:
                            self.put(
                                ids, "library", "Matched in the rate library.", rate
                            )
                        elif rate:
                            self.put(
                                ids,
                                "review",
                                "Check the schedule entry, unit and specification.",
                                candidate=rate,
                            )
                        elif online and self.ai.keys:
                            todo[section or section_for(item)].append(ids)
                        else:
                            self.put(
                                ids,
                                "review",
                                "No library match. "
                                + (
                                    "Enable online lookup."
                                    if self.ai.keys
                                    else "Configure Gemini or select a rate."
                                ),
                            )
                for sec, bucket in todo.items():
                    for start in range(0, len(bucket), self.ai.size):
                        if self.cancel.is_set():
                            return
                        batch = bucket[start : start + self.ai.size]
                        queries = {g[0]: self.rows[g[0]] for g in batch}
                        try:
                            answer = self.lookup(sec, queries)
                        except LookupFailure as exc:
                            trouble = str(exc)
                            for ids in batch:
                                self.mark_review(ids, trouble)
                            if any(
                                x in trouble
                                for x in ("key", "rejected", "Automatic retries")
                            ):
                                return
                            continue
                        if self.cancel.is_set():
                            return
                        for ids in batch:
                            item = queries[ids[0]]
                            proposed = answer.get(ids[0])
                            if not proposed:
                                self.mark_review(
                                    ids,
                                    "No single supported match. Add specifications or search the library.",
                                )
                                continue
                            try:
                                rate = self.db.save(proposed, proposed_for=item)
                            except ValueError:
                                self.mark_review(
                                    ids, "The returned rates could not be validated."
                                )
                                continue
                            if (
                                rate["state"] != "pending"
                                and proposed["match"] == "exact"
                                and compatible(item, rate)
                                and (
                                    item["code"]
                                    or item["description"].casefold()
                                    == rate["description"].casefold()
                                )
                            ):
                                self.put(
                                    ids,
                                    "gemini",
                                    "Gemini located an existing library rate.",
                                    rate,
                                )
                            else:
                                self.put(
                                    ids,
                                    "review",
                                    "Compare the PDF and approve this suggestion before use.",
                                    candidate=rate,
                                )
        except Exception as exc:
            trouble = (
                "Processing stopped (" + type(exc).__name__ + "). Retry remaining rows."
            )
        finally:
            with self.lock:
                if self.cancel.is_set():
                    trouble = "Processing stopped. Completed prices were retained."
                pending = [r["id"] for r in self.rows if r["state"] == "queued"]
                if pending:
                    self.put(pending, "review", trouble or "Lookup incomplete.")
                self.state = "done"
                self.message = trouble
                self.until = 0
                self.last = time()
                self.version += 1


class Jobs:
    def __init__(self, db, ai, ttl, *, hosted=False):
        self.db, self.ai, self.ttl = db, ai, ttl
        self.lock = RLock()
        self.slots = BoundedSemaphore(1 if hosted else 2)
        self.capacity = 2 if hosted else 4
        self.jobs = {}
        Thread(target=self.cleanup, daemon=True).start()

    def cleanup(self):
        while True:
            Event().wait(45)
            with self.lock:
                for k, v in list(self.jobs.items()):
                    if not v.busy and time() - v.last > self.ttl:
                        self.jobs.pop(k, None)

    def drop(self, key):
        with self.lock:
            j = self.jobs.pop(key, None)
            if j:
                j.cancel.set()

    def check_capacity(self, key):
        with self.lock:
            if key in self.jobs and self.jobs[key].busy:
                raise ValueError("Stop the current job before replacing it.")
            if key not in self.jobs and len(self.jobs) >= self.capacity:
                raise ValueError(
                    "Close an inactive estimate using Clear before starting another."
                )

    def create(self, key, sheets):
        with self.lock:
            self.check_capacity(key)
            job = Job(sheets, self.db, self.ai, self.slots)
            self.jobs[key] = job
            return job

    def get(self, key):
        with self.lock:
            job = self.jobs.get(key)
            if job:
                job.last = time()
            return job
