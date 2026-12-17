"""RateDesk application factory and loopback-only Windows launcher."""

import os
import re
import secrets
from pathlib import Path
from threading import BoundedSemaphore

from dotenv import load_dotenv
from flask import Flask, Response, abort, jsonify, render_template, request
from werkzeug.exceptions import HTTPException

from ratedesk import excel, estimator, projects
from ratedesk.gemini import Gemini, LookupFailure
from ratedesk.hosting import access_control, storage
from ratedesk.jobs import Jobs
from ratedesk.rates import EDITIONS, SECTIONS, ZONES, integer

BASE = Path(__file__).resolve().parent
MAX_BODY = 10 * 1024 * 1024
if os.getenv("RENDER") != "true":
    load_dotenv(BASE / ".env")


def create_app(path=None, ai=None, seed=None, *, hosted=False):
    hosted = hosted or os.getenv("RENDER") == "true"
    app = Flask(__name__)
    app.config.update(MAX_CONTENT_LENGTH=MAX_BODY)
    access_control(app, hosted)
    token = secrets.token_urlsafe(32)
    ai = ai or Gemini()
    if seed is None:
        seed = os.getenv("LOAD_CATALOG", "1") == "1"
    db, backend = storage(BASE, path, seed)
    ttl = max(5, int(os.getenv("SESSION_MINUTES", "15" if hosted else "60")))
    jobs = Jobs(db, ai, ttl * 60, hosted=hosted)
    app.extensions["registry"] = jobs
    # Avoid concurrent large XLSX object graphs on a 512 MB instance.
    workbook_slots = BoundedSemaphore(1 if hosted else 6)

    @app.get("/api/health")
    def health():
        # A liveness check must not wake a suspended PostgreSQL database every few seconds.
        return jsonify(status="ok", service="pwd-price-api")

    def sid():
        return request.headers.get("X-Workspace", "")

    def current():
        job = jobs.get(sid())
        if not job:
            abort(
                410,
                "The in-memory estimate expired. Re-upload the Excel file to continue.",
            )
        return job

    def body():
        if not request.is_json or (request.content_length or 0) > (
            1024000
            if request.path.startswith(("/api/estimate", "/api/projects/"))
            else 256000
        ):
            abort(400)
        obj = request.get_json()
        if not isinstance(obj, dict):
            abort(400)
        return obj

    @app.before_request
    def protect():
        if request.path.startswith("/api/") and request.endpoint != "health":
            if not secrets.compare_digest(
                request.headers.get("X-RateDesk", "").encode(), token.encode()
            ):
                abort(403, "Reload this page to reconnect to RateDesk.")
            if not re.fullmatch(r"[a-f0-9]{32}", sid()):
                abort(403)
            if request.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
                abort(403)

    @app.after_request
    def safe(resp):
        if not request.path.startswith("/static/"):
            resp.headers["Cache-Control"] = "no-store, private"
        resp.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
        )
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        return resp

    @app.errorhandler(Exception)
    def failure(e):
        if isinstance(e, HTTPException):
            msg = "Upload a workbook up to 10 MB." if e.code == 413 else e.description
            return jsonify(error=msg), e.code
        if isinstance(e, (ValueError, LookupFailure)):
            return jsonify(error=str(e)), 422
        if isinstance(e, (KeyError, TypeError, IndexError, AttributeError)):
            return jsonify(error="Invalid request. Check the fields and retry."), 400
        app.logger.error("Request failed (%s)", type(e).__name__)
        return jsonify(error="Request failed. Check the database and retry."), 500

    @app.get("/")
    def home():
        return render_template(
            "index.html", token=token, hosted=hosted, backend=backend
        )

    @app.get("/api/config")
    def config():
        j = jobs.get(sid())
        return jsonify(
            stats=db.stats(),
            slots=ai.slots,
            keys=len(ai.keys),
            model=ai.model,
            sections=list(SECTIONS.items()),
            editions=EDITIONS,
            zones=ZONES,
            minutes=ttl,
            job=j.info() if j else None,
        )

    @app.post("/api/probe")
    def probe():
        return jsonify(message=ai.probe())

    @app.route("/api/rates", methods=["GET", "POST"])
    def rates():
        if request.method == "POST":
            return jsonify(db.save(body()))
        return jsonify(db.search(request.args))

    @app.route("/api/rates/<int:key>", methods=["GET", "PUT", "DELETE"])
    def rate(key):
        if request.method == "DELETE":
            db.delete(key, body()["updated"])
            return jsonify(ok=True)
        if request.method == "PUT":
            data = body()
            query = data.get("remember_search")
            remember = (
                estimator.query_item(query)
                if isinstance(query, str) and 0 < len(query) <= 240
                else None
            )
            return jsonify(db.save(data, key, remember=remember))
        return jsonify(db.get(key) or abort(404, "Rate no longer exists."))

    @app.post("/api/inspect")
    def inspect():
        if request.mimetype != "application/octet-stream":
            abort(415)
        with workbook_slots:
            jobs.check_capacity(sid())
            job = jobs.create(
                sid(),
                excel.unpack(request.get_data(cache=False), request.args.get("format")),
            )
        return jsonify(
            sheets=[excel.preview(s, i, s["header"]) for i, s in enumerate(job.sheets)]
        )

    @app.get("/api/mapping")
    def mapping():
        j = current()
        if not j.sheets:
            abort(409)
        if "sheet" not in request.args:
            return jsonify(
                sheets=[
                    excel.preview(s, i, s["header"]) for i, s in enumerate(j.sheets)
                ]
            )
        i = integer(request.args["sheet"], 0, len(j.sheets) - 1)
        return jsonify(excel.preview(j.sheets[i], i, request.args["header"]))

    @app.post("/api/start")
    def start():
        j = current()
        j.begin(body())
        return jsonify(j.info())

    @app.get("/api/status")
    def status():
        return jsonify(current().info())

    @app.get("/api/items")
    def items():
        return jsonify(current().page(request.args))

    @app.post("/api/choose")
    def choose():
        j = current()
        j.select(body())
        return jsonify(j.info())

    @app.post("/api/retry")
    def retry():
        data = body()
        if data.get("section") and data["section"] not in SECTIONS:
            abort(400)
        j = current()
        j.retry(data)
        return jsonify(j.info())

    @app.post("/api/stop")
    def stop():
        current().cancel.set()
        return jsonify(ok=True)

    @app.delete("/api/job")
    def clear():
        jobs.drop(sid())
        return jsonify(ok=True)

    def download(raw, name):
        return Response(
            raw,
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'},
        )

    @app.get("/api/template")
    def template():
        return download(excel.template(), "RateDesk_Template")

    @app.get("/api/export")
    def export():
        j = current()
        with j.lock:
            if j.state != "done":
                abort(409, "Wait for the lookup to finish or stop it first.")
            rows = list(j.rows)
        with workbook_slots:
            return download(excel.export(rows, j.edition, j.zone), "RateDesk_BOQ")

    estimator.install(app, db, ai, body, download, workbook_slots)
    projects.install(app, db, body, download, workbook_slots)
    return app


if __name__ == "__main__":
    from waitress import serve

    port = int(os.getenv("PORT", "5050"))
    print(f"RateDesk is available at http://127.0.0.1:{port}", flush=True)
    # Raw upload bodies only. Prevent Waitress from spooling requests or responses to disk.
    serve(
        create_app(),
        host="127.0.0.1",
        port=port,
        threads=6,
        max_request_body_size=MAX_BODY + 1,
        inbuf_overflow=MAX_BODY + 2,
        outbuf_overflow=2**31,
        expose_tracebacks=False,
    )
