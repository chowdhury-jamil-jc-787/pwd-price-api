"""Tests for the local app. Network-free, even when the real .env has keys."""

import io
import json
import re
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

import openpyxl
import xlsxwriter
from app import create_app
from ratedesk import excel
from ratedesk.gemini import Gemini, LookupFailure, RetryLater
from ratedesk.rates import CHAPTERS, SECTIONS, PRICE_FIELDS, REVISED, validate, source

FIELDS = ["PWD Code", "Item Description", "Unit", "Qty"]
FITTING = ["6.1.1.1", "15W pendant light fitting", "Each", 25]
CABLE = ["1.18.1.1.1", "Underground wiring", "Meter", 3]
AI_LINE = {
    "code": "6.1.1.1",
    "section": "6",
    "description": "Pendant fitting, lamp excluded, 15W compatible, 200 mm globe",
    "unit": "Each",
    "page": 1,
    "dhaka": 1190,
    "chattogram": 1190,
    "rajshahi": 1188,
    "khulna": 1188,
    "match": "exact",
    "id": 0,
}


def make_workbook(rows, fields=FIELDS, extra=False):
    data = io.BytesIO()
    book = xlsxwriter.Workbook(data, {"in_memory": True, "strings_to_formulas": False})
    sheet = book.add_worksheet("PRIVATE_TEST_SHEET")
    sheet.write(0, 0, "Project header placeholder for isolation test")
    sheet.write_row(4, 1, fields)
    for i, r in enumerate(rows):
        sheet.write_row(i + 5, 1, r)
    if extra:
        sheet = book.add_worksheet("Second")
        sheet.write_row(0, 0, FIELDS)
        sheet.write_row(1, 0, CABLE)
    book.close()
    return data.getvalue()


def response(data, url=CHAPTERS["6"], status="URL_RETRIEVAL_STATUS_SUCCESS"):
    return {
        "candidates": [
            {
                "finishReason": "STOP",
                "content": {"parts": [{"text": json.dumps({"items": data})}]},
                "urlContextMetadata": {
                    "urlMetadata": [{"retrievedUrl": url, "urlRetrievalStatus": status}]
                },
            }
        ]
    }


def http_error(status, body):
    return HTTPError(
        "https://example.invalid", status, "failed", {}, io.BytesIO(body.encode())
    )


class GeminiTests(unittest.TestCase):
    def setUp(self):
        self.g = Gemini(
            {f"GEMINI_API_KEY_{i}": "test-token-" + str(i) for i in range(1, 6)}
        )
        self.q = {
            0: {
                "description": FITTING[1],
                "unit": "Each",
                "code": FITTING[0],
                "qty": 812413,
            }
        }

    def test_sources(self):
        self.assertEqual(set(CHAPTERS), set(SECTIONS))
        self.assertEqual(source("revised", "1"), REVISED)
        self.assertTrue(
            all(
                v.startswith("https://ss.pwd.gov.bd/document/sor/")
                and v.endswith(".pdf")
                for v in CHAPTERS.values()
            )
        )

    def test_key_rejections_use_five_distinct_slots(self):
        self.g._send = Mock(
            side_effect=[http_error(400, "API_KEY_INVALID") for _ in range(4)]
            + [response([AI_LINE])]
        )
        self.assertIn("passed", self.g.probe())
        self.assertEqual([x.args[0] for x in self.g._send.call_args_list], self.g.keys)

    def test_429_keeps_same_key(self):
        self.g._send = Mock(side_effect=http_error(429, '{"limit":"requestsPerDay"}'))
        with self.assertRaises(RetryLater) as cm:
            self.g.probe()
        self.assertGreater(cm.exception.seconds, 0)
        self.assertEqual(self.g._send.call_count, 1)
        self.assertEqual(self.g._index, 0)
        with self.assertRaises(RetryLater):
            self.g.probe()
        self.assertEqual(self.g._send.call_count, 1)

    def test_wrong_edition_or_failed_pdf_rejected(self):
        for data in (
            response([AI_LINE], REVISED),
            response([AI_LINE], status="URL_RETRIEVAL_STATUS_ERROR"),
            response([AI_LINE], url="https://example.invalid/wrong.pdf"),
            {},
        ):
            self.g._next = 0
            self.g._send = Mock(return_value=data)
            with self.assertRaises(LookupFailure):
                self.g.lookup("original", "6", self.q)

    def test_no_quantities_or_secrets_in_prompt(self):
        self.g._send = Mock(return_value=response([AI_LINE]))
        self.g.lookup("original", "6", self.q)
        payload = json.dumps(self.g._send.call_args.args[1])
        self.assertNotIn("812413", payload)
        self.assertNotIn("test-token", payload)
        self.assertIn("url_context", payload)

    def test_unusable_result_discarded(self):
        for arr in (
            [AI_LINE, AI_LINE],
            [{**AI_LINE, "dhaka": 0}],
            [{**AI_LINE, "page": -3}],
            [{**AI_LINE, "code": "6.1.1.4"}],
            [{**AI_LINE, "id": 4}],
        ):
            self.g._next = 0
            self.g._send = Mock(return_value=response(arr))
            self.assertEqual(self.g.lookup("original", "6", self.q), {})

    def test_rate_inputs(self):
        for val in [0, "-1", "1.111", "NaN", None, True]:
            with self.assertRaises(ValueError):
                validate({**AI_LINE, "edition": "original", "khulna": val})
        for value in PRICE_FIELDS:
            self.assertIn(value, AI_LINE)


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.g = Gemini({"GEMINI_API_KEY_1": "test-key-do-not-send"})
        self.g._send = Mock(return_value=response([AI_LINE]))
        self.app = create_app(self.root / "rates.sqlite3", self.g, True)
        self.http = self.app.test_client()
        tok = re.search(r'name="ratedesk" content="([^"]+)"', self.http.get("/").text)[
            1
        ]
        self.h = {"X-RateDesk": tok, "X-Workspace": "1" * 32}

    def req(self, url, body=None, method=None, status=200, **kw):
        res = self.http.open(
            "/api/" + url,
            json=body,
            method=method or ("POST" if body is not None else "GET"),
            headers=self.h,
            **kw,
        )
        self.assertEqual(res.status_code, status, res.data[:500])
        return res.json if res.is_json else res.data

    def load(
        self, rows, ed="revised", zone="all", online=True, fields=FIELDS, extra=False
    ):
        raw = make_workbook(rows, fields, extra)
        maps = self.req(
            "inspect?format=xlsx",
            method="POST",
            content_type="application/octet-stream",
            data=raw,
        )["sheets"]
        self.assertEqual(maps[0]["header"], 4)
        self.req("start", dict(edition=ed, zone=zone, sheets=maps, online=online))
        return self.finish()

    def finish(self):
        for _ in range(500):
            result = self.req("status")
            if result["state"] == "done":
                return self.req("items")["items"]
            time.sleep(0.01)
        self.fail("Timed out")

    def clear(self):
        self.req("job", method="DELETE")

    def test_no_server_workbook_and_order(self):
        with (
            patch("tempfile.NamedTemporaryFile", side_effect=AssertionError),
            patch("tempfile.mkstemp", side_effect=AssertionError),
        ):
            results = self.load([FITTING], extra=True)
            self.assertEqual(results[0]["rate"]["rates"], [1223, 1223, 1221, 1221])
            self.assertEqual(results[1]["rate"]["rates"], [481, 477, 460, 462])
            self.assertFalse(self.g._send.called)
            raw = self.req("export")
        out = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)
        self.assertEqual(
            out.sheetnames, ["Priced BOQ", "Summary", "References", "Review"]
        )
        self.assertEqual(out["Summary"]["D5"].value, 32018)
        self.assertEqual(out["Priced BOQ"]["I6"].value, 1380)
        self.assertEqual("page=172", out["References"]["G5"].hyperlink.location)
        self.clear()
        self.req("status", status=410)
        for p in self.root.iterdir():
            self.assertNotIn(b"PRIVATE_TEST_SHEET", p.read_bytes())
            self.assertFalse(p.name.endswith((".xlsx", ".xls")))

    def test_miss_persist_review_dedup_approval_and_reuse(self):
        rows = [
            ["", "Specific pendant lighting 15W", "Each", 812413],
            ["", "Specific pendant lighting 15W", "Each", 3],
        ]
        result = self.load(rows, ed="original")
        self.assertEqual(self.g._send.call_count, 1)
        payload = json.dumps(self.g._send.call_args.args[1])
        self.assertNotIn("812413", payload)
        self.assertNotIn("PRIVATE_TEST_SHEET", payload)
        self.assertEqual(payload.count("Specific pendant lighting 15W"), 1)
        self.assertEqual(self.req("config")["stats"]["pending"], 1)
        self.assertEqual(result[1]["state"], "review")
        self.assertIsNone(result[1]["rate"])
        self.clear()
        result = self.load(rows, ed="original")
        self.assertEqual(self.g._send.call_count, 1)
        suggestion = result[0]["candidate"]
        self.req(
            "choose",
            dict(
                id=0,
                rate_id=suggestion["id"],
                updated=suggestion["updated"],
                remember=True,
                duplicates=True,
            ),
        )
        self.assertEqual(self.req("status")["counts"], {"approved": 2})
        self.clear()
        again = self.load(rows, ed="original")
        self.assertEqual(again[1]["rate"]["rates"][0], 1190)
        self.assertEqual(self.g._send.call_count, 1)
        self.assertEqual(again[0]["state"], "library")
        for p in self.root.iterdir():
            self.assertNotIn(b"Specific pendant lighting", p.read_bytes())

    def test_offline_missing_and_partial_total(self):
        rows = self.load(
            [FITTING, ["", "Unknown", "", ""], ["", "Unknown", "", "4"]],
            zone="Khulna",
            online=False,
        )
        self.assertTrue(rows[1]["invalid"])
        self.req("retry", {})
        self.finish()
        self.req("retry", {"id": 2}, status=422)
        self.assertFalse(self.g._send.called)
        book = openpyxl.load_workbook(io.BytesIO(self.req("export")), data_only=True)
        self.assertEqual(book["Summary"]["D5"].value, 30525)
        self.assertIsNone(book["Priced BOQ"]["C6"].value)
        self.assertEqual(book["Summary"]["C5"].value, 2)
        self.assertEqual(book["Review"].max_row, 6)

    def test_code_conflict(self):
        mismatch = [
            ["6.1.1.1", "20W pendant light fitting", "Each", 1],
            ["6.1.1.1", "15W pendant light", "Meter", 2],
        ]
        results = self.load(mismatch)
        self.assertEqual([v["state"] for v in results], ["review", "review"])
        self.assertFalse(self.g._send.called)
        rate = results[1]["candidate"]
        self.req(
            "choose",
            {"id": 1, "rate_id": rate["id"], "updated": rate["updated"]},
            status=422,
        )

    def test_library_and_session_isolation(self):
        self.load([FITTING])
        self.assertNotIn("test-key-do-not-send", json.dumps(self.req("config")))
        self.assertEqual(self.http.get("/api/status").status_code, 403)
        self.assertEqual(
            self.http.get(
                "/api/status", headers={**self.h, "X-Workspace": "2" * 32}
            ).status_code,
            410,
        )
        a = self.req("rates")
        b = self.req("rates?cursor=" + str(a["next"]))
        self.assertEqual(len({r["id"] for r in a["items"] + b["items"]}), 60)
        rec = self.req("rates", {**AI_LINE, "edition": "original"})
        route = "rates/" + str(rec["id"])
        changed = self.req(
            route,
            {
                **AI_LINE,
                "edition": "original",
                "updated": rec["updated"],
                "dhaka": 1200,
            },
            "PUT",
        )
        self.assertEqual(changed["rates"][0], 1200)
        self.req(route, {"updated": rec["updated"]}, "DELETE", 422)
        self.req(route, {"updated": changed["updated"]}, "DELETE")
        self.req(route, status=404)

    def test_template_and_literal_strings(self):
        tpl = excel.unpack(self.req("template"), "xlsx")
        self.assertEqual(
            set(tpl[0]["map"]), {"code", "description", "unit", "qty", "spec"}
        )
        self.load([["=3+5", 1]], fields=["Item", "Qty"], online=False)
        doc = openpyxl.load_workbook(io.BytesIO(self.req("export")))
        self.assertEqual(doc["Priced BOQ"]["A5"].data_type, "s")
        self.assertEqual(doc["Priced BOQ"]["G5"].data_type, "f")

    def test_invalid_upload(self):
        self.req(
            "inspect?format=xlsx",
            method="POST",
            content_type="application/octet-stream",
            data=b"not excel",
            status=422,
        )
        self.req(
            "inspect?format=xlsx",
            method="POST",
            content_type="multipart/form-data",
            data=b"bad",
            status=415,
        )

    def test_wait_and_stop(self):
        self.g._send = Mock(side_effect=http_error(429, "daily"))
        raw = make_workbook([FITTING, ["", "No available match", "Ea", 3]])
        cfg = self.req(
            "inspect?format=xlsx",
            method="POST",
            data=raw,
            content_type="application/octet-stream",
        )
        self.req("start", {**cfg, "edition": "revised", "online": True, "zone": "all"})
        for _ in range(100):
            if self.req("status")["state"] == "waiting":
                break
            time.sleep(0.01)
        self.assertEqual(self.req("status")["state"], "waiting")
        self.req("stop", {})
        rows = self.finish()
        self.assertIsNotNone(rows[0]["rate"])
        self.assertIsNone(rows[1]["rate"])


if __name__ == "__main__":
    unittest.main()
