"""Capabilities, observations, accepted states, process definitions, runs, participation, lineage."""
from uuid import UUID

from fastapi import APIRouter

from .. import repo
from ..authority import require_permission
from ..db import Context, Ctx
from ..errors import rule
from ..resource import Known, Valid, creates, reads, versions
from ..schemas import (AcceptanceIn, CapabilityChange, CapabilityIn, CapabilityStateIn, LineageIn, ObservationIn, ParticipationChange,
                       ParticipationIn, ProcessDefChange, ProcessDefIn, RunChange, RunIn)
from ..services.profile import conflicts, with_names
from ..text import match_key

router = APIRouter(tags=["processes"])

reads(router, "/capabilities", "capability", order="code", code=str)
creates(router, "/capabilities", "capability", CapabilityIn)
versions(router, "/capabilities", "capability", CapabilityChange)
reads(router, "/observations", "observation", subject_entity_id=UUID, subject_run_id=UUID, capability_id=UUID, purpose=str,
      event_id=UUID, company_id=UUID)
creates(router, "/observations", "observation", ObservationIn, "analyse")
reads(router, "/capability-states", "capability_state", subject_entity_id=UUID, state_kind=str)
creates(router, "/capability-states", "capability_state", CapabilityStateIn, "approve")


@router.get("/conflicts")
def all_conflicts(ctx: Ctx = Context, known_at: Known = None):
    return conflicts(ctx, None, known_at)


# ------------------------------------------------------------- definitions
@router.post("/process-defs", status_code=201)
def create_process_def(body: ProcessDefIn, ctx: Ctx = Context):
    require_permission(ctx, "register", body.company_id)
    values = body.values("parent_process_entity_ids")
    if not body.process_entity_id:
        e = repo.insert_first(ctx, "entity", {"ontological_kind": "process", "display_name": body.name,
                                              "name_normalized": match_key(body.name), "valid_from": body.valid_from})
        values["process_entity_id"] = e["id"]
    row = repo.insert_first(ctx, "process_def", values)
    for parent in dict.fromkeys(body.parent_process_entity_ids):
        repo.insert_first(ctx, "relation", {"relation_type": "part_of", "subject_entity_id": row["process_entity_id"],
                                            "object_entity_id": parent, "company_id": body.company_id, "valid_from": body.valid_from})
    return row


reads(router, "/process-defs", "process_def", order="name", process_entity_id=UUID, level=str, box_type=str, company_id=UUID)
versions(router, "/process-defs", "process_def", ProcessDefChange)


@router.get("/process-tree")
def process_tree(ctx: Ctx = Context, known_at: Known = None, valid_at: Valid = None):
    """A banyan, not a tree: a node with several parents appears once, with several edges."""
    t = repo.times(known_at, valid_at)
    nodes = ctx.all(f"""SELECT id, process_entity_id, version, name, level, box_type, fundamental_actions, company_id, nominal_capacity, unit,
        jsonb_array_length(control_points) AS control_points FROM {repo.source('process_def', known_at, valid_at)} d
        ORDER BY process_level_no(level), name""", **t)
    ended = "" if valid_at else "AND (r.valid_to IS NULL OR r.valid_to > clock_timestamp())"
    edges = ctx.all(f"""SELECT r.id, r.object_entity_id AS parent, r.subject_entity_id AS child
        FROM {repo.source('relation', known_at, valid_at)} r WHERE r.relation_type = 'part_of' {ended}""", **t)
    known = {n["process_entity_id"] for n in nodes}
    return {"nodes": nodes, "edges": [e for e in edges if e["parent"] in known and e["child"] in known]}


# -------------------------------------------------------------------- runs
def _pin(ctx: Ctx, values: dict) -> dict:
    if "process_def_version" not in values:
        values["process_def_version"] = repo.get(ctx, "process_def", UUID(values["process_def_id"]))["version"]
    return values


@router.get("/runs")
def list_runs(ctx: Ctx = Context, value_case_id: UUID | None = None, run_status: str | None = None, company_id: UUID | None = None,
              known_at: Known = None, valid_at: Valid = None, limit: int = 100, offset: int = 0):
    out = repo.listing(ctx, "process_run", {"value_case_id": value_case_id, "run_status": run_status, "company_id": company_id},
                       known_at, valid_at, min(max(limit, 1), 500), max(offset, 0))
    names = {(d["id"], d["version"]): d for d in ctx.all("SELECT id, version, name, box_type FROM process_def WHERE id = ANY(:i)",
                                                         i=[r["process_def_id"] for r in out["items"]])}
    for r in out["items"]:
        d = names.get((r["process_def_id"], r["process_def_version"]), {})
        r |= {"station": d.get("name"), "box_type": d.get("box_type")}
    return out


creates(router, "/runs", "process_run", RunIn, prepare=_pin)
versions(router, "/runs", "process_run", RunChange)


@router.get("/runs/{id}")
def read_run(id: UUID, ctx: Ctx = Context, known_at: Known = None):
    run = repo.get(ctx, "process_run", id, known_at)
    parts = ctx.all(f"SELECT * FROM {repo.source('participation', known_at)} p WHERE run_id = :id ORDER BY role, tx_at",
                    id=id, **repo.times(known_at, None))
    return run | {"process_def": ctx.one("SELECT * FROM process_def WHERE id = :i AND version = :v", i=run["process_def_id"],
                                         v=run["process_def_version"]),
                  "participations": with_names(ctx, parts, "entity_id")}


@router.get("/runs/{id}/history")
def run_history(id: UUID, ctx: Ctx = Context):
    return repo.history(ctx, "process_run", id)


# Whatever nobody stated is "unknown", never zero. Resources and tools carry no input value of their own.
def _default_states(values: dict) -> dict:
    fixed = values["role"] in ("resource", "tool", "knowledge")
    wears = values["role"] in ("resource", "tool")
    for amount, state, default in (("value_amount", "value_state", "not_applicable" if fixed else "unknown"),
                                   ("depreciation_amount", "depreciation_state", "unknown" if wears else "not_applicable")):
        values.setdefault(state, "known" if values.get(amount) is not None else default)
    return values


@router.post("/runs/{id}/participations", status_code=201)
def add_participation(id: UUID, body: ParticipationIn, ctx: Ctx = Context):
    run = repo.get(ctx, "process_run", id)
    require_permission(ctx, "register", run["company_id"])
    return repo.insert_first(ctx, "participation", _default_states(body.values()) | {"run_id": id, "company_id": run["company_id"]})


@router.post("/participations/{id}/versions", status_code=201)
def change_participation(id: UUID, body: ParticipationChange, ctx: Ctx = Context):
    old = repo.get(ctx, "participation", id)
    require_permission(ctx, "register", old["company_id"])
    changes = body.model_dump(exclude_unset=True, exclude={"expected_version"}, mode="json")
    for amount, state in (("value_amount", "value_state"), ("depreciation_amount", "depreciation_state")):
        if changes.get(amount) is not None:
            changes.setdefault(state, "known")
        elif changes.get(state) in ("unknown", "not_applicable"):
            changes[amount] = None
    if old["accepted"] is not None and {"quantity", "value_amount", "value_state"} & changes.keys():
        changes["accepted"] = None  # what was accepted is no longer what is recorded
    return repo.insert_version(ctx, "participation", id, body.expected_version, changes)


@router.post("/participations/{id}/acceptance", status_code=201)
def accept_output(id: UUID, body: AcceptanceIn, ctx: Ctx = Context):
    old = repo.get(ctx, "participation", id)
    require_permission(ctx, "approve", old["company_id"])
    if old["role"] != "output":
        raise rule("پذیرش فقط برای ستانده است")
    return repo.insert_version(ctx, "participation", id, body.expected_version, {"accepted": body.accepted})


reads(router, "/participations", "participation", run_id=UUID, entity_id=UUID, role=str, document_kind=str, company_id=UUID)
reads(router, "/lineage", "lineage", source_entity_id=UUID, output_entity_id=UUID, run_id=UUID)
creates(router, "/lineage", "lineage", LineageIn)
