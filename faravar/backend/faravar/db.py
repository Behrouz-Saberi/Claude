import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from functools import lru_cache

from fastapi import Depends, Request
from sqlalchemy import Connection, Engine, create_engine, text

from .config import get_settings
from .errors import AppError
from .security import read_token


@lru_cache
def engine() -> Engine:
    return create_engine(get_settings().app_dsn, pool_size=10, max_overflow=10, pool_pre_ping=True,
                         connect_args={"options": "-csearch_path=faravar,public"})


@dataclass
class Ctx:
    conn: Connection
    user: dict
    roles: dict[uuid.UUID | None, set[str]] = field(default_factory=dict)  # None: whole holding

    @property
    def user_id(self) -> uuid.UUID:
        return self.user["id"]

    @property
    def company_ids(self) -> list[uuid.UUID]:
        return [c for c in self.roles if c]

    @property
    def is_holding(self) -> bool:
        return None in self.roles

    def all(self, sql: str, **p) -> list[dict]:
        return [dict(r) for r in self.conn.execute(text(sql), p).mappings()]

    def one(self, sql: str, **p) -> dict | None:
        r = self.conn.execute(text(sql), p).mappings().first()
        return dict(r) if r else None

    def scalar(self, sql: str, **p):
        return self.conn.execute(text(sql), p).scalar()


def open_context(conn: Connection, user_id: uuid.UUID) -> Ctx | None:
    ctx = Ctx(conn, {})
    user = ctx.one("SELECT id, username, full_name, entity_id, clearance, is_active, token_version FROM app_user WHERE id = :u",
                   u=user_id)
    if not user:
        return None
    ctx.user = user
    for r in ctx.all("SELECT company_id, role FROM user_company_role WHERE user_id = :u AND revoked_at IS NULL", u=user_id):
        ctx.roles.setdefault(r["company_id"], set()).add(r["role"])
    ctx.conn.execute(text("""SELECT set_config('app.user_id', :u, true), set_config('app.company_ids', :c, true),
        set_config('app.is_holding', :h, true), set_config('app.clearance', :l, true)"""),
        {"u": str(user_id), "c": "{" + ",".join(map(str, ctx.company_ids)) + "}",
         "h": str(ctx.is_holding).lower(), "l": str(user["clearance"])})
    return ctx


def _context(request: Request) -> Iterator[Ctx]:
    claims = read_token(request.cookies.get("faravar_session"))
    if not claims:
        raise AppError(401, "UNAUTHENTICATED", "وارد سامانه شوید")
    with engine().begin() as conn:
        ctx = open_context(conn, uuid.UUID(claims["sub"]))
        if not ctx or not ctx.user["is_active"] or ctx.user["token_version"] != claims["ver"]:
            raise AppError(401, "UNAUTHENTICATED", "نشست شما پایان یافته است")
        request.state.user_id = ctx.user_id
        yield ctx


# scope="function": commit before the response leaves, so a client never sees success for an uncommitted write.
Context = Depends(_context, scope="function")


def audit(action: str, payload: dict, user_id: uuid.UUID | None = None, company_id: uuid.UUID | None = None) -> None:
    """Write an audit row in its own transaction, for events whose main transaction rolls back."""
    import json

    with engine().begin() as conn:
        conn.execute(text("SELECT set_config('app.user_id', :u, true)"), {"u": str(user_id or "")})
        conn.execute(text("SELECT audit_write(:a, :c, CAST(:p AS jsonb))"),
                     {"a": action, "c": company_id, "p": json.dumps(payload, default=str, ensure_ascii=False)})
