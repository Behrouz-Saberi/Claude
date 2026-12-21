"""faravar migrate | create-admin | check-audit"""
import argparse
import getpass
import os
import sys
from importlib.resources import files

from alembic.config import Config


def alembic_config() -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(files("faravar").joinpath("migrations")))
    return cfg


def _owner():
    from sqlalchemy import create_engine

    from .config import get_settings
    return create_engine(get_settings().owner_dsn, connect_args={"options": "-csearch_path=faravar,public"})


def migrate() -> None:
    from alembic import command
    from psycopg import sql

    command.upgrade(alembic_config(), "head")
    if password := os.environ.get("FARAVAR_APP_PASSWORD"):
        with _owner().begin() as c:
            raw = c.connection.dbapi_connection
            raw.execute(sql.SQL("ALTER ROLE faravar_app PASSWORD {}").format(sql.Literal(password)))


def create_admin(username: str, full_name: str, holding: str, password: str) -> None:
    """First account: holding company, the person, the account, and a documented mandate for them."""
    import json

    from sqlalchemy import text

    from .db import Ctx
    from .repo import insert_first
    from .security import hash_password
    from .text import match_key

    with _owner().begin() as c:
        ctx = Ctx(c, {})
        if ctx.scalar("SELECT 1 FROM user_company_role WHERE role = 'holding_admin' AND revoked_at IS NULL"):
            sys.exit("A holding admin already exists. Create further accounts in the UI.")
        c.execute(text("SELECT set_config('app.user_id', '00000000-0000-4000-8000-000000000001', true), set_config('app.is_holding', 'true', true)"))
        insert_first(ctx, "company", {"name": holding, "kind": "holding"})
        person = insert_first(ctx, "entity", {"ontological_kind": "capital", "display_name": full_name, "name_normalized": match_key(full_name)})
        concept = ctx.scalar("SELECT id FROM v_taxonomy_concept WHERE code = 'C02.01'")
        insert_first(ctx, "classification_link", {"entity_id": person["id"], "concept_id": concept})
        user = ctx.one("""INSERT INTO app_user (username, full_name, password_hash, entity_id, clearance)
            VALUES (:u, :f, :p, :e, 3) RETURNING id""", u=username.lower(), f=full_name, p=hash_password(password), e=person["id"])
        c.execute(text("INSERT INTO user_company_role (user_id, role) VALUES (:u, 'holding_admin')"), {"u": user["id"]})
        insert_first(ctx, "relation", {"relation_type": "authority_grant", "subject_entity_id": person["id"],
                                       "rights": {"actions": ["*"], "basis": "راه‌اندازی اولیهٔ سامانه"}})
        ctx.scalar("SELECT audit_write('admin_created', NULL, CAST(:p AS jsonb))", p=json.dumps({"username": username}))


def main() -> None:
    p = argparse.ArgumentParser(prog="faravar", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate")
    sub.add_parser("check-audit")
    a = sub.add_parser("create-admin")
    a.add_argument("--username", required=True)
    a.add_argument("--full-name", required=True)
    a.add_argument("--holding", default="هلدینگ ایمن‌زی هوشمند")
    args = p.parse_args()
    if args.cmd == "migrate":
        migrate()
    elif args.cmd == "create-admin":
        create_admin(args.username, args.full_name, args.holding, os.environ.get("FARAVAR_ADMIN_PASSWORD") or getpass.getpass("Password: "))
    else:
        with _owner().connect() as c:
            broken = c.exec_driver_sql("SELECT audit_verify()").scalar()
        sys.exit(f"Audit chain is broken at row {broken}" if broken else print("Audit chain is intact"))


if __name__ == "__main__":
    main()
