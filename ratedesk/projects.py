"""Shared projects. Each revision atomically stores a BOQ and its rate snapshots."""

import json
import re
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from itertools import islice
from uuid import uuid4

from flask import abort, jsonify, request

from . import excel
from .rates import EDITIONS, ZONES, clean, integer, public

FIELDS = "id,name,region,edition,description,created,updated,version,item_count,total"
PAGE = 20
SCHEMA = """CREATE TABLE IF NOT EXISTS projects (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, region TEXT NOT NULL,
 edition TEXT NOT NULL, description TEXT NOT NULL,
 created TEXT NOT NULL, updated TEXT NOT NULL, version INTEGER NOT NULL,
 item_count INTEGER NOT NULL, total TEXT NOT NULL, snapshots TEXT NOT NULL
)"""


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def metadata(data):
    region, edition = data.get("region"), data.get("edition")
    if region not in ZONES or edition not in EDITIONS:
        raise ValueError("Select a region and a PWD schedule.")
    detail = data.get("description", "")
    return {
        "name": clean(data.get("name"), 120),
        "region": region,
        "edition": edition,
        "description": clean(detail, 500) if detail else "",
    }


def get_project(conn, pid, version=None):
    row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
    if row is None:
        abort(404, "Project no longer exists.")
    p = dict(row)
    if version is not None and p["version"] != version:
        abort(
            409,
            "Another tab changed this project. Reopen the saved version before editing.",
        )
    return p


def amount(rate, qty):
    return (Decimal(str(rate)) * Decimal(qty)).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )


def regional(p):
    zone = ZONES.index(p["region"])
    rows = []
    for line in json.loads(p.pop("snapshots")):
        r = line["rate"]
        r["price"] = r.pop("rates")[zone]
        line["amount"] = str(amount(r["price"], line["qty"]))
        rows.append(line)
    return dict(p, items=rows)


def lines_for(conn, p, items, old):
    if not isinstance(items, list) or len(items) > 3000:
        raise ValueError("A project supports up to 3,000 items.")
    by_id = {line["rate"]["id"]: line["rate"] for line in old}
    ordered = {}
    for item in items:
        key = integer(item["id"], 1, 2**63 - 1)
        qty = str(item["qty"]).strip()
        if key in ordered:
            raise ValueError("Combine quantities for repeated items.")
        if not re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,6})?", qty) or Decimal(qty) <= 0:
            raise ValueError(
                "Use positive quantities with up to eight whole digits and six decimals."
            )
        ordered[key] = (qty, item.get("updated"))
    # Never trust browser prices. Keep saved values even after catalog changes.
    missing = iter(ordered.keys() - by_id.keys())
    while keys := list(islice(missing, 400)):
        marks = ",".join("?" for _ in keys)
        for row in conn.execute(
            f"SELECT * FROM rates WHERE edition=? AND state!='pending' AND id IN ({marks})",
            (p["edition"], *keys),
        ):
            by_id[row["id"]] = public(row)
    result = []
    for key, (qty, stamp) in ordered.items():
        if key not in by_id or by_id[key]["updated"] != stamp:
            abort(
                409,
                "An item changed or is unverified. Remove it and search again, or reopen the saved project.",
            )
        result.append({"rate": by_id[key], "qty": qty})
    return result


def install(app, db, body, download, workbook_slots):
    with db.connect() as conn:
        conn.execute(db.write_lock)
        conn.execute(SCHEMA)
        conn.execute(
            "CREATE INDEX IF NOT EXISTS projects_recent ON projects(updated DESC,id DESC)"
        )

    @app.get("/api/projects")
    def project_list():
        term = request.args.get("q", "").strip().lower()
        if len(term) > 120 or "\0" in term:
            raise ValueError("Search with up to 120 characters.")
        cursor = request.args.get("cursor", "")
        where = (
            f" WHERE {db.contains}(lower(name||' '||region||' '||description),?)>0"
            if term
            else " WHERE 1=1"
        )
        params = [term] if term else []
        if cursor:
            if not re.fullmatch(r"[0-9T:+.-]{32}_[a-f0-9]{32}", cursor):
                raise ValueError("Invalid project cursor.")
            where += " AND (updated,id)<(?,?)"
            params += cursor.split("_")
        with db.connect() as conn:
            rows = [
                dict(r)
                for r in conn.execute(
                    f"SELECT {FIELDS} FROM projects"
                    + where
                    + " ORDER BY updated DESC,id DESC LIMIT ?",
                    (*params, PAGE + 1),
                )
            ]
        nxt = (
            rows[PAGE - 1]["updated"] + "_" + rows[PAGE - 1]["id"]
            if len(rows) > PAGE
            else None
        )
        return jsonify(items=rows[:PAGE], next=nxt)

    @app.post("/api/projects")
    def create_project():
        now = timestamp()
        p = dict(
            id=uuid4().hex,
            **metadata(body()),
            created=now,
            updated=now,
            version=1,
            item_count=0,
            total="0.00",
        )
        with db.connect() as conn:
            conn.execute(db.write_lock)
            conn.execute(
                f"INSERT INTO projects ({FIELDS},snapshots) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                tuple(p[k] for k in FIELDS.split(",")) + ("[]",),
            )
        return jsonify(p), 201

    @app.get("/api/projects/<pid>")
    def project_detail(pid):
        with db.connect() as conn:
            return jsonify(regional(get_project(conn, pid)))

    @app.route("/api/projects/<pid>", methods=["PUT", "DELETE"])
    def update_project(pid):
        data = body()
        version = integer(data.get("version"), 1, 2**31 - 2)
        with db.connect() as conn:
            conn.execute(db.write_lock)
            p = get_project(conn, pid, version)
            if request.method == "DELETE":
                conn.execute("DELETE FROM projects WHERE id=?", (pid,))
                return jsonify(ok=True)
            old = json.loads(p.pop("snapshots"))
            if "items" in data:
                lines = lines_for(conn, p, data["items"], old)
            else:
                changes = metadata(data)
                if old and changes["edition"] != p["edition"]:
                    raise ValueError(
                        "Keep the current schedule while this project contains items."
                    )
                p.update(changes)
                lines = old
            zone = ZONES.index(p["region"])
            total = sum(
                (amount(line["rate"]["rates"][zone], line["qty"]) for line in lines),
                Decimal("0.00"),
            )
            p.update(
                version=version + 1,
                updated=timestamp(),
                item_count=len(lines),
                total=str(total),
            )
            conn.execute(
                """UPDATE projects SET name=?,region=?,edition=?,description=?,updated=?,
             version=?,item_count=?,total=?,snapshots=? WHERE id=?""",
                (
                    p["name"],
                    p["region"],
                    p["edition"],
                    p["description"],
                    p["updated"],
                    p["version"],
                    len(lines),
                    p["total"],
                    json.dumps(lines, ensure_ascii=False, separators=(",", ":")),
                    pid,
                ),
            )
        return jsonify(p)

    @app.get("/api/projects/<pid>/export")
    def project_export(pid):
        version = request.args.get("version")
        if version is not None:
            version = integer(version, 1, 2**31 - 1)
        with workbook_slots:
            with db.connect() as conn:
                project = regional(get_project(conn, pid, version))
            return download(
                excel.project_book(project),
                "RateDesk_" + project["region"] + "_" + pid[:8],
            )
