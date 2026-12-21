"""NVA = (ΣVout + Gprocess) − (ΣVin + Dprocess), RFP 7-2. A number is given only when every part of it is known."""
from collections import defaultdict
from uuid import UUID

from .. import repo
from ..db import Ctx

REALISED = ("value_created", "process_gain", "shortfall_cost")


def case_family(ctx: Ctx, case_id: UUID, known_at=None) -> list[UUID]:
    return [r["id"] for r in ctx.all(f"""WITH RECURSIVE c(id) AS (SELECT CAST(:id AS uuid) UNION
        SELECT v.id FROM {repo.source('value_case', known_at)} v JOIN c ON v.parent_case_id = c.id) SELECT id FROM c""",
        id=case_id, **repo.times(known_at, None))]


def _once(effects: list[dict]) -> tuple[list[dict], list[dict]]:
    """Each boundary counts once (AX-16): the first one accepted stands, the rest are reported as duplicates."""
    groups = defaultdict(list)
    for e in sorted(effects, key=lambda e: e["tx_at"]):
        groups[e["boundary_key"]].append(e)
    counted = [g[0] | {"duplicates": len(g) - 1, "amount_conflict": len({x["amount"] for x in g}) > 1} for g in groups.values()]
    return counted, [e for g in groups.values() for e in g[1:]]


def nva(ctx: Ctx, case_id: UUID, known_at=None) -> dict:
    repo.get(ctx, "value_case", case_id, known_at)
    t = repo.times(known_at, None)
    cases = case_family(ctx, case_id, known_at)
    runs = ctx.all(f"""SELECT r.id, d.box_type, d.name FROM {repo.source('process_run', known_at)} r
        JOIN process_def d ON d.id = r.process_def_id AND d.version = r.process_def_version
        WHERE r.value_case_id = ANY(:c) AND r.run_status = 'done'""", c=cases, **t)
    ids = [r["id"] for r in runs]
    parts = ctx.all(f"""SELECT p.*, e.display_name FROM {repo.source('participation', known_at)} p
        LEFT JOIN v_entity e ON e.id = p.entity_id WHERE p.run_id = ANY(:r)""", r=ids, **t)
    gains, _ = _once(ctx.all(f"""SELECT * FROM {repo.source('effect', known_at)} e WHERE effect_kind = 'process_gain'
        AND acceptance_status = 'accepted' AND origin = 'internal' AND (value_case_id = ANY(:c) OR run_id = ANY(:r))""",
        c=cases, r=ids, **t))

    unknown, pending = [], []

    def total(rows, amount, state, label):
        unknown.extend({"what": label, "id": r["id"], "run_id": r["run_id"], "name": r["display_name"]} for r in rows if r[state] == "unknown")
        return sum(int(r[amount]) for r in rows if r[state] == "known")

    pending = [{"id": p["id"], "run_id": p["run_id"], "name": p["display_name"]}
               for p in parts if p["role"] == "output" and p["accepted"] is None]
    outputs = [p for p in parts if p["role"] == "output" and p["accepted"]]
    v_out = total(outputs, "value_amount", "value_state", "ارزش ستانده")
    v_in = total([p for p in parts if p["role"] != "output"], "value_amount", "value_state", "ارزش ورودی")
    wear = total(parts, "depreciation_amount", "depreciation_state", "استهلاک")
    unknown.extend({"what": "خودافزایی فرآیند", "id": g["id"], "run_id": g["run_id"], "name": g["title"]} for g in gains if g["amount"] is None)
    gain = sum(int(g["amount"]) for g in gains if g["amount"] is not None)

    complete = bool(runs) and not unknown and not pending
    with_output = {p["run_id"] for p in outputs}
    result = (v_out + gain) - (v_in + wear) if complete else None
    return {"case_id": case_id, "complete": complete, "nva": result, "positive": result is not None and result > 0,
            "v_in": v_in, "v_out": v_out, "gain": gain, "depreciation": wear, "unknown": unknown, "pending_acceptance": pending,
            "runs": len(runs),
            # AX-23: a chain of link boxes alone does not create final value.
            "value_creating": any(r["box_type"] == "processing" and r["id"] in with_output for r in runs)}


def group_effects(ctx: Ctx, known_at=None) -> dict:
    rows = ctx.all(f"""SELECT e.*, b.display_name AS beneficiary, c.name AS company FROM {repo.source('effect', known_at)} e
        LEFT JOIN v_entity b ON b.id = e.beneficiary_entity_id LEFT JOIN v_company c ON c.id = e.company_id
        WHERE e.acceptance_status = 'accepted' AND e.effect_kind = ANY(:k)""", k=list(REALISED), **repo.times(known_at, None))
    counted, duplicates = _once([r for r in rows if r["origin"] == "internal"])
    external, _ = _once([r for r in rows if r["origin"] == "external"])
    return {"total": sum(r["polarity"] * int(r["amount"]) for r in counted if r["amount"] is not None),
            "unknown_amounts": sum(r["amount"] is None for r in counted), "items": counted, "duplicates": duplicates,
            "external": external}  # AX-09: shown, never added to what the holding created


def plan_vs_actual(ctx: Ctx, case_id: UUID) -> dict:
    cases = case_family(ctx, case_id)
    plans = ctx.all("""SELECT a.*, e.display_name AS entity_name, pe.display_name AS process_name FROM v_allocation a
        LEFT JOIN v_entity e ON e.id = a.entity_id LEFT JOIN v_entity pe ON pe.id = a.process_entity_id
        WHERE a.value_case_id = ANY(:c) ORDER BY a.valid_from""", c=cases)
    actuals = ctx.all("""SELECT p.id, p.entity_id, p.quantity, p.unit, p.role, r.id AS run_id, r.run_status, d.process_entity_id,
        d.name AS station, e.display_name AS entity_name FROM v_participation p JOIN v_process_run r ON r.id = p.run_id
        JOIN process_def d ON d.id = r.process_def_id AND d.version = r.process_def_version LEFT JOIN v_entity e ON e.id = p.entity_id
        WHERE r.value_case_id = ANY(:c) AND r.run_status IN ('running', 'done') AND p.role <> 'output'""", c=cases)
    above = defaultdict(set)  # process entity -> itself and everything it is part of
    for r in ctx.all("""WITH RECURSIVE up(a, b) AS (SELECT x, x FROM unnest(CAST(:s AS uuid[])) x UNION
        SELECT up.a, r.object_entity_id FROM up JOIN v_relation r ON r.subject_entity_id = up.b AND r.relation_type = 'part_of')
        SELECT a, b FROM up""", s=list({a["process_entity_id"] for a in actuals})):
        above[r["a"]].add(r["b"])

    used, rows = set(), []
    for p in plans:
        hits = [a for a in actuals if a["entity_id"] == p["entity_id"] and p["process_entity_id"] in above[a["process_entity_id"]]]
        used |= {h["id"] for h in hits}
        actual = None
        if not hits:
            status = "not_started"
        elif p["planned_quantity"] is None or any(h["quantity"] is None for h in hits):
            status = "unknown"
        elif any(h["unit"] != p["unit"] for h in hits):
            status = "unit_mismatch"
        else:
            actual = sum(h["quantity"] for h in hits)
            status = "matched" if actual == p["planned_quantity"] else "under" if actual < p["planned_quantity"] else "over"
        rows.append({"allocation_id": p["id"], "entity_id": p["entity_id"], "entity": p["entity_name"],
                     "process_entity_id": p["process_entity_id"], "process": p["process_name"], "planned": p["planned_quantity"],
                     "actual": actual, "unit": p["unit"], "is_external": p["is_external"], "status": status, "runs": len({h["run_id"] for h in hits})})
    return {"rows": rows, "unplanned": [a for a in actuals if a["id"] not in used]}


def capacity(ctx: Ctx, a: dict) -> dict:
    """Load on a capital against its accepted potential, across all companies. Never compares unlike units."""
    rows = ctx.all("SELECT * FROM allocation_load(:e, :c, :f, :t)", e=a["entity_id"], c=a["capability_id"], f=a["valid_from"], t=a["valid_to"])
    potential = next((r["potential"] for r in rows if r["potential"] is not None), None)
    unit = next((r["potential_unit"] for r in rows if r["potential"] is not None), None)
    peak = next((r["peak"] for r in rows if r["peak"] is not None and r["unit"] == unit), None)
    if potential is None:
        status, why = "unknown", "پتانسیل پذیرفته‌شده‌ای برای این سرمایه و قابلیت ثبت نشده است"
    elif peak is not None and peak > potential:
        status, why = "conflict", "جمع تخصیص‌های همزمان از پتانسیل بیشتر است"
    elif any(r["unquantified"] for r in rows) or any(r["peak"] is not None and r["unit"] != unit for r in rows):
        status, why = "unknown", "برخی تخصیص‌ها مقدار یا واحد هم‌سنج ندارند"
    else:
        status, why = "ok", None
    return {"status": status, "reason": why, "peak": peak, "potential": potential, "unit": unit}
