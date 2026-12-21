"""List, read, history (and optionally create / new version) endpoints shared by all reference tables."""
from collections.abc import Callable
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request
from pydantic import AwareDatetime, TypeAdapter

from . import repo
from .authority import require_anywhere, require_permission
from .db import Context, Ctx
from .errors import rule

Known = Annotated[AwareDatetime | None, Query(description="با دانسته‌های این تاریخ")]
Valid = Annotated[AwareDatetime | None, Query(description="وضعیت جهان واقعی در این تاریخ")]
_uuid = TypeAdapter(UUID)


def _filters(request: Request, allowed: dict[str, type]) -> dict:
    out = {}
    for k, t in allowed.items():
        if (v := request.query_params.get(k)) not in (None, ""):
            try:
                out[k] = _uuid.validate_python(v) if t is UUID else v
            except ValueError:
                raise rule(f"مقدار «{k}» درست نیست") from None
    return out


def reads(router: APIRouter, path: str, table: str, order: str = "tx_at DESC", **filters: type) -> None:
    @router.get(path, name=f"list {table}")
    def list_(request: Request, ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None,
              limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
        return repo.listing(ctx, table, _filters(request, filters), known_at, valid_at, limit, offset, order=order)

    @router.get(path + "/{id}", name=f"read {table}")
    def read(id: UUID, ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None):
        return repo.get(ctx, table, id, known_at, valid_at)

    @router.get(path + "/{id}/history", name=f"history {table}")
    def hist(id: UUID, ctx: Ctx = Context):
        return repo.history(ctx, table, id)


def check(ctx: Ctx, table: str, perm: str, company_id) -> None:
    scoped = ctx.scalar("SELECT scoped FROM reference_meta WHERE table_name = :t", t=table)
    require_permission(ctx, perm, company_id) if scoped else require_anywhere(ctx, perm)


def creates(router: APIRouter, path: str, table: str, model: type, perm: str = "register",
            prepare: Callable[[Ctx, dict], dict] | None = None) -> None:
    @router.post(path, status_code=201, name=f"create {table}")
    def create(body: model, ctx: Ctx = Context):
        check(ctx, table, perm, getattr(body, "company_id", None))
        values = body.values()
        return repo.insert_first(ctx, table, prepare(ctx, values) if prepare else values)


def versions(router: APIRouter, path: str, table: str, model: type, perm: str = "register") -> None:
    @router.post(path + "/{id}/versions", status_code=201, name=f"new version of {table}")
    def version(id: UUID, body: model, ctx: Ctx = Context):
        check(ctx, table, perm, repo.get(ctx, table, id).get("company_id"))
        return repo.insert_version(ctx, table, id, body.expected_version,
                                   body.model_dump(exclude_unset=True, exclude={"expected_version"}, mode="json"))
