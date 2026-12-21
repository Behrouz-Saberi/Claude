"""Tests run on a real PostgreSQL 16: triggers and RLS are part of what is tested."""
import os
import shutil
import subprocess
import uuid
from contextlib import contextmanager
from pathlib import Path

import psycopg
import pytest

SYSTEM = "00000000-0000-4000-8000-000000000001"


def _as_postgres(*cmd: str) -> None:
    prefix = ["runuser", "-u", "postgres", "--"] if os.geteuid() == 0 else []
    subprocess.run([*prefix, *cmd], check=True, stdout=subprocess.DEVNULL)


@contextmanager
def cluster():
    """A throwaway PostgreSQL cluster; yields the DSN of its superuser."""
    if admin := os.environ.get("FARAVAR_TEST_ADMIN_DSN"):  # e.g. postgresql://postgres:x@localhost:5432/postgres
        yield admin
        return
    found = shutil.which("initdb") or next(iter(sorted(Path("/usr/lib/postgresql").glob("*/bin/initdb"))), None)
    if not found:
        pytest.skip("PostgreSQL 16 is not installed; set FARAVAR_TEST_ADMIN_DSN")
    bindir = Path(found).parent
    root = Path("/tmp") / f"faravar-pg-{uuid.uuid4().hex[:8]}"
    root.mkdir()
    if os.geteuid() == 0:
        shutil.chown(root, "postgres")
    data = root / "data"
    port = 54000 + os.getpid() % 1000
    _as_postgres(str(bindir / "initdb"), "-D", str(data), "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C.UTF-8")
    _as_postgres(str(bindir / "pg_ctl"), "-D", str(data), "-w", "-l", str(root / "log"), "-o",
                 f"-p {port} -k {root} -c fsync=off -c max_connections=200", "start")
    try:
        yield f"postgresql://postgres@127.0.0.1:{port}/postgres"
    finally:
        _as_postgres(str(bindir / "pg_ctl"), "-D", str(data), "-m", "immediate", "stop")
        shutil.rmtree(root, ignore_errors=True)


@pytest.fixture(scope="session")
def server():
    with cluster() as dsn:
        yield dsn


def _db(admin: str, name: str, user: str | None = None) -> str:
    p = psycopg.conninfo.conninfo_to_dict(admin)
    auth = user or p["user"]
    pw = f":{p['password']}" if p.get("password") else ""
    return f"postgresql://{auth}{pw}@{p['host']}:{p['port']}/{name}"


@pytest.fixture(scope="session")
def template(server):
    name = f"faravar_tpl_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(server, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    from alembic import command

    from faravar.cli import alembic_config
    from faravar.config import get_settings

    os.environ["FARAVAR_OWNER_DSN"] = _db(server, name).replace("postgresql://", "postgresql+psycopg://")
    get_settings.cache_clear()
    command.upgrade(alembic_config(), "head")
    if pw := psycopg.conninfo.conninfo_to_dict(server).get("password"):
        with psycopg.connect(server, autocommit=True) as c:
            c.execute(psycopg.sql.SQL("ALTER ROLE faravar_app PASSWORD {}").format(pw))
    return name


@pytest.fixture
def database(server, template):
    """A fresh migrated database per test: (owner_dsn, app_dsn)."""
    name = f"faravar_t_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(server, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name} TEMPLATE {template}")
    yield _db(server, name), _db(server, name, "faravar_app")
    with psycopg.connect(server, autocommit=True) as c:
        c.execute(f"DROP DATABASE {name} WITH (FORCE)")


class Session:
    """A raw connection as the application role with an explicit security context."""

    def __init__(self, dsn, user=SYSTEM, companies=(), holding=False, clearance=0):
        self.c = psycopg.connect(dsn, autocommit=True, row_factory=psycopg.rows.dict_row)
        self.c.execute("SET search_path = faravar, public")
        for k, v in {"user_id": user, "company_ids": "{" + ",".join(map(str, companies)) + "}",
                     "is_holding": str(holding).lower(), "clearance": str(clearance)}.items():
            self.c.execute("SELECT set_config(%s, %s, false)", (f"app.{k}", v))

    def one(self, sql, *args):
        return self.c.execute(sql, args or None).fetchone()

    def all(self, sql, *args):
        return self.c.execute(sql, args or None).fetchall()

    def insert(self, table, **values):
        cols = ", ".join(values)
        row = {k: psycopg.types.json.Jsonb(v) if isinstance(v, dict) else v for k, v in values.items()}
        return self.one(f"INSERT INTO {table} ({cols}) VALUES ({', '.join(['%s'] * len(row))}) RETURNING *", *row.values())


@pytest.fixture
def session(database):
    opened = []

    def make(**kw):
        s = Session(database[1], **kw)
        opened.append(s)
        return s

    yield make
    for s in opened:
        s.c.close()


@pytest.fixture
def owner(database):
    with psycopg.connect(database[0], autocommit=True, row_factory=psycopg.rows.dict_row) as c:
        c.execute("SET search_path = faravar, public")
        yield c


# --------------------------------------------------------------- API world
PASSWORD = "correct-horse-battery"


@pytest.fixture(scope="session")
def password_hash():
    from faravar.security import hash_password
    return hash_password(PASSWORD)


class User:
    def __init__(self, app, id, person):
        from fastapi.testclient import TestClient

        from faravar.security import make_token
        self.id, self.person = str(id), str(person)
        self.http = TestClient(app, base_url="https://test", raise_server_exceptions=True)
        self.http.cookies.set("faravar_session", make_token(id, 1))

    def call(self, method, path, expect, **kw):
        r = self.http.request(method, "/api/v1" + path, **kw)
        assert r.status_code == expect, f"{method} {path}: {r.status_code} {r.text}"
        return r.json()

    def get(self, path, expect=200, **params):
        return self.call("GET", path, expect, params=params)

    def post(self, path, body=None, expect=201, **kw):
        return self.call("POST", path, expect, json=body or {}, **kw)


class World:
    """Two companies of one holding, with people in ordinary roles."""

    def __init__(self, app, owner, pw):
        self.app, self.owner, self.pw = app, owner, pw
        owner.execute("SELECT set_config('app.user_id', %s, false), set_config('app.is_holding', 'true', false)", (SYSTEM,))
        self.a, self.b = (str(owner.execute("INSERT INTO company (name) VALUES (%s) RETURNING id", (n,)).fetchone()["id"])
                          for n in ("ایمن‌آب آزمایشی", "شرکت دوم آزمایشی"))
        self.admin = self.user("admin", None, "holding_admin", clearance=3, actions=["*"])
        self.reg = self.user("reg", self.a, "registrar")
        self.boss = self.user("boss", self.a, "company_admin", clearance=2, actions=["*"])
        self.reg_b = self.user("reg_b", self.b, "registrar")
        self.boss_b = self.user("boss_b", self.b, "company_admin", actions=["*"])

    def user(self, name, company, role, clearance=0, actions=None, valid_from="2026-01-01", valid_to=None):
        x = self.owner.execute
        person = x("INSERT INTO entity (ontological_kind, display_name, name_normalized, valid_from) VALUES ('capital', %s, %s, '2020-01-01') RETURNING id",
                   (name, name)).fetchone()["id"]
        x("INSERT INTO classification_link (entity_id, concept_id) SELECT %s, id FROM v_taxonomy_concept WHERE code = 'C02.01'", (person,))
        uid = x("INSERT INTO app_user (username, full_name, password_hash, entity_id, clearance) VALUES (%s,%s,%s,%s,%s) RETURNING id",
                (name, name, self.pw, person, clearance)).fetchone()["id"]
        x("INSERT INTO user_company_role (user_id, company_id, role) VALUES (%s,%s,%s)", (uid, company, role))
        if actions:
            x("""INSERT INTO relation (relation_type, subject_entity_id, rights, company_id, valid_from, valid_to)
                 VALUES ('authority_grant', %s, %s, %s, %s, %s)""",
              (person, psycopg.types.json.Jsonb({"actions": actions}), company, valid_from, valid_to))
        return User(self.app, uid, person)

    # -- shortcuts
    def entity(self, name, kind="capital", by=None, **k):
        return (by or self.reg).post("/entities", {"ontological_kind": kind, "display_name": name} | k)

    def concept(self, code):
        return next(n for n in self.reg.get("/taxonomy/tree")["nodes"] if n["code"] == code)["id"]

    def process(self, name, level="station", box="processing", parents=(), by=None, company=None, **k):
        return (by or self.reg).post("/process-defs", {"name": name, "level": level, "box_type": box, "fundamental_actions": [4],
                                     "company_id": company or self.a, "parent_process_entity_ids": list(parents)} | k)

    def case(self, title="پروژهٔ بهبود"):
        i = self.reg.post("/intakes", {"intake_kind": "idea", "title": title, "company_id": self.a})
        self.boss.post(f"/intakes/{i['id']}/triage", {"decision": "accept", "reason": "هم‌راستا"})
        return self.reg.post("/value-cases", {"case_kind": "initiative", "intake_id": i["id"], "title": title, "company_id": self.a})

    def run(self, station, case=None, **k):
        return self.reg.post("/runs", {"process_def_id": station["id"], "company_id": self.a, "run_status": "done", "value_case_id": case and case["id"],
                                       "started_at": "2026-06-01T08:00:00+03:30", "ended_at": "2026-06-01T10:00:00+03:30"} | k)

    def part(self, run, entity, role, **k):
        return self.reg.post(f"/runs/{run['id']}/participations", {"entity_id": entity["id"], "role": role} | k)

    def accept(self, part, accepted=True):
        return self.boss.post(f"/participations/{part['id']}/acceptance", {"expected_version": part["version"], "accepted": accepted})


@pytest.fixture
def world(database, owner, password_hash, tmp_path, monkeypatch):
    from faravar import db
    from faravar.config import get_settings
    from faravar.main import create_app
    monkeypatch.setenv("FARAVAR_APP_DSN", database[1].replace("postgresql://", "postgresql+psycopg://"))
    monkeypatch.setenv("FARAVAR_JWT_SECRET", "t" * 40)
    monkeypatch.setenv("FARAVAR_EVIDENCE_DIR", str(tmp_path / "evidence"))
    get_settings.cache_clear()
    db.engine.cache_clear()
    yield World(create_app(), owner, password_hash)
    db.engine().dispose()
    db.engine.cache_clear()
    get_settings.cache_clear()
