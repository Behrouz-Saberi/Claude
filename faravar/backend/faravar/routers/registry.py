"""Entities, taxonomy, relations, claims, branches, evidence."""
import hashlib
import os
import tempfile
from uuid import UUID

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import AwareDatetime

from .. import repo
from ..authority import require_anywhere, require_permission
from ..config import get_settings
from ..db import Context, Ctx
from ..errors import AppError, forbidden, not_found, rule
from ..resource import Known, Valid, check, creates, reads, versions
from ..schemas import (AttributeChange, AttributeIn, BranchIn, ClassificationIn, EntityChange, EntityIn, RelationChange,
                       RelationIn)
from ..services import profile
from ..text import like, match_key

router = APIRouter(tags=["registry"])


# ---------------------------------------------------------------- entities
def register_entity(ctx: Ctx, body: EntityIn) -> dict:
    found = {r["id"]: r | {"reason": "نام یکسان"} for r in ctx.all(
        "SELECT id, display_name FROM v_entity WHERE name_normalized = :n AND ontological_kind = :k LIMIT 20",
        n=match_key(body.display_name), k=body.ontological_kind)}
    for i in body.identifiers:
        for r in ctx.all("SELECT e.id, e.display_name FROM find_by_identifier(:k, :v) f JOIN v_entity e ON e.id = f",
                         k=i.key, v=match_key(i.value)):
            found[r["id"]] = r | {"reason": f"شناسهٔ یکسان ({i.key})"}
    if found and not body.confirm_new_reason:
        candidates = list(found.values())
        raise AppError(409, "DUPLICATE", "موجودیت مشابهی ثبت شده است؛ همان را به کار ببرید یا دلیل ثبت تازه را بنویسید",
                       {"candidates": candidates},
                       audit=("duplicate_stopped", {"name": body.display_name, "candidates": candidates}, body.company_id))
    values = body.values("identifiers", "confirm_new_reason", "concept_id", "company_id")
    row = repo.insert_first(ctx, "entity", values | {"name_normalized": match_key(body.display_name)})
    if found:
        ctx.scalar("SELECT audit_write('duplicate_overridden', CAST(:c AS uuid), jsonb_build_object('entity_id', CAST(:e AS text),"
                   " 'reason', CAST(:r AS text), 'candidates', to_jsonb(CAST(:x AS text[]))))",
                   c=body.company_id, e=str(row["id"]), r=body.confirm_new_reason, x=[str(k) for k in found])
    if body.concept_id:
        repo.insert_first(ctx, "classification_link", {"entity_id": row["id"], "concept_id": body.concept_id,
                                                       "valid_from": row["valid_from"]})
    for i in body.identifiers:
        require_permission(ctx, "register", body.company_id)
        repo.insert_first(ctx, "attribute_claim", {
            "entity_id": row["id"], "attribute_key": i.key, "value": match_key(i.value), "company_id": body.company_id,
            "sensitivity": 2 if i.key == "national_code" else 0, "legal_basis": i.legal_basis, "valid_from": row["valid_from"]})
    return row


@router.post("/entities", status_code=201)
def create_entity(body: EntityIn, ctx: Ctx = Context):
    require_anywhere(ctx, "register")
    return register_entity(ctx, body)


@router.get("/entities")
def list_entities(ctx: Ctx = Context, q: str | None = None, kind: str | None = None, concept_id: UUID | None = None,
                  known_at: Known = None, valid_at: Valid = None,
                  limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0)):
    where, p = ["true"], {}
    if q and match_key(q):
        where.append("(name_normalized LIKE :q OR s.id::text LIKE :idq OR s.id IN (SELECT entity_id FROM v_attribute_claim "
                     "WHERE attribute_key IN ('serial_no','item_code') AND value #>> '{}' LIKE :q))")
        p |= {"q": like(q), "idq": like(q)[1:]}
    if concept_id:  # includes everything below the chosen class
        where.append("""s.id IN (WITH RECURSIVE d(id) AS (SELECT CAST(:concept AS uuid) UNION
            SELECT child_concept_id FROM v_taxonomy_edge JOIN d ON parent_concept_id = d.id)
            SELECT entity_id FROM v_classification_link JOIN d ON concept_id = d.id
            WHERE valid_to IS NULL OR valid_to > clock_timestamp())""")
        p["concept"] = concept_id
    out = repo.listing(ctx, "entity", {"ontological_kind": kind}, known_at, valid_at, limit, offset,
                       where=" AND ".join(where), order="display_name", **p)
    names = {}
    for r in ctx.all("""SELECT l.entity_id, string_agg(c.name_fa, '، ' ORDER BY c.code) n FROM v_classification_link l
                        JOIN v_taxonomy_concept c ON c.id = l.concept_id WHERE l.entity_id = ANY(:ids)
                        AND (l.valid_to IS NULL OR l.valid_to > clock_timestamp()) GROUP BY 1""",
                     ids=[i["id"] for i in out["items"]]):
        names[r["entity_id"]] = r["n"]
    for i in out["items"]:
        i["classes"] = names.get(i["id"])
    return out


@router.get("/entities/{id}")
def read_entity(id: UUID, ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None):
    return repo.get(ctx, "entity", id, known_at, valid_at)


@router.get("/entities/{id}/history")
def entity_history(id: UUID, ctx: Ctx = Context):
    return repo.history(ctx, "entity", id)


@router.post("/entities/{id}/versions", status_code=201)
def change_entity(id: UUID, body: EntityChange, ctx: Ctx = Context):
    require_anywhere(ctx, "register")
    changes = body.values("expected_version")
    if body.display_name:
        changes["name_normalized"] = match_key(body.display_name)
    return repo.insert_version(ctx, "entity", id, body.expected_version, changes)


@router.get("/entities/{id}/profile")
def entity_profile(id: UUID, ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None):
    return profile.build(ctx, id, known_at, valid_at)


@router.get("/entities/{id}/conflicts")
def entity_conflicts(id: UUID, ctx: Ctx = Context, known_at: Known = None):
    return profile.conflicts(ctx, id, known_at)


@router.post("/entities/{id}/attributes", status_code=201)
def add_attribute(id: UUID, body: AttributeIn, ctx: Ctx = Context):
    require_permission(ctx, "register", body.company_id)
    if body.sensitivity > ctx.user["clearance"]:
        raise forbidden("سطح دسترسی شما برای ثبت این ویژگی کافی نیست")
    values = body.values() | {"entity_id": id}
    if body.attribute_key in ("national_code", "serial_no", "item_code") and isinstance(body.value, str):
        values["value"] = match_key(body.value)
        if body.attribute_key == "national_code" and body.sensitivity < 2:
            raise rule("کد ملی باید با محرمانگی ۲ یا بالاتر ثبت شود")
    return repo.insert_first(ctx, "attribute_claim", values)


reads(router, "/attributes", "attribute_claim", entity_id=UUID, attribute_key=str)
versions(router, "/attributes", "attribute_claim", AttributeChange)
reads(router, "/branches", "branch", entity_id=UUID, company_id=UUID)
creates(router, "/branches", "branch", BranchIn)
reads(router, "/classifications", "classification_link", entity_id=UUID, concept_id=UUID)
creates(router, "/classifications", "classification_link", ClassificationIn)


@router.post("/classifications/{id}/end", status_code=201)
def end_classification(id: UUID, expected_version: int, ctx: Ctx = Context):
    require_anywhere(ctx, "register")
    now = ctx.scalar("SELECT clock_timestamp()")
    return repo.insert_version(ctx, "classification_link", id, expected_version, {"valid_to": now})


# ---------------------------------------------------------------- taxonomy
@router.get("/taxonomy/tree")
def taxonomy_tree(ctx: Ctx = Context, known_at: Known = None):
    t = repo.times(known_at, None)
    nodes = ctx.all(f"""SELECT c.id, c.version, c.code, c.name_fa, c.name_en, c.level, c.definition,
        (SELECT count(DISTINCT l.entity_id) FROM v_classification_link l WHERE l.concept_id = c.id
           AND (l.valid_to IS NULL OR l.valid_to > clock_timestamp())) AS entities
        FROM {repo.source('taxonomy_concept', known_at)} c ORDER BY c.code""", **t)
    edges = ctx.all(f"SELECT parent_concept_id, child_concept_id FROM {repo.source('taxonomy_edge', known_at)} e", **t)
    return {"nodes": nodes, "edges": edges}


@router.get("/taxonomy/concepts/{id}/history")
def concept_history(id: UUID, ctx: Ctx = Context):
    return repo.history(ctx, "taxonomy_concept", id)


# --------------------------------------------------------------- relations
def _relation_guard(ctx: Ctx, relation_type: str, company_id, subject) -> None:
    if relation_type != "authority_grant":
        return require_permission(ctx, "register", company_id)
    require_permission(ctx, "admin", company_id)
    if subject == ctx.user["entity_id"] and "holding_admin" not in ctx.roles.get(None, set()):
        raise forbidden("کسی نمی‌تواند برای خودش اختیار ثبت کند")


@router.post("/relations", status_code=201)
def create_relation(body: RelationIn, ctx: Ctx = Context):
    _relation_guard(ctx, body.relation_type, body.company_id, body.subject_entity_id)
    return repo.insert_first(ctx, "relation", body.values())


@router.post("/relations/{id}/changes", status_code=201)
def change_relation(id: UUID, body: RelationChange, ctx: Ctx = Context):
    """RCH: the relation itself is never removed; the change and its reason are recorded next to it."""
    old = repo.get(ctx, "relation", id)
    _relation_guard(ctx, old["relation_type"], old["company_id"], old["subject_entity_id"])
    if old["valid_to"]:
        raise rule("این رابطه پیش‌تر پایان یافته است")
    cr = repo.insert_first(ctx, "change_request", {
        "kind": "relation_change", "target_table": "relation", "target_id": id, "target_version": body.expected_version,
        "reason": body.reason, "requested_by": ctx.user_id, "approved_by": ctx.user_id, "approval_status": "approved",
        "payload": {"action": body.action, "effective_at": body.effective_at}, "company_id": old["company_id"],
        "evidence_id": None})
    changes: dict = {"change_request_id": cr["id"]}
    if body.action == "end":
        changes["valid_to"] = body.effective_at
    else:
        if body.effective_at < old["valid_from"]:
            raise rule("تاریخ تغییر پیش از آغاز رابطه است")
        changes["valid_from"] = body.effective_at
        if body.action == "transform":
            changes |= body.values("expected_version", "action", "effective_at", "reason")
        else:
            changes["relation_state"] = "suspended" if body.action == "suspend" else "active"
    return repo.insert_version(ctx, "relation", id, body.expected_version, changes)


@router.get("/relations")
def list_relations(ctx: Ctx = Context, entity_id: UUID | None = None, relation_type: str | None = None,
                   company_id: UUID | None = None, known_at: Known = None, valid_at: Valid = None,
                   limit: int = Query(200, ge=1, le=500), offset: int = Query(0, ge=0)):
    out = repo.listing(ctx, "relation", {"relation_type": relation_type, "company_id": company_id}, known_at, valid_at, limit, offset,
                       where="CAST(:e AS uuid) IS NULL OR subject_entity_id = :e OR object_entity_id = :e", e=entity_id)
    return out | {"items": profile.with_names(ctx, out["items"], "subject_entity_id", "object_entity_id")}


@router.get("/relations/{id}")
def read_relation(id: UUID, ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None):
    return repo.get(ctx, "relation", id, known_at, valid_at)


@router.get("/relations/{id}/history")
def relation_history(id: UUID, ctx: Ctx = Context):
    return repo.history(ctx, "relation", id)


# ---------------------------------------------------------------- evidence
@router.post("/evidence", status_code=201)
def create_evidence(ctx: Ctx = Context, kind: str = Form(), title: str = Form(min_length=1), company_id: UUID | None = Form(None),
                    source: str | None = Form(None), description: str | None = Form(None), uri: str | None = Form(None),
                    captured_at: AwareDatetime | None = Form(None), entity_id: UUID | None = Form(None),
                    process_def_id: UUID | None = Form(None), value_case_id: UUID | None = Form(None),
                    file: UploadFile | None = File(None)):
    check(ctx, "evidence", "register", company_id)
    values = dict(kind=kind, title=title, company_id=company_id, source=source, description=description, uri=uri,
                  captured_at=captured_at, entity_id=entity_id, process_def_id=process_def_id, value_case_id=value_case_id)
    if file and file.filename:
        values |= {"sha256": _store(file), "file_name": os.path.basename(file.filename)[:255], "media_type": file.content_type}
    return repo.insert_first(ctx, "evidence", values)


def _store(file: UploadFile) -> str:
    s = get_settings()
    s.evidence_dir.mkdir(parents=True, exist_ok=True)
    digest, size = hashlib.sha256(), 0
    with tempfile.NamedTemporaryFile(dir=s.evidence_dir, delete=False) as tmp:
        try:
            while chunk := file.file.read(1 << 20):
                size += len(chunk)
                if size > s.max_upload_mb << 20:
                    raise AppError(413, "TOO_LARGE", f"حجم فایل بیش از {s.max_upload_mb} مگابایت است")
                digest.update(chunk)
                tmp.write(chunk)
            tmp.flush()
            os.fsync(tmp.fileno())
            os.replace(tmp.name, s.evidence_dir / digest.hexdigest())
        except BaseException:
            os.path.exists(tmp.name) and os.unlink(tmp.name)
            raise
    return digest.hexdigest()


reads(router, "/evidence", "evidence", entity_id=UUID, process_def_id=UUID, value_case_id=UUID, company_id=UUID, kind=str)


@router.get("/evidence/{id}/file")
def evidence_file(id: UUID, ctx: Ctx = Context):
    row = repo.get(ctx, "evidence", id)
    path = get_settings().evidence_dir / (row["sha256"] or "-")
    if not row["sha256"] or not path.is_file():
        raise not_found("فایل گواه")
    # Always a download: an uploaded HTML or SVG must never run on this origin.
    return FileResponse(path, filename=row["file_name"], media_type="application/octet-stream",
                        headers={"X-Content-Type-Options": "nosniff"})
