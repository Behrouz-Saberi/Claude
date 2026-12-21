"""Processes, workflow, value, interventions, arrangements (AC-11 to 15, AC-25 to 46)."""
import pytest

from .test_ac_01_24 import approve, now


def alloc(w, case, entity, process, qty=10, unit="ساعت", who=None, expect=201, **k):
    return (who or w.boss).post("/allocations", {"value_case_id": case["id"], "entity_id": entity["id"], "process_entity_id": process["process_entity_id"],
                                "planned_quantity": qty, "unit": unit} | k, expect)


def potential(w, entity, value, unit="ساعت"):
    cap = w.reg.post("/capabilities", {"code": "CAP", "name_fa": "ظرفیت", "unit": unit})
    o = w.reg.post("/observations", {"subject_entity_id": entity["id"], "capability_id": cap["id"], "value": value, "unit": unit, "method": "کاتالوگ",
                   "source": "سازنده", "reliability": "B", "company_id": w.a, "valid_from": "2026-01-01T00:00:00Z"})
    w.boss.post("/capability-states", {"subject_entity_id": entity["id"], "capability_id": cap["id"], "state_kind": "potential", "value_num": value, "unit": unit,
                "acceptance_rule": "کاتالوگ", "observation_ids": [o["id"]], "company_id": w.a, "valid_from": "2026-01-01T00:00:00Z"})
    return cap


def effect(w, case, title="صرفه‌جویی", amount=1000, boundary="B1", kind="value_created", accept=True, **k):
    e = w.reg.post("/effects", {"value_case_id": case["id"], "title": title, "effect_kind": kind, "amount": amount, "company_id": w.a} | k)
    if not accept:
        return e
    ev = w.reg.http.post("/api/v1/evidence", data={"kind": "document", "title": "صورت‌جلسه", "company_id": w.a}).json()
    return w.boss.post(f"/effects/{e['id']}/decision", {"expected_version": 1, "accept": True, "reason": "مستند", "beneficiary_entity_id": w.boss.person,
                       "baseline_from": "2026-01-01T00:00:00Z", "baseline_to": "2026-02-01T00:00:00Z", "boundary_key": boundary, "evidence_id": ev["id"]})


def advance(w, case, expect=201):
    current = w.boss.get(f"/value-cases/{case['id']}")
    return w.boss.post(f"/value-cases/{case['id']}/advance", {"expected_version": current["version"]}, expect)


# --------------------------------------------------------------- processes
def test_ac_15_all_box_types_and_levels(world):
    s = world.process("سیستم فرآوری", "processing_system")
    p = world.process("سیستم تولید", "production_system", parents=[s["process_entity_id"]])
    o = world.process("OPC مخزن", "opc", parents=[p["process_entity_id"]])
    a = world.process("تزریق", parents=[o["process_entity_id"]])
    b = world.process("حمل", box="link", parents=[o["process_entity_id"]])
    tree = world.reg.get("/process-tree")
    assert len(tree["nodes"]) == 5 and len(tree["edges"]) == 4
    world.reg.post("/process-defs", {"name": "x", "level": "station", "box_type": "درهم", "fundamental_actions": [1], "company_id": world.a}, 422)
    world.reg.post("/process-defs", {"name": "x", "level": "station", "box_type": "link", "fundamental_actions": [11], "company_id": world.a}, 422)
    # AX-20: one station under two OPCs stays one node.
    o2 = world.process("OPC درب", "opc", parents=[p["process_entity_id"]])
    world.reg.post("/relations", {"relation_type": "part_of", "subject_entity_id": a["process_entity_id"], "object_entity_id": o2["process_entity_id"], "company_id": world.a})
    tree = world.reg.get("/process-tree")
    assert len(tree["nodes"]) == 6 and sum(e["child"] == a["process_entity_id"] for e in tree["edges"]) == 2
    assert b["box_type"] == "link"
    # A station cannot contain a system.
    world.reg.post("/relations", {"relation_type": "part_of", "subject_entity_id": s["process_entity_id"], "object_entity_id": a["process_entity_id"], "company_id": world.a}, 422)


def test_run_keeps_the_definition_it_was_made_with(world):
    st = world.process("تزریق")
    run = world.run(st)
    world.reg.post(f"/process-defs/{st['id']}/versions", {"expected_version": 1, "name": "تزریق نو"})
    assert world.reg.get(f"/runs/{run['id']}")["process_def"]["name"] == "تزریق"
    assert world.reg.get("/runs")["items"][0]["station"] == "تزریق"


def test_ac_11_receipts_are_searchable(world):
    run, m = world.run(world.process("تزریق")), world.entity("گرانول")
    world.part(run, m, "input", document_kind="receipt", document_no="R-1", quantity=3, unit="kg")
    world.part(run, m, "input", document_kind="issue", document_no="I-1", quantity=3, unit="kg")
    assert [p["document_no"] for p in world.reg.get("/participations", document_kind="receipt")["items"]] == ["R-1"]


def test_ac_13_bom_and_route_in_profile(world):
    product, part, st = world.entity("فلاش‌تانک"), world.entity("شناور"), world.process("مونتاژ")
    world.reg.post("/relations", {"relation_type": "bom_component", "subject_entity_id": part["id"], "object_entity_id": product["id"], "quantity": 1, "unit": "عدد", "company_id": world.a})
    world.reg.post("/relations", {"relation_type": "produced_by", "subject_entity_id": product["id"], "object_entity_id": st["process_entity_id"], "company_id": world.a})
    run = world.run(st)
    world.part(run, part, "input", value_amount=500)
    world.part(run, product, "output", value_amount=900)
    p = world.reg.get(f"/entities/{product['id']}/profile")["product"]
    assert p["bom"][0]["subject_entity_name"] == "شناور" and p["routes"] and p["station_costs"][0]["cost"] == 500
    world.part(run, world.entity("برق"), "energy")
    assert world.reg.get(f"/entities/{product['id']}/profile")["product"]["station_costs"][0]["cost"] is None


# ---------------------------------------------------------------- workflow
def test_ac_26_31_eight_steps_in_order(world):
    m, st = world.entity("پرس ۱"), world.process("پرس‌کاری")
    case = world.case()
    assert case["workflow_step"] == 3
    assert advance(world, case)["workflow_step"] == 4
    assert "تخصیص" in advance(world, case, 422)["message_fa"]
    alloc(world, case, m, st)
    assert advance(world, case)["workflow_step"] == 5
    advance(world, case, 422)
    run = world.run(st, case)
    out = world.part(run, world.entity("قطعه"), "output", value_amount=100)
    assert advance(world, case)["workflow_step"] == 6
    assert "پذیرش" in advance(world, case, 422)["message_fa"]
    world.accept(out)
    assert advance(world, case)["workflow_step"] == 7
    advance(world, case, 422)
    e = effect(world, case)
    assert advance(world, case)["workflow_step"] == 8
    advance(world, case, 422)
    r = world.boss.post("/rewards", {"value_case_id": case["id"], "effect_id": e["id"], "recipient_entity_id": world.reg.person, "coin_amount": 5, "basis": "پیشنهاد"})
    assert r["authority_relation_id"]
    board = world.reg.get("/workflow/board")
    assert board["columns"][7]["cards"][0]["id"] == case["id"]


def test_case_needs_an_accepted_intake(world):
    i = world.reg.post("/intakes", {"intake_kind": "problem", "title": "نشتی", "company_id": world.a})
    body = {"case_kind": "initiative", "intake_id": i["id"], "title": "رفع نشتی", "company_id": world.a}
    world.reg.post("/value-cases", body, 422)
    world.boss.post(f"/intakes/{i['id']}/triage", {"decision": "defer", "reason": "بعداً"})
    world.boss.post(f"/intakes/{i['id']}/triage", {"decision": "accept", "reason": "حالا"})
    world.boss.post(f"/intakes/{i['id']}/triage", {"decision": "reject", "reason": "پشیمانی"}, 422)
    world.reg.post("/value-cases", body)
    world.reg.post("/value-cases", body, 422)


def test_ax_17_no_decision_without_authority_on_the_date(world):
    late = world.user("late", world.a, "company_admin", actions=["triage"], valid_from="2026-01-01", valid_to="2026-02-01")
    none = world.user("none", world.a, "approver")
    i = world.reg.post("/intakes", {"intake_kind": "idea", "title": "الف", "company_id": world.a})
    for who in (late, none):
        assert who.post(f"/intakes/{i['id']}/triage", {"decision": "accept", "reason": "بله"}, 403)["code"] == "AUTHORITY"
    world.boss.post("/relations", {"relation_type": "authority_grant", "subject_entity_id": world.boss.person, "rights": {"actions": ["*"]}, "company_id": world.a}, 403)
    world.boss.post("/relations", {"relation_type": "authority_grant", "subject_entity_id": none.person, "rights": {"actions": ["triage"]}, "company_id": world.a,
                                   "valid_from": "2026-01-01T00:00:00Z"})
    none.post(f"/intakes/{i['id']}/triage", {"decision": "accept", "reason": "بله"})


def test_ac_31_42_reward_needs_accepted_effect_human_and_another_person(world):
    case = world.case()
    e = effect(world, case, accept=False)
    body = {"value_case_id": case["id"], "effect_id": e["id"], "recipient_entity_id": world.reg.person, "coin_amount": 5, "basis": "x"}
    world.boss.post("/rewards", body, 422)
    e = effect(world, case)
    body["effect_id"] = e["id"]
    world.boss.post("/rewards", body | {"recipient_entity_id": world.entity("ربات")["id"]}, 422)
    world.boss.post("/rewards", body | {"recipient_entity_id": world.boss.person}, 403)
    world.boss.post("/rewards", body)


# ------------------------------------------------------------------- value
def test_ac_32_nva_formula(world):
    case, st = world.case(), world.process("تزریق")
    run = world.run(st, case)
    world.part(run, world.entity("مواد"), "input", value_amount=1000)
    world.part(run, world.entity("برق"), "energy", value_amount=200)
    world.part(run, world.entity("اپراتور"), "operator", value_amount=300)
    world.part(run, world.entity("دستگاه"), "resource", depreciation_amount=100)
    out = world.part(run, world.entity("بدنه"), "output", value_amount=2500)
    bad = world.part(run, world.entity("ضایعات"), "output", value_amount=9999)
    r = world.reg.get("/reports/nva", value_case=case["id"])
    assert r["nva"] is None and len(r["pending_acceptance"]) == 2
    world.accept(out), world.accept(bad, False)
    effect(world, case, "خودافزایی", 400, "G", "process_gain")
    r = world.reg.get("/reports/nva", value_case=case["id"])
    assert r["complete"] and r["nva"] == (2500 + 400) - (1500 + 100) == 1300 and r["positive"] and r["value_creating"]


def test_nva_with_an_unknown_part_gives_no_number(world):
    case, st = world.case(), world.process("تزریق")
    run = world.run(st, case)
    p = world.part(run, world.entity("مواد"), "input")
    world.part(run, world.entity("دستگاه"), "resource", depreciation_amount=0)
    world.accept(world.part(run, world.entity("بدنه"), "output", value_amount=50))
    r = world.reg.get("/reports/nva", value_case=case["id"])
    assert r["nva"] is None and not r["positive"] and [u["name"] for u in r["unknown"]] == ["مواد"]
    world.reg.post(f"/participations/{p['id']}/versions", {"expected_version": 1, "value_amount": 70})
    r = world.reg.get("/reports/nva", value_case=case["id"])
    assert r["nva"] == -20 and r["positive"] is False


def test_nva_without_any_finished_run_is_incomplete(world):
    r = world.reg.get("/reports/nva", value_case=world.case()["id"])
    assert r["complete"] is False and r["nva"] is None


def test_changing_an_accepted_output_reopens_acceptance(world):
    case = world.case()
    out = world.accept(world.part(world.run(world.process("ت"), case), world.entity("ق"), "output", value_amount=5))
    changed = world.reg.post(f"/participations/{out['id']}/versions", {"expected_version": 2, "value_amount": 5000})
    assert changed["accepted"] is None


def test_ax_23_link_box_alone_creates_no_value(world):
    case, st = world.case(), world.process("حمل", box="link")
    run = world.run(st, case)
    world.part(run, world.entity("قطعه ورودی"), "input", value_amount=10)
    world.accept(world.part(run, world.entity("قطعه"), "output", value_amount=20))
    r = world.reg.get("/reports/nva", value_case=case["id"])
    assert r["nva"] == 10 and r["value_creating"] is False


def test_ac_33_group_effects_count_once(world):
    a, b = world.case("الف"), world.case("ب")
    effect(world, a, "کاهش ضایعات", 1000, "زیان-۱")
    twin = effect(world, b, "کاهش ضایعات (واحد دیگر)", 1200, "زیان-۱")
    effect(world, b, "توقف", 300, "توقف-۱", "shortfall_cost")
    effect(world, b, "رشد بازار", 9000, "بازار", origin="external")
    assert twin["double_count_prevented"]
    r = world.reg.get("/reports/group-effects")
    assert r["total"] == 700 and r["items"][0]["amount_conflict"] and len(r["duplicates"]) == 1 and len(r["external"]) == 1


def test_group_effects_across_companies_for_the_holding(world):
    effect(world, world.case(), "الف", 100, "مشترک")
    assert world.reg_b.get("/reports/group-effects")["total"] == 0
    assert world.admin.get("/reports/group-effects")["total"] == 100


def test_effect_acceptance_must_be_documented(world):
    e = effect(world, world.case(), accept=False)
    world.boss.post(f"/effects/{e['id']}/decision", {"expected_version": 1, "accept": True, "reason": "بله"}, 422)
    world.reg.post(f"/effects/{e['id']}/decision", {"expected_version": 1, "accept": True, "reason": "بله"}, 403)
    world.boss.post(f"/effects/{e['id']}/decision", {"expected_version": 1, "accept": False, "reason": "بی‌گواه"})


# ------------------------------------------------------------- arrangement
def test_ac_35_arrangement_lifecycle(world):
    a = world.boss.post("/value-cases", {"case_kind": "arrangement", "title": "تنظیم آب مخزن", "company_id": world.a,
                        "dimensions": {"boundary": "سالن ۱"}, "bsc": {"financial": [{"title": "ارزش خالص", "metric": "nva", "target": 1000}],
                        "learning": [{"title": "آموزش", "target": 10, "actual": 12}]}})
    assert a["lifecycle_stage"] == 1
    assert advance(world, a)["lifecycle_stage"] == 2
    v = world.reg.get("/analysis/bsc")[0]["views"]
    assert v["financial"][0]["status"] == "unknown" and v["learning"][0]["status"] == "met" and v["learning"][0]["deviation"] == 2


def test_ac_36_capacity_conflicts_across_companies(world):
    m, st, case = world.entity("پرس مشترک"), world.process("پرس"), world.case()
    cap = potential(world, m, 10)
    k = dict(capability_id=cap["id"], valid_from="2026-06-01T00:00:00Z", valid_to="2026-07-01T00:00:00Z")
    assert alloc(world, case, m, st, 8, **k)["capacity"]["status"] == "ok"
    case_b = world.boss_b.post("/value-cases", {"case_kind": "arrangement", "title": "ب", "company_id": world.b})
    r = alloc(world, case_b, m, st, 5, who=world.boss_b, **k)
    assert r["capacity"]["status"] == "conflict" and r["capacity"]["peak"] == 13
    later = alloc(world, case, m, st, 8, **k | {"valid_from": "2026-08-01T00:00:00Z", "valid_to": "2026-09-01T00:00:00Z"})
    assert later["capacity"]["status"] == "ok"
    assert alloc(world, case, world.entity("بی‌پتانسیل"), st, 5, **k)["capacity"]["status"] == "unknown"


def test_ac_37_plan_versus_actual(world):
    m, x, st, case = world.entity("پرس"), world.entity("جوش"), world.process("پرس‌کاری"), world.case()
    alloc(world, case, m, st, 10)
    alloc(world, case, x, st, 4)
    run = world.run(st, case)
    world.part(run, m, "resource", quantity=7, unit="ساعت")
    world.part(run, world.entity("اضافه"), "tool", quantity=1, unit="عدد")
    r = world.reg.get("/reports/arrangement-plan-vs-actual", value_case=case["id"])
    assert {x["entity"]: x["status"] for x in r["rows"]} == {"پرس": "under", "جوش": "not_started"}
    assert [u["entity_name"] for u in r["unplanned"]] == ["اضافه"]


def test_ac_45_outsourcing_needs_supplier_and_authority(world):
    s, st, case = world.entity("پیمانکار"), world.process("آبکاری"), world.case()
    alloc(world, case, s, st, is_external=True, expect=422)
    world.reg.post("/relations", {"relation_type": "supplier", "subject_entity_id": s["id"], "company_id": world.a, "valid_from": "2026-01-01T00:00:00Z"})
    assert alloc(world, case, s, st, is_external=True)["is_external"]
    limited = world.user("limited", world.a, "company_admin", actions=["allocate"])
    assert alloc(world, case, s, st, is_external=True, who=limited, expect=403)["detail"]["action"] == "outsource"


# ----------------------------------------------------------- interventions
def intervene(w, target, type_="project", depth=2, expect=201, **k):
    return w.boss.post("/interventions", {"target_table": "process_run", "target_id": target["id"], "intervention_type": type_, "intervention_depth": depth,
                       "reason": "توقف خط"} | k, expect)


def test_ac_38_40_interventions_and_trend(world):
    run = world.run(world.process("تزریق"))
    # 1405/01/01 begins at 20:30 UTC on 20 March 2026.
    for t, at in (("project", "2026-03-20T20:00:00Z"), ("project", "2026-03-20T21:00:00Z"), ("process", "2026-03-25T10:00:00Z")):
        intervene(world, run, t, decided_at=at)
    intervene(world, run, depth=4, expect=422)
    intervene(world, run, decided_at="2099-01-01T00:00:00Z", expect=422)
    r = world.reg.get("/reports/interventions/trend")
    assert [(m["month"], m["project"], m["process"], m["project_share"]) for m in r["months"]] == [("1404/12", 1, 0, 1.0), ("1405/01", 1, 1, 0.5)]
    assert r["matrix"]["project-2"] == 2 and r["total"] == 3


def test_ac_41_conversion_keeps_the_old_label(world):
    st = world.process("تزریق")
    cr = intervene(world, world.run(st))
    body = {"expected_version": 1, "process_def_id": st["id"], "process_def_expected_version": 1, "control_point": {"name": "کنترل دمای قالب"}}
    done = world.boss.post(f"/interventions/{cr['id']}/convert", body)
    assert done["intervention_type"] == "project" and done["converted_to_process_def_id"] == st["id"]
    d = world.reg.get(f"/process-defs/{st['id']}")
    assert d["version"] == 2 and d["control_points"][0]["from_intervention"] == cr["id"]
    world.boss.post(f"/interventions/{cr['id']}/convert", body | {"expected_version": 2, "process_def_expected_version": 2}, 422)


def test_undefined_rules_are_never_presented_as_defined(world):
    rules = world.reg.get("/admin/rules")["items"]
    assert len(rules) == 10 and {r["status"] for r in rules} == {"undefined"}
    world.boss.post(f"/admin/rules/{rules[0]['id']}/versions", {"expected_version": 1, "value": {"text": "x"}, "status": "defined"}, 403)
    r = world.admin.post(f"/admin/rules/{rules[0]['id']}/versions", {"expected_version": 1, "value": {"text": "x"}, "status": "defined"})
    assert r["version"] == 2


def test_admin_cannot_lock_the_holding_out(world):
    role = next(u for u in world.admin.get("/admin/users") if u["username"] == "admin")["roles"][0]
    world.admin.post(f"/admin/roles/{role['id']}/revoke", expect=422)
    world.boss.get("/admin/users", 403)


# ---------------------------------------------------------------- analysis
def test_ac_44_swot_and_vrio(world):
    case = world.case()
    s = world.reg.post("/analysis/swot", {"value_case_id": case["id"], "items": [{"quadrant": q, "title": q} for q in "SWOT"]})
    assert [len(s[q]) for q in "SWOT"] == [1, 1, 1, 1]
    assert world.reg.get("/reports/group-effects")["total"] == 0
    e = world.entity("برند")
    v = world.boss.post("/analysis/vrio", {"entity_id": e["id"], "valuable": True, "rare": True, "inimitable": False, "organized": True, "method": "جلسه",
                        "source": "مدیریت", "reliability": "C", "company_id": world.a})
    assert v["value"]["result"] == "temporary"


@pytest.mark.parametrize("bits,result", [("0111", "disadvantage"), ("1011", "parity"), ("1101", "temporary"), ("1110", "temporary"), ("1111", "sustained")])
def test_vrio_classes(bits, result):
    from faravar.services.analysis import vrio_class
    assert vrio_class(*(b == "1" for b in bits)) == result


def test_ac_43_evolution_graph_layers(world):
    raw, a, b, end = (world.entity(n) for n in ("ورق", "نیمهٔ الف", "نیمهٔ ب", "محصول"))
    for x, y, t in ((raw, a, "split_from"), (raw, b, "split_from"), (a, end, "merged_into"), (b, end, "merged_into")):
        world.reg.post("/lineage", {"source_entity_id": x["id"], "output_entity_id": y["id"], "lineage_type": t, "company_id": world.a})
    for v in (1, 2):
        world.reg.post("/observations", {"subject_entity_id": raw["id"], "attribute_key": "w", "value": v, "unit": "kg", "method": "m", "source": "s", "reliability": "B",
                       "company_id": world.a})
    g = world.reg.get("/analysis/evolution-graph", entity=raw["id"])
    entities = [n for n in g["nodes"] if n["kind"] == "entity"]
    assert len(entities) == 4 and {n["layer"] for n in g["nodes"]} == {"tracking", "emergence", "ambiguity"} and not g["truncated"]
    ids = {n["id"] for n in g["nodes"]}
    assert all(e["source"] in ids and e["target"] in ids for e in g["edges"])
    assert len([n for n in world.reg.get("/analysis/evolution-graph", entity=raw["id"], depth=1)["nodes"] if n["kind"] == "entity"]) == 3
    world.reg_b.get("/analysis/evolution-graph", entity=raw["id"])


# ------------------------------------------------------------------ import
def load(w, kind, content, dry=False, expect=200, name="f.csv", who=None):
    r = (who or w.reg).http.post("/api/v1/integration/import", data={"kind": kind, "company_id": w.a, "dry_run": str(dry).lower()},
                                 files={"file": (name, content.encode() if isinstance(content, str) else content)})
    assert r.status_code == expect, r.text
    return r.json()


ITEMS = "\ufeffitem_code,name,tax_code\nFT-1,فلاش‌تانک,C03.03\nSH-1,شناور,C03.02\n"


def test_ac_12_import_is_idempotent(world):
    assert load(world, "items", ITEMS, dry=True)["created"] == 2 and world.reg.get("/entities", q="FT-1")["total"] == 0
    assert load(world, "items", ITEMS) == {"created": 2, "skipped": 0, "dry_run": False}
    assert load(world, "items", ITEMS)["skipped"] == 2
    bom = "parent_code,child_code,quantity,unit\nFT-1,SH-1,{},عدد\n"
    assert load(world, "bom", bom.format("۲"))["created"] == 1
    assert load(world, "bom", bom.format("2"))["skipped"] == 1
    assert load(world, "bom", bom.format("3"))["created"] == 1
    r = world.reg.get("/relations", relation_type="bom_component")
    assert r["total"] == 1 and float(r["items"][0]["quantity"]) == 3 and r["items"][0]["version"] == 2


def test_import_is_all_or_nothing(world):
    err = load(world, "items", "item_code,name\nA,الف\n,ب\nC,\n", expect=422)
    assert [e["line"] for e in err["detail"]["errors"]] == [3, 4]
    assert world.reg.get("/entities", q="الف")["total"] == 0
    assert "یافت نشد" in load(world, "bom", "parent_code,child_code,quantity,unit\nZ,Y,1,عدد\n", expect=422)["detail"]["errors"][0]["message"]
    load(world, "items", "x,y\n1,2\n", expect=422)
    load(world, "items", "نام".encode("cp1256"), expect=422)
    load(world, "items", ITEMS, expect=403, who=world.reg_b)


def test_import_stations(world):
    world.process("OPC مخزن", "opc")
    csv = "name,box_type,actions,opc_name,capacity,unit\nتزریق,فرآوری,\"4,5\",OPC مخزن,120,عدد/ساعت\nحمل,link,2,,,\n"
    assert load(world, "stations", csv)["created"] == 2
    assert load(world, "stations", csv)["skipped"] == 2
    assert len(world.reg.get("/process-tree")["edges"]) == 1


def test_void_over_api_refused_while_referenced(world):
    a, b = world.entity("الف"), world.entity("ب")
    world.reg.post("/lineage", {"source_entity_id": a["id"], "output_entity_id": b["id"], "lineage_type": "made_from", "company_id": world.a})
    cr = world.reg.post("/void", {"table": "entity", "id": a["id"], "reason": "x", "company_id": world.a})
    approve(world.boss, cr, expect=422)
    world.reg.get(f"/entities/{a['id']}")


def test_all_reads_answer(world):
    """Every list and report works on an empty and on a past database."""
    past = now(world)
    skip = ("{", "/auth", "/health", "/reports/nva", "/reports/arrangement", "/analysis/swot", "/analysis/evolution")
    for path, ops in world.app.openapi()["paths"].items():
        p = path.removeprefix("/api/v1")
        if "get" in ops and (p == "/reports/nva-all" or not any(s in p for s in skip)):
            for params in ({}, {"known_at": past}, {"known_at": past, "valid_at": past}):
                world.admin.get(p, **params)
