"""Evolution graph (3-4) and BSC. Both only read the 24 reference tables."""
from decimal import Decimal
from uuid import UUID

from .. import repo
from ..db import Ctx
from . import value
from .profile import conflicts, with_names

MAX_NODES = 400


def evolution_graph(ctx: Ctx, entity_id: UUID, depth: int, known_at=None, valid_at=None) -> dict:
    """Layers: `tracking` (what happened to it), `emergence` (new identities by lineage),
    `ambiguity` (conflicting observations and claims nobody has accepted)."""
    t = repo.times(known_at, valid_at)

    def src(table):
        return repo.source(table, known_at, valid_at)

    repo.get(ctx, "entity", entity_id, known_at, valid_at)
    nodes: dict[str, dict] = {}
    edges: dict[str, dict] = {}

    def node(id, kind, label, layer, **extra):
        nodes.setdefault(str(id), {"id": str(id), "kind": kind, "label": label, "layer": layer, **extra})

    def edge(id, a, b, label, layer):
        edges.setdefault(str(id), {"id": str(id), "source": str(a), "target": str(b), "label": label, "layer": layer})

    # Lineage in both directions, breadth first; a rejoined branch is reached twice but drawn once.
    seen, frontier, truncated = {entity_id}, [entity_id], False
    for _ in range(depth):
        links = ctx.all(f"SELECT * FROM {src('lineage')} l WHERE source_entity_id = ANY(:f) OR output_entity_id = ANY(:f)", f=frontier, **t)
        for l in links:
            edge(l["id"], l["source_entity_id"], l["output_entity_id"], l["lineage_type"], "emergence")
        frontier = [e for e in {x for l in links for x in (l["source_entity_id"], l["output_entity_id"])} - seen]
        if len(seen) + len(frontier) > MAX_NODES:
            frontier, truncated = frontier[: MAX_NODES - len(seen)], True
        seen |= set(frontier)
        if not frontier:
            break
    ids = list(seen)
    for e in ctx.all("SELECT id, display_name FROM v_entity WHERE id = ANY(:i)", i=ids):
        node(e["id"], "entity", e["display_name"], "tracking" if e["id"] == entity_id else "emergence", focus=e["id"] == entity_id)

    for b in ctx.all(f"SELECT * FROM {src('branch')} b WHERE entity_id = ANY(:i)", i=ids, **t):
        node(b["id"], "branch", b["label"], "tracking")
        edge(f"b-{b['id']}", b["parent_branch_id"] or b["entity_id"], b["id"], "branch", "tracking")
    for p in ctx.all(f"""SELECT p.id, p.entity_id, p.role, r.id AS run_id, r.run_status, r.started_at, d.name FROM {src('participation')} p
            JOIN {src('process_run')} r ON r.id = p.run_id JOIN process_def d ON d.id = r.process_def_id AND d.version = r.process_def_version
            WHERE p.entity_id = ANY(:i) ORDER BY r.started_at DESC NULLS LAST LIMIT 300""", i=ids, **t):
        node(p["run_id"], "run", p["name"], "tracking", status=p["run_status"], at=p["started_at"])
        a, b = (p["run_id"], p["entity_id"]) if p["role"] == "output" else (p["entity_id"], p["run_id"])
        edge(p["id"], a, b, p["role"], "tracking")
    for o in ctx.all(f"""SELECT o.id, o.subject_entity_id, o.value, e.id AS event_id, e.title, e.pestel_factor FROM {src('observation')} o
            JOIN v_event e ON e.id = o.event_id WHERE o.subject_entity_id = ANY(:i) LIMIT 200""", i=ids, **t):
        node(o["event_id"], "event", o["title"], "tracking", factor=o["pestel_factor"])
        edge(o["id"], o["event_id"], o["subject_entity_id"], "environment", "tracking")
    for e in ctx.all(f"""SELECT * FROM {src('effect')} e WHERE beneficiary_entity_id = ANY(:i) AND acceptance_status <> 'rejected' LIMIT 200""", i=ids, **t):
        layer = "ambiguity" if e["acceptance_status"] == "claimed" else "tracking"
        node(e["id"], "effect", e["title"], layer, status=e["acceptance_status"])
        edge(f"e-{e['id']}", e["id"], e["beneficiary_entity_id"], "effect", layer)
    for c in conflicts(ctx, None, known_at):
        if c["subject_entity_id"] in seen and not c["settled_by"]:
            key = f"{c['a_id']}-{c['b_id']}"
            node(key, "conflict", f"{c['what']}: {c['a_value']} / {c['b_value']}", "ambiguity")
            edge(f"c-{key}", key, c["subject_entity_id"], "conflict", "ambiguity")
    kept = [e for e in edges.values() if e["source"] in nodes and e["target"] in nodes]
    return {"nodes": list(nodes.values()), "edges": kept, "truncated": truncated}


def vrio_class(valuable: bool, rare: bool, inimitable: bool, organized: bool) -> str:
    if not valuable:
        return "disadvantage"
    if not rare:
        return "parity"
    return "sustained" if inimitable and organized else "temporary"


def bsc(ctx: Ctx, case: dict) -> dict:
    cases = value.case_family(ctx, case["id"])
    result = value.nva(ctx, case["id"])
    counts = ctx.one("""SELECT count(*) FILTER (WHERE c.intervention_type = 'project') AS project, count(*) AS total
        FROM v_change_request c JOIN v_process_run r ON r.id = c.target_id AND c.target_table = 'process_run'
        WHERE c.kind = 'intervention' AND r.value_case_id = ANY(:c)""", c=cases)
    auto = {"nva": result["nva"], "runs_done": result["runs"],
            "project_intervention_share": round(counts["project"] / counts["total"], 4) if counts["total"] else None}
    out = {}
    for view in ("financial", "customer", "process", "learning"):
        rows = []
        for g in case["bsc"].get(view, []):
            actual = g.get("actual") if g["metric"] == "manual" else auto[g["metric"]]
            target = Decimal(str(g["target"]))
            gap = None if actual is None else Decimal(str(actual)) - target
            status = "unknown" if gap is None else "met" if (gap >= 0 if g.get("direction", "up") == "up" else gap <= 0) else "missed"
            rows.append(g | {"actual": actual, "target": target, "deviation": gap, "status": status})
        out[view] = rows
    return {"case_id": case["id"], "title": case["title"], "lifecycle_stage": case["lifecycle_stage"], "company_id": case["company_id"],
            "nva": result, "views": out}


def swot(ctx: Ctx, case_id: UUID) -> dict:
    rows = with_names(ctx, ctx.all("SELECT * FROM v_effect WHERE value_case_id = :c AND swot_quadrant IS NOT NULL ORDER BY tx_at", c=case_id),
                      "beneficiary_entity_id")
    return {q: [r for r in rows if r["swot_quadrant"] == q] for q in "SWOT"}
