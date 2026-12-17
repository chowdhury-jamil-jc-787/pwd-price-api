"""Search public PWD rates, review online suggestions and export a current estimate."""

import re
from decimal import ROUND_HALF_UP, Decimal, localcontext
from itertools import islice
from threading import BoundedSemaphore, RLock
from time import monotonic

from flask import abort, jsonify, request

from . import excel
from .gemini import RetryLater
from .rates import EDITIONS, SECTIONS, clean, integer, norm, public, section_for

PAGE_SIZE = 16
CODE = re.compile(r"(?<![\w.])\d+(?:\.[\da-zA-Z]+){2,}(?![\w.])")
ALIASES = {
    "pendent": "pendant",
    "cables": "cable",
    "lights": "light",
    "fans": "fan",
    "switches": "switch",
    "sockets": "socket",
    "breakers": "breaker",
    "fittings": "fitting",
    "lamps": "lamp",
    "bulbs": "bulb",
    "amps": "a",
    "amp": "a",
    "watts": "w",
    "watt": "w",
    "earthing": "earth",
    "conduits": "conduit",
    "meters": "meter",
    "wires": "wire",
}


def tokens(text):
    text = re.sub(r"(?<=\d)(?=[a-z])", " ", norm(text).replace("×", "x"))
    return tuple(ALIASES.get(w, w) for w in re.findall(r"\d+(?:\.\d+)+|[^\W_]+", text))


def query_item(query):
    code = CODE.search(query)
    return {"code": code.group() if code else "", "description": query, "unit": ""}


def edition_of(value):
    if value not in EDITIONS:
        raise ValueError("Choose an existing PWD schedule.")
    return value


class Index:
    """Small read-through search index. Refresh on edits and periodically across instances."""

    def __init__(self, db):
        self.db = db
        self.lock = RLock()
        self.cache = {}

    def clear(self):
        with self.lock:
            self.cache.clear()

    def entries(self, edition):
        with self.lock:
            if edition in self.cache:
                expires, entries = self.cache[edition]
                if expires > monotonic():
                    return entries
            with self.db.connect() as conn:
                entries = []
                for row in conn.execute(
                    "SELECT * FROM rates WHERE edition=? ORDER BY id", (edition,)
                ):
                    item = public(row)
                    desc = tokens(item["description"])
                    words = frozenset(
                        (*desc, *tokens(item["context"]), *tokens(item["unit"]))
                    )
                    entries.append((item, norm(item["code"]), desc, words))
                links = {
                    r["fingerprint"]: r["rate_id"]
                    for r in conn.execute(
                        "SELECT fingerprint,rate_id FROM matches m JOIN rates r ON r.id=m.rate_id WHERE r.edition=?",
                        (edition,),
                    )
                }
            self.cache[edition] = monotonic() + 120, (entries, links)
            return entries, links

    def search(self, edition, q, cursor=0):
        phrase = norm(q)
        terms = tuple(dict.fromkeys(tokens(q)))
        if not terms or len(terms) > 24:
            raise ValueError(
                "Use an item name, specification or PWD code of up to 24 terms."
            )
        matches = []
        entries, links = self.entries(edition)
        remembered = links.get(self.db.fingerprint(edition, query_item(q)))
        for item, code, desc, words in entries:
            if code == phrase:
                score = 5000
            elif remembered == item["id"]:
                score = 4000
            elif code.startswith(phrase):
                score = 3000
            else:
                score = 0
                for t in terms:
                    if t in desc:
                        score += 24
                    elif t in words:
                        score += 10
                    elif code.startswith(t) and "." in t:
                        score += 50
                    elif (
                        len(t) >= 2
                        and not t[0].isdigit()
                        and any(w.startswith(t) for w in words)
                    ):
                        score += 4
                    else:
                        break
                else:
                    if desc[: len(terms)] == terms:
                        score += 80
                    matches.append((score, item))
                    continue
                continue
            matches.append((score, item))
        matches.sort(
            key=lambda pair: (-pair[0], pair[1]["state"] == "pending", pair[1]["id"])
        )
        end = cursor + PAGE_SIZE
        return {
            "items": [r for _, r in matches[cursor:end]],
            "total": len(matches),
            "next": end if end < len(matches) else None,
        }


def build_estimate(db, payload, strict=True):
    edition = edition_of(payload["edition"])
    lines = payload["items"]
    if not isinstance(lines, list) or not 1 <= len(lines) <= 3000:
        raise ValueError("Add between 1 and 3,000 items to the estimate.")
    by_id = {}
    for line in lines:
        key = integer(line["id"], 1, 2**63 - 1)
        if key in by_id:
            raise ValueError("Combine quantities for repeated items.")
        qty = str(line["qty"]).strip()
        if not re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,6})?", qty) or Decimal(qty) <= 0:
            raise ValueError(
                "Use positive quantities with up to eight whole digits and six decimals."
            )
        by_id[key] = (qty, line.get("updated"))
    rates = {}
    with db.connect() as conn:
        it = iter(by_id)
        while batch := list(islice(it, 400)):
            marks = ",".join("?" for _ in batch)
            for row in conn.execute(
                f"SELECT * FROM rates WHERE edition=? AND state!='pending' AND id IN ({marks})",
                (edition, *batch),
            ):
                rates[row["id"]] = public(row)
    rows = []
    missing = []
    totals = [Decimal(0)] * 4
    with localcontext() as ctx:
        ctx.prec = 40
        for key, (qty, stamp) in by_id.items():
            r = rates.get(key)
            if not r and not strict and payload.get("recover") is True:
                missing.append(key)
                continue
            if not r or (strict and r["updated"] != stamp):
                abort(
                    409,
                    "A rate changed or is unavailable. Refresh the rates and check totals before exporting.",
                )
            amounts = [
                (Decimal(str(rate)) * Decimal(qty)).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
                for rate in r["rates"]
            ]
            totals = [a + b for a, b in zip(totals, amounts)]
            rows.append({"rate": r, "qty": qty, "amounts": [str(a) for a in amounts]})
    return dict(
        edition=edition, items=rows, missing=missing, totals=[str(t) for t in totals]
    )


def install(app, db, ai, body, download, workbook_slots):
    index = Index(db)
    app.extensions["search_index"] = index
    online = BoundedSemaphore(1)

    @app.after_request
    def invalidate(response):
        if (
            response.status_code < 300
            and request.method in {"POST", "PUT", "DELETE"}
            and request.endpoint in {"rates", "rate", "choose", "lookup_pdf"}
        ):
            index.clear()
        return response

    @app.get("/api/search")
    def search():
        return jsonify(
            index.search(
                edition_of(request.args.get("edition", "revised")),
                clean(request.args.get("q"), 240),
                integer(request.args.get("cursor", 0), 0, 2**31 - 1),
            )
        )

    @app.post("/api/search/pdf")
    def lookup_pdf():
        data = body()
        q = clean(data["q"], 240)
        ed = edition_of(data["edition"])
        if not online.acquire(blocking=False):
            abort(429, "One PDF lookup is running. Wait for it to finish and retry.")
        try:
            # Check the catalog again on explicit submissions and reuse pending entries too.
            found = index.search(ed, q)
            if found["items"] and data.get("expand") is not True:
                return jsonify(found)
            item = query_item(q)
            chapter = data.get("section") or section_for(item)
            if chapter not in SECTIONS:
                raise ValueError("Choose a valid PWD chapter.")
            if not ai.keys:
                raise ValueError(
                    "Configure a Gemini key in Settings to search the PWD PDFs."
                )
            proposal = ai.lookup(ed, chapter, {0: item}).get(0)
            if not proposal:
                return jsonify(items=[], total=0, next=None)
            saved = db.save(proposal, proposed_for=item)
            return jsonify(items=[saved], total=1, next=None)
        except RetryLater as exc:
            wait = max(1, int(exc.seconds) + 1)
            return (
                jsonify(error=f"{exc} Retry in {wait} seconds."),
                429,
                {"Retry-After": str(wait)},
            )
        finally:
            online.release()

    @app.post("/api/estimate")
    def estimate():
        return jsonify(build_estimate(db, body(), strict=False))

    @app.post("/api/estimate/export")
    def export_estimate():
        with workbook_slots:
            data = build_estimate(db, body())
            return download(excel.estimate_report(data), "RateDesk_Estimate")
