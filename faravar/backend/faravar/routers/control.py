"""Documented void, change requests, interventions, audit, administration."""
import json
from collections import defaultdict
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

import jdatetime
from fastapi import APIRouter, Query

from .. import repo
from ..authority import require_authority, require_holding_admin, require_permission
from ..db import Context, Ctx
from ..errors import forbidden, not_found, rule
from ..resource import Known, reads
from ..schemas import (CompanyChange, CompanyIn, ConversionIn, Decision, InterventionIn, RoleIn, RuleChange, TaxonomyChangeIn,
                       UserChange, UserIn, VoidIn)
from ..security import hash_password

router = APIRouter(tags=["control"])


@router.post("/void", status_code=201)
def request_void(body: VoidIn, ctx: Ctx = Context):
    if not ctx.scalar("SELECT 1 FROM reference_meta WHERE table_name = :t AND is_reference AND table_name <> 'audit_log'", t=body.table):
        raise rule("ابطال برای این نوع رکورد معنا ندارد")
    target = repo.get(ctx, body.table, body.id)
    company = target["company_id"] or body.company_id
    require_permission(ctx, "register", company)
    if ctx.scalar("""SELECT 1 FROM v_change_request WHERE kind = 'void' AND target_id = :i AND approval_status = 'pending'""", i=body.id):
        raise rule("درخواست ابطال این رکورد در انتظار تأیید است")
    return repo.insert_first(ctx, "change_request", {
        "kind": "void", "target_table": body.table, "target_id": body.id, "target_version": target["version"], "reason": body.reason,
        "requested_by": ctx.user_id, "company_id": company, "evidence_id": body.evidence_id})


@router.post("/taxonomy/changes", status_code=201)
def request_taxonomy_change(body: TaxonomyChangeIn, ctx: Ctx = Context):
    require_permission(ctx, "register", body.company_id)
    if body.op == "add":
        if not (body.parent_id and body.code):
            raise rule("برای طبقهٔ تازه، والد و کد لازم است")
        repo.get(ctx, "taxonomy_concept", body.parent_id)
    elif not (body.concept_id and body.expected_version):
        raise rule("طبقه‌ای که نامش عوض می‌شود مشخص نیست")
    return repo.insert_first(ctx, "change_request", {
        "kind": "taxonomy_change", "reason": body.reason, "requested_by": ctx.user_id, "company_id": body.company_id,
        "target_table": "taxonomy_concept" if body.concept_id else None, "target_id": body.concept_id,
        "target_version": body.expected_version, "payload": body.values("reason", "company_id")})


@router.post("/change-requests/{id}/decision", status_code=201)
def decide(id: UUID, body: Decision, ctx: Ctx = Context):
    cr = repo.get(ctx, "change_request", id)
    if cr["kind"] not in ("void", "taxonomy_change") or cr["approval_status"] != "pending":
        raise rule("این درخواست در انتظار تصمیم نیست")
    require_permission(ctx, "approve", cr["company_id"])
    if cr["requested_by"] == ctx.user_id:
        raise forbidden("تأییدکننده باید کسی غیر از درخواست‌کننده باشد", "FOUR_EYES")
    authority = require_authority(ctx, "void" if cr["kind"] == "void" else "taxonomy", cr["company_id"])
    done = repo.insert_version(ctx, "change_request", id, body.expected_version, {
        "approval_status": "approved" if body.approve else "rejected", "approved_by": ctx.user_id,
        "decision_reason": body.reason, "authority_relation_id": authority})
    if body.approve and cr["kind"] == "void":
        # target_version: if the record changed since the request, the approver has not seen what would be voided.
        repo.insert_version(ctx, cr["target_table"], cr["target_id"], cr["target_version"],
                            {"record_status": "voided", "change_request_id": id})
    elif body.approve:
        _apply_taxonomy(ctx, cr["payload"], id)
    return done


def _apply_taxonomy(ctx: Ctx, p: dict, cr_id: UUID) -> None:
    names = {k: p[k] for k in ("name_fa", "name_en", "definition") if k in p} | {"change_request_id": cr_id}
    if p["op"] == "rename":
        repo.insert_version(ctx, "taxonomy_concept", UUID(p["concept_id"]), p["expected_version"], names)
        return
    parent = repo.get(ctx, "taxonomy_concept", UUID(p["parent_id"]))
    level = {"class": "subclass", "subclass": "type"}.get(parent["level"])
    if not level:
        raise rule("زیر «نوع تخصصی» طبقهٔ دیگری ثبت نمی‌شود")
    c = repo.insert_first(ctx, "taxonomy_concept", names | {"code": p["code"], "level": level})
    repo.insert_first(ctx, "taxonomy_edge", {"parent_concept_id": parent["id"], "child_concept_id": c["id"], "change_request_id": cr_id})


@router.get("/change-requests")
def list_requests(ctx: Ctx = Context, kind: str | None = None, approval_status: str | None = None, target_id: UUID | None = None,
                  limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
    out = repo.listing(ctx, "change_request", {"kind": kind, "approval_status": approval_status, "target_id": target_id}, limit=limit, offset=offset)
    names = {u["id"]: u["full_name"] for u in ctx.all("SELECT id, full_name FROM app_user")}
    for r in out["items"]:
        r |= {"requested_by_name": names.get(r["requested_by"]), "approved_by_name": names.get(r["approved_by"]),
              "own": r["requested_by"] == ctx.user_id}
    return out


@router.get("/change-requests/{id}/target")
def request_target(id: UUID, ctx: Ctx = Context):
    """What exactly would be voided or renamed, in the version the request was made for."""
    cr = repo.get(ctx, "change_request", id)
    return cr["target_table"] and ctx.one(f"SELECT * FROM {cr['target_table']} WHERE id = :i AND version = :v",
                                          i=cr["target_id"], v=cr["target_version"])


# ----------------------------------------------------------- interventions
@router.post("/interventions", status_code=201)
def intervene(body: InterventionIn, ctx: Ctx = Context):
    target = repo.get(ctx, body.target_table, body.target_id)
    authority = require_authority(ctx, "intervene", target["company_id"], body.decided_at)
    return repo.insert_first(ctx, "change_request", body.values("decided_at") | {
        "kind": "intervention", "target_version": target["version"], "requested_by": ctx.user_id, "approved_by": ctx.user_id,
        "approval_status": "approved", "authority_relation_id": authority, "company_id": target["company_id"], "valid_from": body.decided_at})


@router.post("/interventions/{id}/convert", status_code=201)
def convert(id: UUID, body: ConversionIn, ctx: Ctx = Context):
    """A project intervention becomes a standing control point. Its historical label does not change."""
    cr = repo.get(ctx, "change_request", id)
    if cr["kind"] != "intervention" or cr["intervention_type"] != "project" or cr["converted_to_process_def_id"]:
        raise rule("فقط مداخلهٔ پراجکتیِ تبدیل‌نشده به کنترل پراسسی تبدیل می‌شود")
    d = repo.get(ctx, "process_def", body.process_def_id)
    require_authority(ctx, "intervene", cr["company_id"])
    require_permission(ctx, "register", d["company_id"])
    repo.insert_version(ctx, "process_def", d["id"], body.process_def_expected_version, {
        "control_points": [*d["control_points"], body.control_point.values() | {"from_intervention": str(id)}],
        "valid_from": ctx.scalar("SELECT clock_timestamp()")})
    return repo.insert_version(ctx, "change_request", id, body.expected_version, {"converted_to_process_def_id": d["id"]})


@router.get("/reports/interventions/trend")
def intervention_trend(ctx: Ctx = Context, known_at: Known = None, company_id: UUID | None = None):
    rows = ctx.all(f"""SELECT * FROM {repo.source('change_request', known_at)} c WHERE kind = 'intervention'
        AND (CAST(:co AS uuid) IS NULL OR company_id = :co) ORDER BY valid_from""", co=company_id, **repo.times(known_at, None))
    months: dict = defaultdict(lambda: {"process": 0, "project": 0, "converted": 0})
    matrix = {f"{t}-{d}": 0 for t in ("process", "project") for d in (1, 2, 3)}
    for r in rows:
        local: datetime = r["valid_from"].astimezone(ZoneInfo("Asia/Tehran"))
        j = jdatetime.date.fromgregorian(date=local.date())
        m = months[f"{j.year:04d}/{j.month:02d}"]
        m[r["intervention_type"]] += 1
        m["converted"] += r["converted_to_process_def_id"] is not None
        matrix[f"{r['intervention_type']}-{r['intervention_depth']}"] += 1
    series = [{"month": k, **v, "project_share": round(v["project"] / (v["project"] + v["process"]), 4)} for k, v in sorted(months.items())]
    projects = sum(m["project"] for m in months.values())
    return {"matrix": matrix, "months": series, "total": len(rows), "project_share": round(projects / len(rows), 4) if rows else None}


# ------------------------------------------------------------------- audit
def _require_audit(ctx: Ctx) -> None:
    if not any({"company_admin", "holding_admin"} & r for r in ctx.roles.values()):
        raise forbidden("دیدن گزارش ممیزی فقط با مدیر شرکت یا هلدینگ است")


@router.get("/audit")
def audit_list(ctx: Ctx = Context, action: str | None = None, table_name: str | None = None, record_id: UUID | None = None,
               limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
    _require_audit(ctx)
    cond, p = ["(company_id IS NOT NULL OR :h)"], {"h": ctx.is_holding}
    if not ctx.is_holding:
        cond.append("company_id = ANY(:mine)")
        p["mine"] = [c for c, r in ctx.roles.items() if "company_admin" in r]
    for k, v in (("action", action), ("table_name", table_name), ("record_id", record_id)):
        if v:
            cond.append(f"{k} = :{k}")
            p[k] = v
    where = " AND ".join(cond)
    return {"total": ctx.scalar(f"SELECT count(*) FROM audit_log WHERE {where}", **p),
            "items": ctx.all(f"""SELECT a.*, u.full_name AS actor_name FROM audit_log a LEFT JOIN app_user u ON u.id = a.actor_user_id
                WHERE {where} ORDER BY seq DESC LIMIT :limit OFFSET :offset""", limit=limit, offset=offset, **p)}


@router.get("/audit/verify")
def audit_verify(ctx: Ctx = Context):
    require_holding_admin(ctx)
    return {"first_broken_seq": ctx.scalar("SELECT audit_verify()"), "rows": ctx.scalar("SELECT count(*) FROM audit_log")}


# ---------------------------------------------------------- administration
def _log_admin(ctx: Ctx, action: str, payload: dict, company_id=None) -> None:
    ctx.scalar("SELECT audit_write(:a, :c, CAST(:p AS jsonb))", a=action, c=company_id, p=json.dumps(payload, default=str, ensure_ascii=False))


reads(router, "/admin/companies", "company", order="kind, name")
reads(router, "/admin/rules", "rule_config", order="key", key=str)


@router.post("/admin/companies", status_code=201)
def create_company(body: CompanyIn, ctx: Ctx = Context):
    require_holding_admin(ctx)
    return repo.insert_first(ctx, "company", body.values())


@router.post("/admin/companies/{id}/versions", status_code=201)
def change_company(id: UUID, body: CompanyChange, ctx: Ctx = Context):
    """A company that leaves gets an end date; its records stay."""
    require_holding_admin(ctx)
    return repo.insert_version(ctx, "company", id, body.expected_version,
                               body.model_dump(exclude_unset=True, exclude={"expected_version"}, mode="json"))


@router.post("/admin/rules/{id}/versions", status_code=201)
def change_rule(id: UUID, body: RuleChange, ctx: Ctx = Context):
    require_holding_admin(ctx)
    return repo.insert_version(ctx, "rule_config", id, body.expected_version, body.values("expected_version"))


@router.get("/admin/users")
def list_users(ctx: Ctx = Context):
    require_holding_admin(ctx)
    users = ctx.all("""SELECT u.id, u.username, u.full_name, u.entity_id, u.clearance, u.is_active, u.created_at, e.display_name AS entity_name
        FROM app_user u LEFT JOIN v_entity e ON e.id = u.entity_id WHERE u.username <> 'system' ORDER BY u.username""")
    roles = defaultdict(list)
    for r in ctx.all("SELECT id, user_id, company_id, role FROM user_company_role WHERE revoked_at IS NULL"):
        roles[r["user_id"]].append(r)
    return [u | {"roles": roles[u["id"]]} for u in users]


@router.post("/admin/users", status_code=201)
def create_user(body: UserIn, ctx: Ctx = Context):
    require_holding_admin(ctx)
    if body.entity_id:
        repo.get(ctx, "entity", body.entity_id)
    row = ctx.one("""INSERT INTO app_user (username, full_name, password_hash, entity_id, clearance)
        VALUES (:username, :full_name, :h, :entity_id, :clearance) RETURNING id, username, full_name, entity_id, clearance""",
                  h=hash_password(body.password), **body.model_dump(exclude={"password"}))
    _log_admin(ctx, "user_created", row)
    return row


@router.patch("/admin/users/{id}")
def change_user(id: UUID, body: UserChange, ctx: Ctx = Context):
    require_holding_admin(ctx)
    changes = body.model_dump(exclude_unset=True)
    if id == ctx.user_id and changes.get("is_active") is False:
        raise rule("نمی‌توانید حساب خودتان را غیرفعال کنید")
    if any(changes.get(k, 0) is None for k in ("full_name", "clearance", "is_active", "password")):
        raise rule("این مقدار نمی‌تواند خالی باشد")
    logged = {k: v for k, v in changes.items() if k != "password"} | ({"password": "changed"} if "password" in changes else {})
    if "password" in changes:
        changes["password_hash"] = hash_password(changes.pop("password"))
    if not changes:
        raise rule("تغییری داده نشده است")
    sets = ", ".join(f"{k} = :{k}" for k in changes)  # keys are the fields of UserChange
    bump = ", token_version = token_version + 1" if {"password_hash", "is_active"} & changes.keys() else ""
    row = ctx.one(f"UPDATE app_user SET {sets}{bump} WHERE id = :id AND username <> 'system' "
                  "RETURNING id, username, full_name, entity_id, clearance, is_active", id=id, **changes)
    if not row:
        raise not_found("کاربر")
    _log_admin(ctx, "user_changed", {"user_id": id, **logged})
    return row


@router.post("/admin/users/{id}/roles", status_code=201)
def grant_role(id: UUID, body: RoleIn, ctx: Ctx = Context):
    require_holding_admin(ctx)
    if body.role == "holding_admin" and body.company_id:
        raise rule("مدیر هلدینگ نقشی در سطح کل هلدینگ است")
    if body.company_id:
        repo.get(ctx, "company", body.company_id)
    if not ctx.scalar("SELECT 1 FROM app_user WHERE id = :i AND username <> 'system'", i=id):
        raise not_found("کاربر")
    if ctx.scalar("""SELECT 1 FROM user_company_role WHERE user_id = :u AND role = :r AND revoked_at IS NULL
                     AND company_id IS NOT DISTINCT FROM CAST(:c AS uuid)""", u=id, r=body.role, c=body.company_id):
        raise rule("کاربر این نقش را دارد")
    row = ctx.one("INSERT INTO user_company_role (user_id, company_id, role) VALUES (:u, :c, :r) RETURNING *", u=id, c=body.company_id, r=body.role)
    _log_admin(ctx, "role_granted", row, body.company_id)
    return row


@router.post("/admin/roles/{role_id}/revoke")
def revoke_role(role_id: int, ctx: Ctx = Context):
    require_holding_admin(ctx)
    row = ctx.one("UPDATE user_company_role SET revoked_at = now() WHERE id = :i AND revoked_at IS NULL RETURNING *", i=role_id)
    if not row:
        raise not_found("نقش")
    if row["role"] == "holding_admin" and not ctx.scalar("""SELECT 1 FROM user_company_role r JOIN app_user u ON u.id = r.user_id
            WHERE r.role = 'holding_admin' AND r.revoked_at IS NULL AND u.is_active"""):
        raise rule("دست‌کم یک مدیر هلدینگ باید بماند")
    _log_admin(ctx, "role_revoked", row, row["company_id"])
    return row
