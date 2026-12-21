"""Three-level identity card (identity, potential, performance) and conflicting observations."""
from collections import defaultdict
from uuid import UUID

from .. import repo
from ..db import Ctx


def with_names(ctx: Ctx, rows: list[dict], *columns: str) -> list[dict]:
    ids = {r[c] for r in rows for c in columns if r.get(c)}
    names = {r["id"]: r["display_name"] for r in ctx.all("SELECT id, display_name FROM v_entity WHERE id = ANY(:i)", i=list(ids))}
    for r in rows:
        for c in columns:
            r[c.removesuffix("_id") + "_name"] = names.get(r.get(c))
    return rows


def conflicts(ctx: Ctx, entity_id: UUID | None = None, known_at=None) -> list[dict]:
    """Observations of the same thing, true at the same time, with different values. An observation without an end
    date speaks for its own day in Tehran. Both sides are always kept (AX-08)."""
    src = repo.source("observation", known_at)
    span = ("tstzrange({0}.valid_from, coalesce({0}.valid_to, "
            "((tehran_day({0}.valid_from) + 1)::timestamp AT TIME ZONE 'Asia/Tehran')))")
    rows = ctx.all(f"""
        SELECT a.id AS a_id, b.id AS b_id, a.subject_entity_id, coalesce(c.name_fa, a.attribute_key) AS what,
               a.value AS a_value, b.value AS b_value, a.unit AS a_unit, b.unit AS b_unit, a.source AS a_source,
               b.source AS b_source, a.reliability AS a_reliability, b.reliability AS b_reliability,
               a.valid_from AS a_at, b.valid_from AS b_at,
               (SELECT s.id FROM {repo.source('capability_state', known_at)} s
                 WHERE s.observation_ids @> ARRAY[a.id, b.id] LIMIT 1) AS settled_by
        FROM {src} a JOIN {src} b ON a.row_id < b.row_id AND a.subject_entity_id = b.subject_entity_id
             AND a.capability_id IS NOT DISTINCT FROM b.capability_id AND a.attribute_key IS NOT DISTINCT FROM b.attribute_key
             AND a.event_id IS NOT DISTINCT FROM b.event_id
        LEFT JOIN v_capability c ON c.id = a.capability_id
        WHERE (CAST(:e AS uuid) IS NULL OR a.subject_entity_id = :e) AND a.value_state = 'known' AND b.value_state = 'known'
          AND (a.value, a.unit) IS DISTINCT FROM (b.value, b.unit)
          AND {span.format('a')} && {span.format('b')}
        ORDER BY a.valid_from DESC LIMIT 200""", e=entity_id, **repo.times(known_at, None))
    return with_names(ctx, rows, "subject_entity_id")


def comparison(states: list[dict]) -> list[dict]:
    """Potential against performance per capability (AX-25). Different units are never divided."""
    latest: dict = defaultdict(dict)
    for s in sorted(states, key=lambda s: (s["valid_from"], s["tx_at"])):
        if s["state_kind"] != "vrio":
            latest[s["capability_id"]][s["state_kind"]] = s
    out = []
    for cap, k in latest.items():
        p, a = k.get("potential"), k.get("performance")
        comparable = bool(p and a and p["unit"] == a["unit"] and p["value_num"])
        out.append({"capability_id": cap, "capability": (p or a)["capability_name"],
                    "potential": p and p["value_num"], "potential_unit": p and p["unit"],
                    "performance": a and a["value_num"], "performance_unit": a and a["unit"],
                    "ratio": round(a["value_num"] / p["value_num"], 4) if comparable else None})
    return out


def states_of(ctx: Ctx, ids: list[UUID], known_at=None, valid_at=None) -> list[dict]:
    return ctx.all(f"""SELECT s.*, c.name_fa AS capability_name FROM {repo.source('capability_state', known_at, valid_at)} s
        LEFT JOIN v_capability c ON c.id = s.capability_id WHERE s.subject_entity_id = ANY(:ids) ORDER BY s.valid_from DESC""",
                   ids=ids, **repo.times(known_at, valid_at))


def build(ctx: Ctx, id: UUID, known_at=None, valid_at=None) -> dict:
    t = repo.times(known_at, valid_at)

    def rows(table: str, where: str, order="valid_from DESC") -> list[dict]:
        return ctx.all(f"SELECT * FROM {repo.source(table, known_at, valid_at)} s WHERE {where} ORDER BY {order} LIMIT 500", id=id, **t)

    entity = repo.get(ctx, "entity", id, known_at, valid_at)
    classes = ctx.all(f"""SELECT l.id, l.version, l.valid_from, l.valid_to, c.id AS concept_id, c.code, c.name_fa, p.name_fa AS parent_name
        FROM {repo.source('classification_link', known_at, valid_at)} l JOIN v_taxonomy_concept c ON c.id = l.concept_id
        LEFT JOIN v_taxonomy_edge e ON e.child_concept_id = c.id LEFT JOIN v_taxonomy_concept p ON p.id = e.parent_concept_id
        WHERE l.entity_id = :id ORDER BY c.code""", id=id, **t)
    relations = with_names(ctx, rows("relation", "subject_entity_id = :id OR object_entity_id = :id"),
                           "subject_entity_id", "object_entity_id")
    states = states_of(ctx, [id], known_at, valid_at)
    runs = ctx.all(f"""SELECT p.*, d.name AS station, r.run_status, r.started_at, r.ended_at
        FROM {repo.source('participation', known_at, valid_at)} p JOIN v_process_run r ON r.id = p.run_id
        JOIN process_def d ON d.id = r.process_def_id AND d.version = r.process_def_version
        WHERE p.entity_id = :id ORDER BY r.started_at DESC NULLS LAST LIMIT 200""", id=id, **t)
    lineage = with_names(ctx, rows("lineage", "source_entity_id = :id OR output_entity_id = :id"),
                         "source_entity_id", "output_entity_id")
    observations = ctx.all(f"""SELECT o.*, c.name_fa AS capability_name, e.title AS event_title
        FROM {repo.source('observation', known_at, valid_at)} o LEFT JOIN v_capability c ON c.id = o.capability_id
        LEFT JOIN v_event e ON e.id = o.event_id WHERE o.subject_entity_id = :id ORDER BY o.valid_from DESC LIMIT 200""", id=id, **t)
    process = ctx.one("SELECT * FROM v_process_def WHERE process_entity_id = :id", id=id)
    used = []
    if process:  # AX-25: the same comparison, seen from the process that uses the capitals
        capitals = [r["entity_id"] for r in ctx.all("""SELECT DISTINCT p.entity_id FROM v_participation p JOIN v_process_run r
            ON r.id = p.run_id WHERE r.process_def_id = :d AND p.role <> 'output'""", d=process["id"])]
        by = defaultdict(list)
        for s in states_of(ctx, capitals, known_at, valid_at):
            by[s["subject_entity_id"]].append(s)
        used = with_names(ctx, [c | {"entity_id": e} for e, ss in by.items() for c in comparison(ss)], "entity_id")
    return {
        "entity": entity, "classes": classes, "attributes": rows("attribute_claim", "entity_id = :id", "attribute_key, valid_from DESC"),
        "relations": [r for r in relations if r["relation_type"] != "bom_component"],
        "states": states, "comparison": comparison(states), "observations": observations,
        "conflicts": conflicts(ctx, id, known_at), "runs": runs, "lineage": lineage, "branches": rows("branch", "entity_id = :id"),
        "evidence": rows("evidence", "entity_id = :id"), "process": process, "used_capitals": used,
        "product": {
            "bom": [r for r in relations if r["relation_type"] == "bom_component" and r["object_entity_id"] == id],
            "routes": [r for r in relations if r["relation_type"] == "produced_by" and r["subject_entity_id"] == id],
            "station_costs": station_costs(ctx, id),
        },
    }


def station_costs(ctx: Ctx, id: UUID) -> list[dict]:
    """Cost of what each finished station run consumed to make this item. Unknown stays unknown."""
    return ctx.all("""
        SELECT d.name AS station, r.id AS run_id, r.ended_at, o.quantity, o.unit,
               CASE WHEN bool_or(p.value_state = 'unknown' OR p.depreciation_state = 'unknown') THEN NULL
                    ELSE sum(coalesce(p.value_amount, 0) + coalesce(p.depreciation_amount, 0)) END AS cost,
               count(*) FILTER (WHERE p.value_state = 'unknown' OR p.depreciation_state = 'unknown') AS unknown_items,
               (SELECT count(*) FROM v_participation x WHERE x.run_id = r.id AND x.role = 'output') AS outputs
        FROM v_participation o JOIN v_process_run r ON r.id = o.run_id AND r.run_status = 'done'
        JOIN process_def d ON d.id = r.process_def_id AND d.version = r.process_def_version
        JOIN v_participation p ON p.run_id = r.id AND p.role <> 'output'
        WHERE o.entity_id = :id AND o.role = 'output' GROUP BY 1, 2, 3, 4, 5 ORDER BY r.ended_at DESC LIMIT 100""", id=id)
