"""Render entry point. The local launcher stays in app.py."""

from app import create_app

app = create_app(hosted=True)
