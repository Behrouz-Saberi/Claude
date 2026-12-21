"""From intake to reward in eight steps; arrangements; value."""
from uuid import UUID

from fastapi import APIRouter

from .. import repo
from ..authority import require_authority, require_permission
from ..db import Context, Ctx
from ..errors import forbidden, rule
from ..resource import Known, creates, reads, versions
from ..schemas import (AllocationIn, EffectDecision, EffectIn, IntakeIn, RewardIn, StepIn, TriageIn, ValueCaseChange, ValueCaseIn)
from ..services import value
from ..services.profile import with_names

router = APIRouter(tags=["workflow"])
STEPS = {1: "دریافت آورده", 2: "گزینش آغازین", 3: "غناسنجی و طرح انگاره", 4: "فراخوان و راهبری", 5: "فرآوری یا پیوند",
         6: "پذیرش و غناسنجی پسین", 7: "سنجش اثر و ارزش", 8: "پاداش و یادگیری"}

reads(router, "/intakes", "intake", company_id=UUID, intake_kind=str)
creates(router, "/intakes", "intake", IntakeIn)
reads(router, "/triage", "triage_decision", intake_id=UUID)


@router.post("/intakes/{id}/triage", status_code=201)
def triage(id: UUID, body: TriageIn, ctx: Ctx = Context):
    intake = repo.get(ctx, "intake", id)
    require_permission(ctx, "approve", intake["company_id"])
    ctx.scalar("SELECT pg_advisory_xact_lock(id_lock(:i))", i=id)
    last = ctx.one("SELECT decision FROM v_triage_decision WHERE intake_id = :i ORDER BY tx_at DESC LIMIT 1", i=id)
    if last and last["decision"] != "defer":
        raise rule("دربارهٔ این آورده پیش‌تر تصمیم گرفته شده است")
    if body.merged_into_intake_id == id:
        raise rule("آورده را نمی‌توان با خودش ادغام کرد")
    return repo.insert_first(ctx, "triage_decision", body.values() | {
        "intake_id": id, "company_id": intake["company_id"],
        "authority_relation_id": require_authority(ctx, "triage", intake["company_id"])})


# ------------------------------------------------------------- value cases
@router.post("/value-cases", status_code=201)
def create_case(body: ValueCaseIn, ctx: Ctx = Context):
    require_permission(ctx, "register", body.company_id)
    values = body.values()
    if body.case_kind == "arrangement":
        values |= {"lifecycle_stage": 1, "authority_relation_id": require_authority(ctx, "lead", body.company_id)}
    else:
        if not body.intake_id:
            raise rule("پروندهٔ ارزش از یک آوردهٔ پذیرفته‌شده آغاز می‌شود")
        ctx.scalar("SELECT pg_advisory_xact_lock(id_lock(:i))", i=body.intake_id)
        d = ctx.one("SELECT decision FROM v_triage_decision WHERE intake_id = :i ORDER BY tx_at DESC LIMIT 1", i=body.intake_id)
        if not d or d["decision"] != "accept":
            raise rule("این آورده هنوز در گزینش پذیرفته نشده است")
        if repo.get(ctx, "intake", body.intake_id)["company_id"] != body.company_id:
            raise rule("پرونده باید در شرکت همان آورده باشد")
        if ctx.scalar("SELECT 1 FROM v_value_case WHERE intake_id = :i", i=body.intake_id):
            raise rule("برای این آورده پرونده باز شده است")
        values["workflow_step"] = 3
    return repo.insert_first(ctx, "value_case", values)


reads(router, "/value-cases", "value_case", case_kind=str, company_id=UUID, parent_case_id=UUID, intake_id=UUID)
versions(router, "/value-cases", "value_case", ValueCaseChange)


@router.post("/value-cases/{id}/advance", status_code=201)
def advance(id: UUID, body: StepIn, ctx: Ctx = Context):
    """One step forward, never a jump. Each step needs what the previous one was for."""
    case = repo.get(ctx, "value_case", id)
    authority = require_authority(ctx, "lead", case["company_id"])
    if case["case_kind"] == "arrangement":
        if case["lifecycle_stage"] == 5:
            raise rule("آرایش در آخرین مرحله است")
        change = {"lifecycle_stage": case["lifecycle_stage"] + 1}
    else:
        step = case["workflow_step"]
        if step == 8:
            raise rule("پرونده در آخرین گام است")
        family = value.case_family(ctx, id)

        def exists(sql: str) -> bool:
            return bool(ctx.scalar(f"SELECT EXISTS (SELECT 1 FROM {sql})", c=family))

        if step == 4 and not exists("v_allocation WHERE value_case_id = ANY(:c)"):
            raise rule("پیش از فرآوری باید دست‌کم یک سرمایه تخصیص یابد")
        if step == 5 and not exists("v_process_run WHERE value_case_id = ANY(:c) AND run_status = 'done'"):
            raise rule("هنوز هیچ اجرایی به پایان نرسیده است")
        if step == 6 and value.nva(ctx, id)["pending_acceptance"]:
            raise rule("ستانده‌هایی هنوز در انتظار پذیرش‌اند")
        if step == 7 and not exists("v_effect WHERE value_case_id = ANY(:c) AND acceptance_status = 'accepted'"):
            raise rule("پیش از پاداش باید دست‌کم یک اثر پذیرفته شود")
        change = {"workflow_step": step + 1}
    return repo.insert_version(ctx, "value_case", id, body.expected_version, change | {"authority_relation_id": authority})


@router.get("/workflow/board")
def board(ctx: Ctx = Context, company_id: UUID | None = None):
    scope = "(CAST(:co AS uuid) IS NULL OR company_id = :co)"
    intakes = ctx.all(f"""SELECT i.*, d.decision, d.reason AS decision_reason FROM (SELECT * FROM v_intake WHERE {scope}) i
        LEFT JOIN LATERAL (SELECT decision, reason FROM v_triage_decision t WHERE t.intake_id = i.id ORDER BY tx_at DESC LIMIT 1) d ON true
        WHERE NOT EXISTS (SELECT 1 FROM v_value_case c WHERE c.intake_id = i.id) ORDER BY i.received_at DESC LIMIT 300""", co=company_id)
    cases = ctx.all(f"SELECT * FROM v_value_case WHERE case_kind = 'initiative' AND {scope} ORDER BY tx_at DESC LIMIT 300", co=company_id)
    cards: dict[int, list] = {n: [] for n in STEPS}
    closed = []
    for i in intakes:
        if i["decision"] in ("reject", "merge"):
            closed.append(i)
        else:
            cards[2 if i["decision"] == "accept" else 1].append(i | {"card": "intake"})
    for c in cases:
        cards[c["workflow_step"]].append(c | {"card": "case"})
    return {"columns": [{"step": n, "title": t, "cards": cards[n]} for n, t in STEPS.items()], "closed": closed}


# ------------------------------------------------------------- allocations
@router.post("/allocations", status_code=201)
def allocate(body: AllocationIn, ctx: Ctx = Context):
    case = repo.get(ctx, "value_case", body.value_case_id)
    company = case["company_id"]
    require_permission(ctx, "register", company)
    authority = require_authority(ctx, "allocate", company)
    if body.is_external:
        authority = require_authority(ctx, "outsource", company)
        if not ctx.scalar("""SELECT EXISTS (SELECT 1 FROM relation_as_of() WHERE relation_type IN ('supplier', 'partner')
                             AND relation_state = 'active' AND subject_entity_id = :e)""", e=body.entity_id):
            raise rule("برون‌سپاری فقط به تأمین‌کننده یا شریکی ممکن است که رابطهٔ جاری دارد")
    ctx.scalar("SELECT pg_advisory_xact_lock(id_lock(:e))", e=body.entity_id)  # two planners cannot both see free capacity
    row = repo.insert_first(ctx, "allocation", body.values() | {"company_id": company, "authority_relation_id": authority})
    return row | {"capacity": value.capacity(ctx, row)}


@router.get("/allocations")
def list_allocations(ctx: Ctx = Context, value_case_id: UUID | None = None, entity_id: UUID | None = None):
    out = repo.listing(ctx, "allocation", {"value_case_id": value_case_id, "entity_id": entity_id}, limit=500)
    for r in out["items"]:
        r["capacity"] = value.capacity(ctx, r)
    return out | {"items": with_names(ctx, out["items"], "entity_id", "process_entity_id")}


# ---------------------------------------------------------------- effects
@router.post("/effects", status_code=201)
def claim_effect(body: EffectIn, ctx: Ctx = Context):
    require_permission(ctx, "analyse", body.company_id)
    parent = repo.get(ctx, "value_case", body.value_case_id) if body.value_case_id else (
        repo.get(ctx, "process_run", body.run_id) if body.run_id else None)
    if not parent:
        raise rule("اثر باید به یک پرونده یا اجرا وصل باشد")
    if parent["company_id"] != body.company_id:
        raise rule("اثر باید در شرکت همان پرونده یا اجرا ثبت شود")
    if sum(s.share for s in body.attribution) > 1:
        raise rule("جمع سهم‌ها از ۱ بیشتر است")
    negative = body.effect_kind in ("shortfall_cost", "threat", "weakness")
    return repo.insert_first(ctx, "effect", body.values() | {"polarity": -1 if negative else 1})


@router.post("/effects/{id}/decision", status_code=201)
def decide_effect(id: UUID, body: EffectDecision, ctx: Ctx = Context):
    old = repo.get(ctx, "effect", id)
    require_permission(ctx, "approve", old["company_id"])
    if old["acceptance_status"] != "claimed":
        raise rule("دربارهٔ این اثر پیش‌تر تصمیم گرفته شده است")
    changes = body.values("expected_version", "accept", "reason")
    if changes.get("boundary_key"):
        changes["boundary_key"] = changes["boundary_key"].strip()
    row = repo.insert_version(ctx, "effect", id, body.expected_version, changes | {
        "acceptance_status": "accepted" if body.accept else "rejected", "decision_reason": body.reason,
        "authority_relation_id": require_authority(ctx, "accept_effect", old["company_id"])})
    twins = ctx.scalar("SELECT count(*) FROM v_effect WHERE boundary_key = :b AND acceptance_status = 'accepted' AND id <> :i",
                       b=row["boundary_key"], i=id) if body.accept else 0
    return row | {"double_count_prevented": twins > 0}


reads(router, "/effects", "effect", value_case_id=UUID, run_id=UUID, acceptance_status=str, effect_kind=str, company_id=UUID)


@router.post("/rewards", status_code=201)
def reward(body: RewardIn, ctx: Ctx = Context):
    case = repo.get(ctx, "value_case", body.value_case_id)
    require_permission(ctx, "approve", case["company_id"])
    if body.recipient_entity_id == ctx.user["entity_id"]:
        raise forbidden("کسی نمی‌تواند برای خودش پاداش ثبت کند")
    human = ctx.scalar("""SELECT EXISTS (SELECT 1 FROM v_classification_link l JOIN v_taxonomy_concept c ON c.id = l.concept_id
        WHERE l.entity_id = :e AND c.code LIKE 'C02%' AND (l.valid_to IS NULL OR l.valid_to > clock_timestamp()))""", e=body.recipient_entity_id)
    if not human:
        raise rule("گیرندهٔ پاداش باید شخص یا تیم انسانی باشد (طبقهٔ ۲)")
    return repo.insert_first(ctx, "reward_record", body.values() | {
        "company_id": case["company_id"], "authority_relation_id": require_authority(ctx, "reward", case["company_id"])})


@router.get("/rewards")
def list_rewards(ctx: Ctx = Context, value_case_id: UUID | None = None, recipient_entity_id: UUID | None = None):
    out = repo.listing(ctx, "reward_record", {"value_case_id": value_case_id, "recipient_entity_id": recipient_entity_id}, limit=500)
    return out | {"items": with_names(ctx, out["items"], "recipient_entity_id")}


# ---------------------------------------------------------------- reports
@router.get("/reports/nva")
def nva_report(value_case: UUID, ctx: Ctx = Context, known_at: Known = None):
    return value.nva(ctx, value_case, known_at)


@router.get("/reports/nva-all")
def nva_all(ctx: Ctx = Context):
    return [value.nva(ctx, c["id"]) | {"title": c["title"], "case_kind": c["case_kind"], "company_id": c["company_id"],
                                       "expected_nva": c["expected_nva"], "workflow_step": c["workflow_step"]}
            for c in ctx.all("SELECT * FROM v_value_case ORDER BY tx_at DESC LIMIT 200")]


@router.get("/reports/group-effects")
def group_effects(ctx: Ctx = Context, known_at: Known = None):
    return value.group_effects(ctx, known_at)


@router.get("/reports/arrangement-plan-vs-actual")
def plan_vs_actual(value_case: UUID, ctx: Ctx = Context):
    repo.get(ctx, "value_case", value_case)
    return value.plan_vs_actual(ctx, value_case)


@router.get("/reports/potential-vs-performance")
def potential_vs_performance(ctx: Ctx = Context, known_at: Known = None):
    from collections import defaultdict

    from ..services.profile import comparison, states_of
    ids = [r["e"] for r in ctx.all("SELECT DISTINCT subject_entity_id e FROM v_capability_state LIMIT 500")]
    by = defaultdict(list)
    for s in states_of(ctx, ids, known_at):
        by[s["subject_entity_id"]].append(s)
    return with_names(ctx, [c | {"entity_id": e} for e, ss in by.items() for c in comparison(ss)], "entity_id")
