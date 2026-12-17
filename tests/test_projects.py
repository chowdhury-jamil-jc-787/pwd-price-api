"""Project persistence, conflict detection, regional arithmetic and Excel checks."""

import io
import re
import tempfile
import unittest
from pathlib import Path

import openpyxl

from app import create_app
from ratedesk.rates import ZONES


class ProjectTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / "rates.sqlite3"
        self.open()
        self.data = {
            "name": "Electrical works",
            "description": "Office",
            "region": "Dhaka",
            "edition": "revised",
        }
        self.rate = self.get("search?q=1.1.1.2")["items"][0]
        self.assertEqual(self.rate["code"], "1.1.1.2")
        self.line = {
            "id": self.rate["id"],
            "updated": self.rate["updated"],
            "qty": "2.5",
            "price": 0.01,
        }
        self.pid = "projects/" + self.create()["id"]

    def open(self):
        self.client = create_app(path=self.file, seed=True).test_client()
        token = re.search(
            'name="ratedesk" content="([^"]+)"', self.client.get("/").text
        )[1]
        self.headers = {"X-RateDesk": token, "X-Workspace": "b" * 32}

    def call(self, method, path, data=None, status=200):
        resp = self.client.open(
            "/api/" + path, method=method, json=data, headers=self.headers
        )
        self.assertEqual(resp.status_code, status, resp.get_json(silent=True))
        return resp.json if resp.is_json else resp.data

    def get(self, path):
        return self.call("GET", path)

    def create(self, **changes):
        return self.call("POST", "projects", {**self.data, **changes}, 201)

    def save(self, version=1, items=None, status=200):
        return self.call(
            "PUT",
            self.pid,
            {"version": version, "items": items if items is not None else [self.line]},
            status,
        )

    def test_selected_region_only_and_cached_formulas(self):
        self.assertEqual(self.save()["total"], "3090.00")
        self.open()
        for index, region in enumerate(ZONES):
            with self.subTest(region=region):
                self.call(
                    "PUT",
                    self.pid,
                    {**self.data, "version": index + 2, "region": region},
                )
                p = self.get(self.pid)
                rate = p["items"][0]["rate"]
                self.assertNotIn("rates", rate)
                self.assertEqual(rate["price"], self.rate["rates"][index])
                raw = self.get(self.pid + "/export")
                wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True)
                self.assertEqual(wb.sheetnames, ["Estimate", "References"])
                ws = wb["Estimate"]
                self.assertEqual(ws.max_column, 6)
                self.assertEqual(ws["E5"].value, rate["price"])
                self.assertEqual(ws["E4"].value, region + " rate (BDT)")
                self.assertEqual(ws["F6"].value, float(p["total"]))
                self.assertEqual(ws["F5"].value, rate["price"] * 2.5)
                self.assertEqual(
                    wb["References"]["E5"].hyperlink.target.split("#")[0],
                    rate["url"].split("#")[0],
                )
                text = str([list(sheet.values) for sheet in wb])
                for z in set(ZONES) - {region}:
                    self.assertNotIn(z, text)
                book = openpyxl.load_workbook(io.BytesIO(raw))
                self.assertEqual(book["Estimate"]["F5"].value, "=ROUND(D5*E5,2)")
                self.assertEqual(book["Estimate"]["F6"].value, "=ROUND(SUM(F5:F5),2)")

    def test_snapshot_survives_rate_edit_and_removal(self):
        self.save()
        r = self.rate
        url = "rates/" + str(r["id"])
        edited = self.call(
            "PUT", url, {**r, "dhaka": 10, "chattogram": 9, "rajshahi": 8, "khulna": 7}
        )
        self.assertEqual(self.get(self.pid)["total"], "3090.00")
        self.call("DELETE", url, {"updated": edited["updated"]})
        self.open()
        self.line["qty"] = "3"
        self.assertEqual(self.save(2)["total"], "3708.00")
        self.assertEqual(self.get(self.pid)["items"][0]["rate"]["price"], 1236)
        self.assertEqual(self.save(3, [])["item_count"], 0)
        self.save(4, status=409)

    def test_conflicts_and_delete(self):
        self.save()
        self.save(status=409)
        self.call("GET", self.pid + "/export?version=1", status=409)
        self.call("DELETE", self.pid, {"version": 1}, 409)
        self.call(
            "PUT", self.pid, {**self.data, "edition": "original", "version": 2}, 422
        )
        self.call("DELETE", self.pid, {"version": 2})
        self.call("GET", self.pid, status=404)
        self.assertFalse(self.get("projects")["items"])
        self.assertEqual(
            self.get("search?q=1.1.1.2")["items"][0]["id"], self.rate["id"]
        )

    def test_cursor_and_search(self):
        for i in range(22):
            self.create(name=f"School {i}")
        first = self.get("projects?q=School")
        self.assertEqual(len(first["items"]), 20)
        second = self.client.get(
            "/api/projects",
            query_string={"q": "School", "cursor": first["next"]},
            headers=self.headers,
        ).json
        self.assertEqual(len(second["items"]), 2)
        self.assertIsNone(second["next"])
        self.assertEqual(len({p["id"] for p in first["items"] + second["items"]}), 22)
        self.assertEqual(len(self.get("projects?q=electrical")["items"]), 1)

    def test_untrusted_input(self):
        for key, value in [("region", "other"), ("edition", "other"), ("name", " ")]:
            self.call("POST", "projects", {**self.data, key: value}, 422)
        for qty in ["0", "-1", "1e3", "123456789", "0.0000001"]:
            self.save(items=[dict(self.line, qty=qty)], status=422)
        self.save(items=[self.line, self.line], status=422)
        self.save(items=[dict(self.line, updated="old")], status=409)
        self.assertEqual(self.get(self.pid)["version"], 1)
        self.assertEqual(self.client.get("/api/projects").status_code, 403)
        self.call("PUT", self.pid, {**self.data, "name": "=1+1", "version": 1})
        book = openpyxl.load_workbook(io.BytesIO(self.get(self.pid + "/export")))
        self.assertEqual(book["Estimate"]["A1"].data_type, "s")
        self.assertEqual(
            self.save(2, [dict(self.line, qty="0.00125")])["total"], "1.55"
        )
