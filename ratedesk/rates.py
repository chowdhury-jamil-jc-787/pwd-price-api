"""Rate library. Prices are integers in hundredths of one taka."""

import gzip
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import unicodedata
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EDITIONS = {"revised": "2022 E/M • 2nd revised", "original": "2022 E/M • Original"}
ZONES = ["Dhaka", "Chattogram", "Rajshahi", "Khulna"]
REVISED = "https://ss.pwd.gov.bd/document/sor/Pwd_Schedule_Of_Rates_EM_2nd_revised.pdf"
CHAPTERS = json.loads((ROOT / "chapters.json").read_text(encoding="utf8"))
SECTIONS = {
    "1": "Wiring & cables",
    "2.1": "Substations",
    "2.2": "Generators",
    "3": "Overhead distribution",
    "4": "Boards & controls",
    "5": "Pumps & motors",
    "6": "Light fittings",
    "7": "Air cooling",
    "8": "Lifts & escalators",
    "9": "Wood & furniture",
    "10": "Conference & multimedia",
    "11": "Medical gas",
    "12": "Solar energy",
    "13": "Vehicle parts",
    "14": "Fire detection & protection",
    "15": "CCTV & surveillance",
    "16": "Public address",
    "17": "Networks & PABX",
    "18": "Stage lighting",
    "19": "Temporary works",
    "20.1": "Building management",
    "20.2": "Parking management",
    "21": "Fans, meters & backup power",
    "basic": "Basic rates",
}
KEYWORDS = {
    "20.2": "parking",
    "20.1": "bms|building management",
    "19": "temporary",
    "18": "stage light",
    "17": "pabx|internet|ethernet|cat ?[56]|router|network",
    "16": "public address|speaker|microphone",
    "15": "cctv|camera|surveillance|nvr|dvr",
    "14": "fire|smoke detector|sprinkler|hydrant",
    "13": "vehicle",
    "12": "solar|photovoltaic",
    "11": "medical gas|vacuum pipeline",
    "10": "conference|projector",
    "9": "furniture|wooden",
    "8": "lift|elevator|escalator",
    "7": "air cool|air condition|hvac|split ac",
    "6": "led|bulbs?|luminaires?|lamps?|lights?|lighting|downlights?|tube lights?|floodlights?|pendant|pendent",
    "5": "pump|motor",
    "4": "board|mcb|mccb|sdb|spdb|db|breaker|earthing|acb|rcbo|rccb",
    "3": "overhead|distribution line",
    "2.2": "generator|genset",
    "2.1": "transformer|substation|sub-station",
    "21": "fan|geyser|ups|ips|energy meter|dehumidifier",
    "1": "cables?|sockets?|wires?|wiring|switch(?:es)?|conduits?|outlets?|ecc",
}
PRICE_FIELDS = ("dhaka", "chattogram", "rajshahi", "khulna")


def source(edition, section):
    return REVISED if edition == "revised" else CHAPTERS[section]


def norm(value):
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).casefold().split())


def unit(value):
    u = norm(value).replace(".", "").strip()
    for n, variants in {
        "each": ("ea", "pc", "pcs", "no", "nos", "piece", "pieces", "unit", "each"),
        "m": ("meter", "metre", "meters", "metres", "rm", "rmt", "mtr", "m"),
        "m2": ("sq m", "sqm", "m2"),
        "set": ("sets", "set"),
        "point": ("point", "points", "pt"),
    }.items():
        if u in variants:
            return n
    return u


def section_for(item):
    code = item.get("code", "").rstrip(".")
    for k in SECTIONS:
        if code.startswith(k + "."):
            return k
    for k, pattern in KEYWORDS.items():
        if re.search(r"\b(?:" + pattern + r")\b", item["description"], re.I):
            return k
    return "basic"


def integer(v, lo, hi):
    try:
        if not str(v).isdigit() or not lo <= int(v) <= hi:
            raise ValueError
        return int(v)
    except (ValueError, TypeError):
        raise ValueError(f"Enter a whole number between {lo} and {hi}.") from None


def cents(v):
    try:
        d = Decimal(str(v))
        if d.is_finite() and 0 < d < 10**11 and d.as_tuple().exponent >= -2:
            return int(d * 100)
    except (InvalidOperation, TypeError, ValueError):
        pass
    raise ValueError(
        "Enter four positive numeric rates, each with at most two decimal places."
    )


def clean(value, limit):
    if (
        not isinstance(value, str)
        or not 0 < len(value.strip()) <= limit
        or re.search(r"[\x00-\x08\x0b-\x1f]", value)
    ):
        raise ValueError(f"Expected 1 to {limit} characters.")
    return " ".join(value.split())


def validate(d):
    ed, sec = d.get("edition"), d.get("section")
    if ed not in EDITIONS or sec not in SECTIONS:
        raise ValueError("Choose a schedule and a chapter.")
    code = clean(d.get("code"), 48).rstrip(".")
    if not re.fullmatch(r"[A-Za-z0-9]+(?:[./-][a-zA-Z0-9]+)*", code):
        raise ValueError("Check the PWD item code.")
    if sec not in ("10", "basic") and not code.startswith(sec + "."):
        raise ValueError("The PWD code and chapter do not agree.")
    desc, u = clean(d.get("description"), 2000), clean(d.get("unit"), 36)
    page = integer(d.get("page"), 1, 744 if ed == "revised" else 3000)
    prices = [cents(d.get(k)) for k in PRICE_FIELDS]
    return [ed, sec, code, desc, u, page, *prices]


def compatible(item, r):
    if item["unit"] and unit(item["unit"]) != unit(r["unit"]):
        return False
    if item["code"] and item["description"]:
        # Treat obvious category conflicts as review items even for exact code hits.
        hint = section_for({"description": item["description"]})
        words = set(re.findall(r"[a-z]{3,}", norm(item["description"])))
        scope = norm(r["description"] + " " + r["context"])
        if (
            hint not in ("basic", r["section"])
            and words
            and not any(
                w in scope
                for w in words
                if w
                not in {
                    "the",
                    "with",
                    "for",
                    "and",
                    "supply",
                    "install",
                    "provide",
                    "fixing",
                }
            )
        ):
            return False

    # Every explicit numeric specification in the BOQ must be present for auto-matching.
    def specs(s):
        s = re.sub(r"sq\.?\s*mm", "mm2", norm(s))
        tokens = re.findall(
            r"(\d+(?:\.\d+)?)\s*-?\s*(mm2|mm|kva|kv|ka|kw|w|amps?|a|v|hz|gang|core|way)\b",
            s,
        )
        return {(Decimal(n), "a" if u.startswith("amp") else u) for n, u in tokens}

    return specs(item["description"]) <= specs(r["description"] + " " + r["context"])


def public(row):
    if row is None:
        return None
    r = dict(row)
    r.pop("canonical", None)
    r["url"] = source(r["edition"], r["section"]) + "#page=" + str(r["page"])
    r["rates"] = [r.pop(k) / 100 for k in PRICE_FIELDS]
    return r


def signature(item):
    return (norm(item["code"]), norm(item["description"]), unit(item["unit"]))


def catalog_rows():
    """The original catalog stores the four prices in hundredths of one taka."""
    with gzip.open(ROOT / "catalog.json.gz", "rt", encoding="utf8") as f:
        for s, c, d, ctx, u, p, *prices in json.load(f):
            yield (s, c, d, ctx, norm(d), u, p, *prices)


class Library:
    write_lock = "BEGIN IMMEDIATE"
    code_filter = "code=?"
    contains = "instr"
    integrity_error = sqlite3.IntegrityError

    def __init__(self, path, seed=True):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
            CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS rates (
              id INTEGER PRIMARY KEY AUTOINCREMENT, edition TEXT, section TEXT, code TEXT COLLATE NOCASE,
              description TEXT, context TEXT DEFAULT '', canonical TEXT, unit TEXT, page INTEGER,
              dhaka INTEGER, chattogram INTEGER, rajshahi INTEGER, khulna INTEGER,
              state TEXT CHECK(state IN ('catalog','approved','pending')), updated TEXT);
            CREATE UNIQUE INDEX IF NOT EXISTS one_active ON rates(edition,section,code) WHERE state!='pending';
            CREATE INDEX IF NOT EXISTS code_lookup ON rates(edition,code);
            CREATE INDEX IF NOT EXISTS desc_lookup ON rates(edition,canonical);
            CREATE TABLE IF NOT EXISTS matches (
              fingerprint TEXT PRIMARY KEY, rate_id INTEGER REFERENCES rates(id) ON DELETE CASCADE);
            """)
            if not db.execute("SELECT 1 FROM settings WHERE name='salt'").fetchone():
                db.execute(
                    "INSERT INTO settings VALUES ('salt',?)", (secrets.token_hex(32),)
                )
                if seed:
                    db.executemany(
                        """INSERT INTO rates
                    (edition,section,code,description,context,canonical,unit,page,dhaka,chattogram,rajshahi,khulna,state,updated)
                    VALUES ('revised',?,?,?,?,?,?,?,?,?,?,?,'catalog',datetime('now'))""",
                        catalog_rows(),
                    )
            self.salt = bytes.fromhex(
                db.execute("SELECT value FROM settings WHERE name='salt'").fetchone()[0]
            )

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def fingerprint(self, ed, item):
        message = json.dumps([ed, *signature(item)], ensure_ascii=False)
        return hmac.new(self.salt, message.encode(), hashlib.sha256).hexdigest()

    def stats(self):
        with self.connect() as db:
            return dict(
                db.execute("""SELECT count(*) total, count(case when state='pending' then 1 end) pending,
              count(case when state='approved' then 1 end) approved FROM rates""").fetchone()
            )

    def get(self, key):
        with self.connect() as db:
            return public(
                db.execute("SELECT * FROM rates WHERE id=?", (key,)).fetchone()
            )

    def lookup(self, ed, items):
        with self.connect() as db:
            for item in items:
                yield self.find(db, ed, item)

    def find(self, db, ed, item):
        cached = db.execute(
            """SELECT rates.* FROM matches JOIN rates ON rate_id=rates.id
                         WHERE fingerprint=? AND edition=?""",
            (self.fingerprint(ed, item), ed),
        ).fetchone()
        if cached:
            return self.resolve(item, cached, [])
        if item["code"]:
            rows = db.execute(
                "SELECT * FROM rates WHERE edition=? AND code=? ORDER BY state='pending'",
                (ed, item["code"]),
            ).fetchall()
        elif len(norm(item["description"])) >= 14:
            rows = db.execute(
                "SELECT * FROM rates WHERE edition=? AND canonical=? ORDER BY state='pending'",
                (ed, norm(item["description"])),
            ).fetchall()
        else:
            return None, False
        return self.resolve(item, None, rows)

    @staticmethod
    def resolve(item, cached, rows):
        if cached:
            return public(cached), cached["state"] != "pending" and compatible(
                item, cached
            )
        if not rows:
            return None, False
        active = [r for r in rows if r["state"] != "pending"]
        return public(rows[0]), len(active) == 1 and compatible(item, rows[0])

    insert_sql = """INSERT INTO rates(edition,section,code,description,canonical,
        unit,page,dhaka,chattogram,rajshahi,khulna,state,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"""

    def insert(self, db, fields):
        return db.execute(self.insert_sql, fields).lastrowid

    def save(self, d, key=None, proposed_for=None, *, remember=None):
        ed, s, c, desc, u, p, *prices = validate(d)
        state = "pending" if proposed_for is not None else "approved"
        stamp = datetime.now(timezone.utc).isoformat(timespec="microseconds")
        with self.connect() as db:
            db.execute(self.write_lock)
            if proposed_for is not None:
                for old in db.execute(
                    f"SELECT * FROM rates WHERE edition=? AND section=? AND {self.code_filter}",
                    (ed, s, c),
                ):
                    if [old[x] for x in PRICE_FIELDS] == prices and unit(
                        old["unit"]
                    ) == unit(u):
                        if old["state"] == "pending":
                            self.link(db, ed, proposed_for, old["id"])
                        return public(old)
            try:
                fields = (ed, s, c, desc, norm(desc), u, p, *prices, state, stamp)
                if key is None:
                    key = self.insert(db, fields)
                else:
                    cur = db.execute(
                        """UPDATE rates SET edition=?,section=?,code=?,description=?,canonical=?,
                      unit=?,page=?,dhaka=?,chattogram=?,rajshahi=?,khulna=?,state=?,updated=?,
                      context=CASE WHEN description=? AND section=? AND edition=? THEN context ELSE '' END
                      WHERE id=? AND updated=?""",
                        (*fields, desc, s, ed, key, d.get("updated")),
                    )
                    if not cur.rowcount:
                        raise ValueError("This rate changed. Refresh and try again.")
                    db.execute("DELETE FROM matches WHERE rate_id=?", (key,))
            except self.integrity_error:
                raise ValueError(
                    "That code already has an active rate. Edit the existing record to change its price."
                ) from None
            if proposed_for is not None:
                self.link(db, ed, proposed_for, key)
            if remember and (not remember["code"] or norm(remember["code"]) == norm(c)):
                self.link(db, ed, remember, key)
            return public(
                db.execute("SELECT * FROM rates WHERE id=?", (key,)).fetchone()
            )

    def link(self, db, ed, item, key):
        db.execute(
            "INSERT INTO matches VALUES (?,?) ON CONFLICT (fingerprint) DO UPDATE SET rate_id=excluded.rate_id",
            (self.fingerprint(ed, item), key),
        )

    def approve(self, ed, item, key, stamp, remember):
        with self.connect() as db:
            db.execute(self.write_lock)
            r = db.execute(
                "SELECT * FROM rates WHERE id=? AND edition=? AND updated=?",
                (key, ed, stamp),
            ).fetchone()
            if not r:
                raise ValueError("The rate changed. Reopen the selection.")
            if item["unit"] and unit(item["unit"]) != unit(r["unit"]):
                raise ValueError("Units differ. Select a rate with the same unit.")
            if item["code"] and norm(r["code"]) != norm(item["code"]):
                raise ValueError(
                    "The supplied PWD code differs. Correct the input or select a matching rate."
                )
            if r["state"] == "pending":
                try:
                    db.execute(
                        "UPDATE rates SET state='approved',updated=? WHERE id=?",
                        (datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"), key),
                    )
                except self.integrity_error:
                    raise ValueError(
                        "A different price exists for that code. Compare and edit it in the rate library."
                    ) from None
                db.execute("DELETE FROM matches WHERE rate_id=?", (key,))
            if remember:
                self.link(db, ed, item, key)
            else:
                db.execute(
                    "DELETE FROM matches WHERE fingerprint=?",
                    (self.fingerprint(ed, item),),
                )
            return public(
                db.execute("SELECT * FROM rates WHERE id=?", (key,)).fetchone()
            )

    def delete(self, key, updated):
        with self.connect() as db:
            db.execute(self.write_lock)
            if not db.execute(
                "DELETE FROM rates WHERE id=? AND updated=?", (key, updated)
            ).rowcount:
                raise ValueError("This rate has changed or already been removed.")

    def search(self, filters):
        clauses, args = ["1=1"], []
        for field in ("edition", "section", "state"):
            if filters.get(field):
                clauses.append(field + "=?")
                args.append(filters[field])
        for term in norm(filters.get("q", ""))[:140].split()[:10]:
            clauses.append(
                f"{self.contains}(lower(code||' '||canonical||' '||context||' '||unit),?)>0"
            )
            args.append(term)
        where = " AND ".join(clauses)
        cursor = integer(filters.get("cursor", 0), 0, 2**63 - 1)
        with self.connect() as db:
            n = db.execute(
                f"SELECT count(*) AS total FROM rates WHERE {where}", args
            ).fetchone()["total"]
            rows = db.execute(
                f"SELECT * FROM rates WHERE {where} AND id>? ORDER BY id LIMIT 31",
                args + [cursor],
            ).fetchall()
        return {
            "total": n,
            "items": [public(r) for r in rows[:30]],
            "next": rows[29]["id"] if len(rows) > 30 else None,
        }
