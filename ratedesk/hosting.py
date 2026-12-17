"""Deployment boundary. Public health, private UI and original API checks."""

import os
import secrets

from flask import jsonify, request
from werkzeug.exceptions import SecurityError

from .rates import Library


def access_control(app, hosted):
    hosts = ["127.0.0.1", "localhost", "[::1]"]
    if hosted:
        hosts += [
            h.strip()
            for h in (
                os.getenv("RENDER_EXTERNAL_HOSTNAME", ""),
                *os.getenv("EXTRA_HOSTS", "").split(","),
            )
            if h.strip()
        ]
    app.config["TRUSTED_HOSTS"] = hosts
    if not hosted:
        return
    password = os.getenv("RATEDESK_PASSWORD", "")
    if (
        len(password) < 24
        or not password.isascii()
        or not password.isprintable()
        or password.strip() != password
    ):
        raise RuntimeError(
            "Set RATEDESK_PASSWORD to a random printable ASCII secret of 24+ characters in Render Environment."
        )

    @app.before_request
    def authenticate():
        if isinstance(request.routing_exception, SecurityError):
            raise request.routing_exception
        if request.endpoint == "health":
            return None
        auth = request.authorization
        if (
            auth
            and auth.type == "basic"
            and auth.username == "ratedesk"
            and secrets.compare_digest(
                (auth.password or "").encode(), password.encode()
            )
        ):
            return None
        return (
            jsonify(error="Sign in to RateDesk."),
            401,
            {"WWW-Authenticate": 'Basic realm="RateDesk", charset="UTF-8"'},
        )


def storage(base, path, seed):
    # Explicit paths are for local tools and isolated unit tests.
    url = os.getenv("DATABASE_URL", "").strip()
    if path is None and url:
        from .postgres import PostgresLibrary

        return PostgresLibrary(url, seed), "postgres"
    return Library(path or base / "instance" / "rates.sqlite3", seed), "sqlite"
