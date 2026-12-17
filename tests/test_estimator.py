"""Exercise the search-driven UI API against a private test library."""

import io
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

import openpyxl

from app import create_app
from ratedesk.gemini import Gemini, RetryLater

BULB = dict(
    code="6.5.2.5.1",
    section="6",
    description="LED spot or panel light 6 W",
    unit="Each",
    page=207,
    dhaka=837,
    chattogram=838,
    rajshahi=835,
    khulna=835,
    edition="revised",
    match="possible",
)


class EstimateTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ai = Gemini({"GEMINI_API_KEY_1": "mock-only"})
        self.ai.lookup = Mock(return_value={0: BULB})
        self.dbpath = Path(folder.name) / "rates.sqlite3"
        self.open_app()

    def open_app(self):
        self.app = create_app(self.dbpath, self.ai, True)
        self.c = self.app.test_client()
        token = re.search('name="ratedesk" content="([^"]+)"', self.c.get("/").text)[1]
        self.h = {"X-Workspace": "d" * 32, "X-RateDesk": token}

    def search(self, q, **params):
        response = self.c.get(
            "/api/search", query_string={"q": q, **params}, headers=self.h
        )
        self.assertEqual(response.status_code, 200)
        return response.json

    def submit(self, where, body, status=200):
        response = self.c.post(
            "/api/" + where, json={"edition": "revised", **body}, headers=self.h
        )
        self.assertEqual(response.status_code, status, response.data[:200])
        return response.json if response.is_json else response.data

    def test_rank_and_cursor(self):
        self.assertEqual(self.search("fan point")["items"][0]["code"], "1.1.1.2")
        self.assertEqual(self.search("6.1.1.1")["items"][0]["code"], "6.1.1.1")
        self.assertTrue(self.search("15 W pendant")["total"])
        self.assertEqual(self.search("1.1.1.2", edition="original")["total"], 0)
        a = self.search("cable")
        b = self.search("cable", cursor=a["next"])
        self.assertEqual(len({r["id"] for r in a["items"] + b["items"]}), 32)
        self.submit("search/pdf", {"q": "fan point"})
        self.ai.lookup.assert_not_called()

    def test_export_all_regions_and_cached_formulas(self):
        rows = [self.search(q)["items"][0] for q in ("1.1.1.2", "6.1.1.1")]
        body = {
            "items": [
                dict(id=r["id"], qty=v, updated=r["updated"], rates=[1] * 4)
                for r, v in zip(rows, ("1.125", "5"))
            ]
        }
        totals = self.submit("estimate", body)["totals"]
        self.assertEqual(totals, ["7505.50", "7498.75", "7467.38", "7467.38"])
        raw = self.submit("estimate/export", body)
        book = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)
        self.assertEqual(book.sheetnames, ["Estimate", "Summary", "References"])
        self.assertEqual(
            [book["Summary"][f"C{i}"].value for i in range(5, 9)],
            list(map(float, totals)),
        )
        self.assertTrue(book["References"]["G5"].hyperlink)
        formula = openpyxl.load_workbook(io.BytesIO(raw))
        self.assertEqual(formula["Estimate"]["F5"].value, "=ROUND($D5*E5,2)")
        self.assertEqual(formula["Estimate"]["L7"].value, "=ROUND(SUM(L5:L6),2)")
        self.assertFalse(list(self.dbpath.parent.glob("*.xls*")))

    def test_pending_approval_and_reuse(self):
        q = "Gloria narrow luminaire 6W"
        self.assertEqual(self.search(q)["total"], 0)
        rate = self.submit("search/pdf", {"q": q})["items"][0]
        self.assertEqual(rate["state"], "pending")
        data = {"items": [{"id": rate["id"], "qty": 1, "updated": rate["updated"]}]}
        self.submit("estimate/export", data, 409)
        self.assertEqual(self.search(q)["items"][0]["id"], rate["id"])
        url = "/api/rates/" + str(rate["id"])
        saved = self.c.put(
            url,
            headers=self.h,
            json={**BULB, "updated": rate["updated"], "remember_search": q},
        )
        self.assertEqual(saved.json["state"], "approved")
        self.open_app()
        self.assertEqual(
            self.submit("search/pdf", {"q": q})["items"][0]["state"], "approved"
        )
        self.assertEqual(self.ai.lookup.call_count, 1)
        self.submit("estimate/export", data, 409)
        data["items"][0]["updated"] = saved.json["updated"]
        self.submit("estimate/export", data)
        self.assertEqual(
            self.c.delete(
                url, headers=self.h, json={"updated": saved.json["updated"]}
            ).status_code,
            200,
        )
        self.assertEqual(
            self.submit("estimate", {**data, "recover": True})["missing"], [rate["id"]]
        )

    def test_missing_and_limits(self):
        self.ai.lookup.return_value = {}
        self.assertEqual(self.submit("search/pdf", {"q": "missingx"})["items"], [])
        self.ai.lookup.side_effect = RetryLater("Gemini quota reached.", 10)
        self.submit("search/pdf", {"q": "missingx"}, 429)
        for q in ["-3", "", 0, "1e3", "1.2345678", "NaN", "999999999"]:
            self.submit("estimate", {"items": [{"id": 1, "qty": q}]}, 422)
        self.submit("estimate", {"items": [{"id": 1, "qty": 1}] * 2}, 422)
        self.submit("estimate", {"items": []}, 422)
        self.assertEqual(self.c.get("/api/search?q=led").status_code, 403)
