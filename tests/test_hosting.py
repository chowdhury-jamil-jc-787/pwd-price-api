"""Render guardrails without network requests or real credentials."""

import os
import re
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import create_app
from ratedesk.gemini import Gemini
from ratedesk.postgres import connection_options


class HostingTests(unittest.TestCase):
    def setUp(self):
        self.password = secrets.token_urlsafe(32)
        env = patch.dict(
            os.environ,
            {
                "RENDER": "true",
                "RENDER_EXTERNAL_HOSTNAME": "price-test.onrender.com",
                "RATEDESK_PASSWORD": self.password,
                "DATABASE_URL": "",
                "SESSION_MINUTES": "15",
            },
        )
        env.start()
        self.addCleanup(env.stop)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "data.sqlite3"
        self.auth = ("ratedesk", self.password)

    def make(self):
        app = create_app(self.path, Gemini({}), True, hosted=True)
        return app.test_client()

    def test_password_required(self):
        for bad in ("", "short"):
            with patch.dict(os.environ, RATEDESK_PASSWORD=bad):
                with self.assertRaisesRegex(RuntimeError, "RATEDESK_PASSWORD"):
                    self.make()

    def test_public_liveness_and_host_checks(self):
        c = self.make()
        reply = c.get("/api/health", base_url="https://price-test.onrender.com")
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json, {"service": "pwd-price-api", "status": "ok"})
        self.assertEqual(
            c.get(
                "/api/health", base_url="https://wrong.example", auth=self.auth
            ).status_code,
            400,
        )
        self.assertEqual(c.get("/").status_code, 401)
        self.assertEqual(c.get("/api/config").status_code, 401)
        self.assertEqual(
            c.post("/api/probe", auth=("ratedesk", "bad")).status_code, 401
        )
        self.assertEqual(c.delete("/api/rates/1").status_code, 401)

    def test_token_workspace_and_catalog(self):
        c = self.make()
        for client in (c, self.make()):
            home = client.get("/", auth=self.auth)
            self.assertEqual(home.status_code, 200)
            self.assertNotIn(self.password, home.text)
            self.assertEqual(client.get("/api/config", auth=self.auth).status_code, 403)
            token = re.search(r'name="ratedesk" content="([^"]+)"', home.text)[1]
            headers = {"X-RateDesk": token, "X-Workspace": secrets.token_hex(16)}
            response = client.get("/api/config", auth=self.auth, headers=headers)
            self.assertEqual(response.json["stats"]["total"], 1926)
            self.assertEqual(response.json["minutes"], 15)
            self.assertNotIn(self.password, response.text)
            self.assertEqual(
                client.get("/api/config", headers=headers).status_code, 401
            )
            headers["Sec-Fetch-Site"] = "cross-site"
            self.assertEqual(
                client.get("/api/config", auth=self.auth, headers=headers).status_code,
                403,
            )

    def test_database_url_validation(self):
        url = "postgresql://user@host.example/rates"
        self.assertEqual(connection_options(url)["sslmode"], "require")
        for invalid in (
            url + "?sslmode=disable",
            "https://wrong.example/",
            "not-a-connection",
        ):
            with self.assertRaisesRegex(RuntimeError, "DATABASE_URL"):
                connection_options(invalid)
