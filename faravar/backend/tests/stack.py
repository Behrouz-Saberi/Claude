"""A disposable API on a throwaway database, for browser tests and local development.

    python -m tests.stack [port]      # user: admin / password: faravar-local-only
"""
import os
import sys
import tempfile

import psycopg

from .conftest import _db, cluster


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    with cluster() as admin, tempfile.TemporaryDirectory() as files:
        with psycopg.connect(admin, autocommit=True) as c:
            c.execute("CREATE DATABASE faravar")
        dsn = lambda user=None: _db(admin, "faravar", user).replace("postgresql://", "postgresql+psycopg://")
        os.environ |= {"FARAVAR_OWNER_DSN": dsn(), "FARAVAR_APP_DSN": dsn("faravar_app"), "FARAVAR_JWT_SECRET": "local-only-" * 4,
                       "FARAVAR_COOKIE_SECURE": "false", "FARAVAR_EVIDENCE_DIR": files}
        import uvicorn

        from faravar import cli
        cli.migrate()
        cli.create_admin("admin", "مدیر آزمایشی", "هلدینگ آزمایشی", "faravar-local-only")
        uvicorn.run("faravar.main:create_app", factory=True, port=port, log_level="warning")


if __name__ == "__main__":
    main()
