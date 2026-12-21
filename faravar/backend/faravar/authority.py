"""Two separate questions: may this account use this function (permission), and did this person hold a documented
mandate on the date of the decision (authority, AX-17)."""
import uuid
from datetime import UTC, datetime

from .db import Ctx
from .errors import forbidden, rule

PERMISSIONS = {
    "register": {"registrar", "company_admin"},
    "approve": {"approver", "company_admin"},
    "analyse": {"analyst", "registrar", "approver", "company_admin"},
    "admin": {"company_admin"},
}
ACTIONS = ("void", "taxonomy", "triage", "lead", "allocate", "outsource", "accept_effect", "reward", "intervene")


def has_permission(ctx: Ctx, perm: str, company_id: uuid.UUID | None) -> bool:
    held = ctx.roles.get(None, set()) | (ctx.roles.get(company_id, set()) if company_id else set())
    return "holding_admin" in held or bool(held & PERMISSIONS[perm])


def require_permission(ctx: Ctx, perm: str, company_id: uuid.UUID | None) -> None:
    if not has_permission(ctx, perm, company_id):
        raise forbidden("نقش شما در این شرکت اجازهٔ این کار را نمی‌دهد", detail={"permission": perm, "company_id": company_id})


def require_anywhere(ctx: Ctx, perm: str) -> None:
    """For the holding-wide registry (entities, capabilities), where records belong to no single company."""
    if not any(has_permission(ctx, perm, c) for c in ctx.roles):
        raise forbidden("نقش شما اجازهٔ این کار را نمی‌دهد", detail={"permission": perm})


def require_holding_admin(ctx: Ctx) -> None:
    if "holding_admin" not in ctx.roles.get(None, set()):
        raise forbidden("این کار فقط با مدیر هلدینگ است")


def require_authority(ctx: Ctx, action: str, company_id: uuid.UUID | None, at: datetime | None = None) -> uuid.UUID:
    assert action in ACTIONS
    at = at or datetime.now(UTC)
    if at > datetime.now(UTC):
        raise rule("تاریخ تصمیم نمی‌تواند در آینده باشد")
    found = ctx.one("""SELECT id FROM relation_as_of(clock_timestamp(), CAST(:at AS timestamptz))
        WHERE relation_type = 'authority_grant' AND relation_state = 'active' AND subject_entity_id = :person
          AND (company_id IS NULL OR company_id = CAST(:company AS uuid))
          AND (rights->'actions' @> to_jsonb(CAST(:action AS text)) OR rights->'actions' @> '"*"')
        ORDER BY company_id NULLS LAST LIMIT 1""", at=at, person=ctx.user["entity_id"], company=company_id, action=action)
    if not found:
        raise forbidden("برای این تصمیم در تاریخ آن اختیار مستندی ندارید", "AUTHORITY",
                        {"action": action, "company_id": company_id, "at": at})
    return found["id"]
