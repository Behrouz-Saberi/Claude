"""The only write path to reference tables: insert a first version, or insert the next one."""
import json
import uuid
from datetime import datetime

from .db import Ctx
from .errors import AppError, not_found

DB_OWNED = {"row_id", "tx_at", "recorded_by"}


def _insert(ctx: Ctx, table: str, values: dict) -> dict:
    cols = ", ".join(values)  # keys come from Pydantic models or from the row itself, never from raw input
    return ctx.one(f"INSERT INTO {table} ({cols}) SELECT {cols} FROM jsonb_populate_record(NULL::{table}, CAST(:j AS jsonb)) "
                   "RETURNING *", j=json.dumps(values, default=str))


def insert_first(ctx: Ctx, table: str, values: dict) -> dict:
    return _insert(ctx, table, {k: v for k, v in values.items() if v is not None})


def insert_version(ctx: Ctx, table: str, id: uuid.UUID, expected_version: int, changes: dict) -> dict:
    old = ctx.one(f"SELECT * FROM {table} WHERE id = :id ORDER BY version DESC LIMIT 1", id=id)
    if not old:
        raise not_found()
    if old["version"] != expected_version:
        raise AppError(409, "CONFLICT", f"این رکورد در این میان تغییر کرده است؛ نسخهٔ جاری {old['version']} است",
                       {"current_version": old["version"]})
    new = {k: v for k, v in old.items() if k not in DB_OWNED} | {"change_request_id": None} | changes
    return _insert(ctx, table, new | {"version": expected_version + 1})


def source(table: str, known_at: datetime | None = None, valid_at: datetime | None = None) -> str:
    """A FROM item for `table`. Binds :known_at / :valid_at when they are given.

    Nothing given: newest version of each record, ended ones included.
    known_at only: the same, as the system knew it then.  valid_at: what held in the world on that date.
    """
    if valid_at:
        known = "CAST(:known_at AS timestamptz)" if known_at else "clock_timestamp()"
        return f"{table}_as_of({known}, CAST(:valid_at AS timestamptz))"
    if known_at:
        return (f"(SELECT * FROM (SELECT DISTINCT ON (id) * FROM {table} WHERE tx_at <= CAST(:known_at AS timestamptz) "
                "ORDER BY id, version DESC) k WHERE record_status = 'active')")
    return f"v_{table}"


def times(known_at, valid_at) -> dict:
    return {k: v for k, v in (("known_at", known_at), ("valid_at", valid_at)) if v}


def get(ctx: Ctx, table: str, id: uuid.UUID, known_at=None, valid_at=None) -> dict:
    row = ctx.one(f"SELECT * FROM {source(table, known_at, valid_at)} s WHERE id = :id", id=id, **times(known_at, valid_at))
    if not row:
        raise not_found()
    return row


def history(ctx: Ctx, table: str, id: uuid.UUID) -> list[dict]:
    rows = ctx.all(f"""SELECT t.*, u.full_name AS recorded_by_name FROM {table} t LEFT JOIN app_user u ON u.id = t.recorded_by
                       WHERE t.id = :id ORDER BY version""", id=id)
    if not rows:
        raise not_found()
    return rows


def listing(ctx: Ctx, table: str, filters: dict, known_at=None, valid_at=None, limit=100, offset=0,
            where: str = "true", order: str = "tx_at DESC", **params) -> dict:
    used = {k: v for k, v in filters.items() if v is not None}
    cond = " AND ".join([f"({where})", *(f"{k} = :{k}" for k in used)])
    src = source(table, known_at, valid_at)
    p = used | params | times(known_at, valid_at)
    return {"total": ctx.scalar(f"SELECT count(*) FROM {src} s WHERE {cond}", **p),
            "items": ctx.all(f"SELECT * FROM {src} s WHERE {cond} ORDER BY {order}, row_id LIMIT :limit OFFSET :offset",
                             limit=limit, offset=offset, **p)}
