"""Check a deployed RateDesk from CMD. Uses only Python's standard library."""

import argparse
import base64
import io
import json
import os
import re
import secrets
import time
from getpass import getpass
from pathlib import Path
from urllib import error, parse, request
from zipfile import ZipFile


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def check(base, password, workbook=None, probe=False):
    base = base.rstrip("/")
    parsed = parse.urlsplit(base)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.hostname
        or (
            parsed.scheme != "https"
            and parsed.hostname not in ("localhost", "127.0.0.1")
        )
        or parsed.username is not None
        or parsed.path
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(
            "Supply the exact HTTPS service origin with no path or credentials."
        )
    client = request.build_opener(NoRedirect)
    headers = {}

    def call(path, data=None, method=None, raw=False):
        h = headers.copy()
        if isinstance(data, bytes):
            h["Content-Type"] = "application/octet-stream"
        elif data is not None:
            h["Content-Type"] = "application/json"
            data = json.dumps(data).encode()
        req = request.Request(base + path, data=data, headers=h, method=method)
        with client.open(req, timeout=150) as res:
            contents = res.read()
        return contents if raw else json.loads(contents)

    if call("/api/health").get("status") != "ok":
        raise ValueError("Health check failed.")
    print("Health OK")
    auth = base64.b64encode(("ratedesk:" + password).encode()).decode()
    headers["Authorization"] = "Basic " + auth
    page = call("/", raw=True).decode()
    token = re.search(r'name="ratedesk" content="([^"]+)"', page)
    if not token:
        raise ValueError(
            "No RateDesk token. Check the service URL and retry after startup."
        )
    headers.update({"X-RateDesk": token[1], "X-Workspace": secrets.token_hex(16)})
    info = call("/api/config")
    print("Rates", info["stats"]["total"], "| Gemini keys configured", info["keys"])
    projects = call("/api/projects")
    print("Projects OK. First page size", len(projects["items"]))
    matches = call("/api/search?q=6.1.1.1&edition=revised")["items"]
    item = next((x for x in matches if x["code"] == "6.1.1.1"), None)
    print("6.1.1.1 rates", item["rates"] if item else "absent from this library")
    if item and item["state"] != "pending":
        estimate = {
            "edition": "revised",
            "items": [{"id": item["id"], "qty": "2", "updated": item["updated"]}],
        }
        print("Regional totals", call("/api/estimate", estimate)["totals"])
        with ZipFile(
            io.BytesIO(call("/api/estimate/export", estimate, raw=True))
        ) as book:
            if book.testzip() or "xl/worksheets/sheet3.xml" not in book.namelist():
                raise ValueError("Invalid estimate.")
        print("Estimate export OK")
    if probe:
        print(call("/api/probe", {})["message"])
    if workbook:
        kind = workbook.suffix.lower().lstrip(".")
        if kind not in ("xls", "xlsx") or workbook.stat().st_size > 10 * 1024 * 1024:
            raise ValueError("Use an XLS or XLSX up to 10 MiB.")
        cfg = call("/api/inspect?format=" + kind, workbook.read_bytes())
        try:
            call(
                "/api/start",
                {**cfg, "edition": "revised", "zone": "all", "online": False},
            )
            for _ in range(180):
                state = call("/api/status")
                if state["state"] == "done":
                    break
                time.sleep(1)
            else:
                raise ValueError("Pricing did not finish within the test window.")
            print("Offline pricing", state["counts"])
            if state["message"]:
                raise ValueError(state["message"])
            with ZipFile(io.BytesIO(call("/api/export", raw=True))) as out:
                if out.testzip() or "xl/worksheets/sheet4.xml" not in out.namelist():
                    raise ValueError("Report validation failed.")
            print("Four-sheet export OK")
        finally:
            call("/api/job", method="DELETE")
    print("API check passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument(
        "--workbook",
        type=Path,
        help="Optional BOQ with standard headers for offline pricing",
    )
    parser.add_argument(
        "--probe",
        action="store_true",
        help="Make one real Gemini reference lookup, using quota",
    )
    options = parser.parse_args()
    try:
        check(
            options.url,
            os.getenv("RATEDESK_PASSWORD") or getpass("RateDesk password: "),
            options.workbook,
            options.probe,
        )
    except error.HTTPError as exc:
        try:
            detail = json.loads(exc.read(1000)).get("error", "Check service settings.")
        except ValueError:
            detail = "Check URL, password and service logs."
        parser.exit(1, f"HTTP {exc.code}. {detail}\n")
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f"API check failed. {exc}\n")
