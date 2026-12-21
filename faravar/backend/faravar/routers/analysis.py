from typing import Literal
from uuid import UUID

from fastapi import APIRouter, File, Form, Query, UploadFile

from .. import repo
from ..authority import require_permission
from ..config import get_settings
from ..db import Context, Ctx
from ..errors import AppError
from ..resource import Known, Valid, reads
from ..schemas import PestelIn, SwotIn, VrioIn
from ..services import analysis, importer
from ..services.profile import with_names

router = APIRouter(tags=["analysis"])
reads(router, "/events", "event", pestel_factor=str, company_id=UUID)


@router.post("/analysis/pestel", status_code=201)
def pestel(body: PestelIn, ctx: Ctx = Context):
    require_permission(ctx, "analyse", body.company_id)
    common = {"company_id": body.company_id, "valid_from": body.valid_from, "valid_to": body.valid_to, "evidence_id": body.evidence_id}
    event = repo.insert_first(ctx, "event", common | {"pestel_factor": body.pestel_factor, "title": body.title,
                                                      "description": body.description, "severity": body.severity})
    seen = [repo.insert_first(ctx, "observation", common | {
        "subject_entity_id": a.entity_id, "attribute_key": "environment_modifier", "purpose": "environment", "event_id": event["id"],
        "value": None if a.modifier is None else float(a.modifier), "value_state": "unknown" if a.modifier is None else "known",
        "method": body.method, "source": body.source, "reliability": body.reliability}) for a in body.affected]
    return {"event": event, "observations": seen}


@router.get("/analysis/pestel")
def pestel_list(ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None):
    t = repo.times(known_at, valid_at)
    events = ctx.all(f"SELECT * FROM {repo.source('event', known_at, valid_at)} e ORDER BY valid_from DESC LIMIT 300", **t)
    obs = with_names(ctx, ctx.all(f"""SELECT * FROM {repo.source('observation', known_at, valid_at)} o
        WHERE purpose = 'environment' AND event_id = ANY(:i)""", i=[e["id"] for e in events], **t), "subject_entity_id")
    for e in events:
        e["affected"] = [o for o in obs if o["event_id"] == e["id"]]
    return events


@router.post("/analysis/swot", status_code=201)
def swot_add(body: SwotIn, ctx: Ctx = Context):
    case = repo.get(ctx, "value_case", body.value_case_id)
    require_permission(ctx, "analyse", case["company_id"])
    kinds = {"S": ("strength", 1), "W": ("weakness", -1), "O": ("opportunity", 1), "T": ("threat", -1)}
    for i in body.items:
        kind, sign = kinds[i.quadrant]
        repo.insert_first(ctx, "effect", {"value_case_id": case["id"], "company_id": case["company_id"], "title": i.title, "effect_kind": kind,
                                          "polarity": sign, "swot_quadrant": i.quadrant, "amount": i.amount})
    return analysis.swot(ctx, case["id"])


@router.get("/analysis/swot")
def swot(value_case: UUID, ctx: Ctx = Context):
    repo.get(ctx, "value_case", value_case)
    return analysis.swot(ctx, value_case)


@router.post("/analysis/vrio", status_code=201)
def vrio(body: VrioIn, ctx: Ctx = Context):
    require_permission(ctx, "analyse", body.company_id)
    require_permission(ctx, "approve", body.company_id)  # the result is an accepted state, not only an observation
    answers = {k: getattr(body, k) for k in ("valuable", "rare", "inimitable", "organized")}
    common = {"subject_entity_id": body.entity_id, "company_id": body.company_id, "valid_from": body.valid_from}
    obs = repo.insert_first(ctx, "observation", common | {"attribute_key": "vrio", "purpose": "vrio", "value": answers, "method": body.method,
                                                          "source": body.source, "reliability": body.reliability})
    return repo.insert_first(ctx, "capability_state", common | {
        "state_kind": "vrio", "value": answers | {"result": analysis.vrio_class(**answers)}, "acceptance_rule": "VRIO", "observation_ids": [obs["id"]]})


@router.get("/analysis/vrio")
def vrio_list(ctx: Ctx = Context, known_at: Known = None):
    return with_names(ctx, ctx.all(f"""SELECT * FROM {repo.source('capability_state', known_at)} s WHERE state_kind = 'vrio'
        ORDER BY valid_from DESC LIMIT 300""", **repo.times(known_at, None)), "subject_entity_id")


@router.get("/analysis/bsc")
def bsc(ctx: Ctx = Context, company_id: UUID | None = None):
    return [analysis.bsc(ctx, c) for c in ctx.all("""SELECT * FROM v_value_case WHERE case_kind = 'arrangement'
        AND (CAST(:co AS uuid) IS NULL OR company_id = :co) ORDER BY company_id NULLS FIRST, title LIMIT 100""", co=company_id)]


@router.get("/analysis/evolution-graph")
def evolution_graph(entity: UUID, ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None, depth: int = Query(4, ge=1, le=10)):
    return analysis.evolution_graph(ctx, entity, depth, known_at, valid_at)


@router.post("/integration/import")
def import_file(ctx: Ctx = Context, kind: Literal["items", "bom", "stations"] = Form(), company_id: UUID = Form(), dry_run: bool = Form(True),
                file: UploadFile = File()):
    require_permission(ctx, "register", company_id)
    limit = get_settings().max_upload_mb << 20
    raw = file.file.read(limit + 1)
    if len(raw) > limit:
        raise AppError(413, "TOO_LARGE", "فایل بزرگ‌تر از حد مجاز است")
    return importer.run_import(ctx, kind, importer.parse(raw, file.filename or ""), company_id, dry_run)
