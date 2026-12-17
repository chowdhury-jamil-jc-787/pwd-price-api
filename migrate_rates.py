"""One-way, non-overwriting transfer from a private RateDesk SQLite file to a fresh PostgreSQL database."""

import argparse
import os
import sqlite3
from contextlib import closing
from getpass import getpass
from pathlib import Path

from ratedesk.postgres import PostgresLibrary


def migrate(path, url):
    with closing(
        sqlite3.connect(path.resolve(strict=True).as_uri() + "?mode=ro", uri=True)
    ) as db:
        db.execute("BEGIN")
        if (
            db.execute("PRAGMA quick_check").fetchone()[0] != "ok"
            or db.execute("PRAGMA foreign_key_check").fetchone()
        ):
            raise ValueError("The source did not pass SQLite integrity checks.")
        rates = db.execute("SELECT count(*) FROM rates").fetchone()[0]
        links = db.execute("SELECT count(*) FROM matches").fetchone()[0]
        PostgresLibrary(url, snapshot=db)
        return rates, links


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "database", type=Path, help="Path to instance/rates.sqlite3 on your computer"
    )
    args = parser.parse_args()
    url = (
        os.getenv("DATABASE_URL")
        or getpass("Paste the new PostgreSQL URL (hidden): ").strip()
    )
    try:
        rates, links = migrate(args.database, url)
    except (RuntimeError, ValueError, OSError, sqlite3.Error) as exc:
        parser.exit(1, f"Migration failed. {exc}\n")
    print(
        f"Migration complete. {rates} rates and {links} remembered or pending matches transferred."
    )
