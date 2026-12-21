"""Acceptance scenarios AC-01 to AC-24, through the API."""
import threading
import uuid

import pytest

from .conftest import PASSWORD


def now(w):
    return w.owner.execute("SELECT clock_timestamp() t").fetchone()["t"].isoformat()


def claim(w, e, key="color", value="قرمز", **k):
    return w.reg.post(f"/entities/{e['id']}/attributes", {"attribute_key": key, "value": value, "company_id": w.a} | k)


def observe(w, e, value, by=None, **k):
    return (by or w.reg).post("/observations", {"subject_entity_id": e["id"], "attribute_key": "weight", "value": value, "unit": "kg", "method": "ترازو",
                              "source": "انبار", "reliability": "B", "company_id": w.a} | k)


def approve(who, cr, ok=True, expect=201):
    return who.post(f"/change-requests/{cr['id']}/decision", {"expected_version": cr["version"], "approve": ok, "reason": "بررسی شد"}, expect)


def test_ac_01_registration_is_unique(world):
    e = world.entity("دستگاه تزریق ۱")
    assert uuid.UUID(e["id"]).version == 4 and "company_id" in e and e["company_id"] is None
    kept = str(uuid.uuid4())
    assert world.entity("مهاجرت‌کرده", id=kept)["id"] == kept
    world.reg.post("/entities", {"ontological_kind": "capital", "display_name": "دیگر", "id": kept}, 409)


def test_ac_02_and_42_role_change_keeps_identity(world):
    p = world.entity("سارا نمونه", concept_id=world.concept("C02.01"))
    old = world.reg.post("/relations", {"relation_type": "employment", "subject_entity_id": p["id"], "role_label": "کارشناس", "company_id": world.a,
                                        "valid_from": "2026-01-01T00:00:00Z"})
    ended = world.reg.post(f"/relations/{old['id']}/changes", {"expected_version": 1, "action": "end", "effective_at": "2026-05-01T00:00:00Z", "reason": "ارتقا"})
    world.reg.post("/relations", {"relation_type": "employment", "subject_entity_id": p["id"], "role_label": "مدیر", "company_id": world.a,
                                  "valid_from": "2026-05-01T00:00:00Z"})
    assert ended["change_request_id"]
    roles = lambda at: [r["role_label"] for r in world.reg.get("/relations", entity_id=p["id"], valid_at=at)["items"]]
    assert roles("2026-03-01T00:00:00Z") == ["کارشناس"] and roles("2026-06-01T00:00:00Z") == ["مدیر"]
    assert len(world.reg.get("/relations", entity_id=p["id"])["items"]) == 2
    assert world.reg.get("/entities", q="سارا")["total"] == 1
    world.reg.post("/entities", {"ontological_kind": "capital", "display_name": "سارا نمونه"}, 409)


def test_ax_06_simultaneous_relations_end_separately(world):
    p = world.entity("الف نمونه")
    r = [world.reg.post("/relations", {"relation_type": t, "subject_entity_id": p["id"], "role_label": t, "company_id": world.a,
                                       "valid_from": "2026-01-01T00:00:00Z"}) for t in ("ceo", "shareholder")]
    world.reg.post(f"/relations/{r[0]['id']}/changes", {"expected_version": 1, "action": "end", "effective_at": "2026-02-01T00:00:00Z", "reason": "پایان دوره"})
    now_ = world.reg.get("/relations", entity_id=p["id"], valid_at="2026-03-01T00:00:00Z")["items"]
    assert [x["relation_type"] for x in now_] == ["shareholder"]


def test_ac_03_two_parallel_branches(world):
    e = world.entity("قالب ۱")
    for label in ("مسیر داخلی", "مسیر صادرات"):
        world.reg.post("/branches", {"entity_id": e["id"], "label": label, "company_id": world.a})
    world.reg_b.post("/branches", {"entity_id": e["id"], "label": "شرکت دوم", "company_id": world.b})
    assert world.admin.get("/branches", entity_id=e["id"])["total"] == 3
    assert world.reg.get("/branches", entity_id=e["id"])["total"] == 2
    assert world.reg.get("/entities", q="قالب ۱")["total"] == 1


def test_ac_04_known_at_and_valid_at_are_separate(world):
    e = world.entity("مخزن", valid_from="2026-01-01T00:00:00Z")
    c = claim(world, e, valid_from="2026-01-01T00:00:00Z")
    before = now(world)
    world.reg.post(f"/attributes/{c['id']}/versions", {"expected_version": 1, "value": "آبی", "valid_from": "2026-03-01T00:00:00Z"})

    def colour(**t):
        return [a["value"] for a in world.reg.get("/attributes", entity_id=e["id"], **t)["items"]]

    assert colour(valid_at="2026-04-01T00:00:00Z") == ["آبی"]
    assert colour(valid_at="2026-04-01T00:00:00Z", known_at=before) == ["قرمز"]
    assert colour(valid_at="2026-02-01T00:00:00Z") == ["قرمز"]
    assert len(world.reg.get(f"/attributes/{c['id']}/history")) == 2


def test_ac_05_conflicting_observations_are_both_kept(world):
    e = world.entity("کارتن")
    a = observe(world, e, 10, valid_from="2026-06-01T05:00:00Z")
    b = observe(world, e, 12, valid_from="2026-06-01T09:00:00Z")
    observe(world, e, 14, valid_from="2026-06-09T09:00:00Z")  # another day is a change, not a conflict
    found = world.reg.get(f"/entities/{e['id']}/conflicts")
    assert [{c["a_value"], c["b_value"]} for c in found] == [{10, 12}] and found[0]["settled_by"] is None
    assert world.reg.get("/observations", subject_entity_id=e["id"])["total"] == 3
    cap = world.reg.post("/capabilities", {"code": "W", "name_fa": "وزن", "unit": "kg"})
    world.reg.post("/capability-states", {"subject_entity_id": e["id"], "capability_id": cap["id"], "state_kind": "performance", "value_num": 12, "unit": "kg",
                   "acceptance_rule": "باسکول کالیبره", "observation_ids": [a["id"], b["id"]], "company_id": world.a}, 403)
    world.boss.post("/capability-states", {"subject_entity_id": e["id"], "capability_id": cap["id"], "state_kind": "performance", "value_num": 12, "unit": "kg",
                    "acceptance_rule": "باسکول کالیبره", "observation_ids": [a["id"], b["id"]], "company_id": world.a})
    assert world.reg.get(f"/entities/{e['id']}/conflicts")[0]["settled_by"]


def test_ac_06_valuation_does_not_touch_identity(world):
    e = world.entity("پرس ۲")
    cap = world.reg.post("/capabilities", {"code": "PRESS", "name_fa": "توان پرس", "unit": "عدد/ساعت"})
    for kind, n in (("potential", 100), ("performance", 80)):
        o = world.reg.post("/observations", {"subject_entity_id": e["id"], "capability_id": cap["id"], "value": n, "unit": "عدد/ساعت", "method": "شمارش",
                           "source": "تولید", "reliability": "A", "company_id": world.a, "valid_from": f"2026-06-0{1 if n == 100 else 5}T08:00:00Z"})
        world.boss.post("/capability-states", {"subject_entity_id": e["id"], "capability_id": cap["id"], "state_kind": kind, "value_num": n,
                        "unit": "عدد/ساعت", "acceptance_rule": "میانگین شیفت", "observation_ids": [o["id"]], "company_id": world.a})
    p = world.reg.get(f"/entities/{e['id']}/profile")
    assert p["entity"]["version"] == 1 and p["comparison"][0]["ratio"] == 0.8 and p["conflicts"] == []


def test_ac_07_company_transfer(world):
    m = world.entity("لیفتراک")
    r = world.reg.post("/relations", {"relation_type": "owns", "subject_entity_id": world.reg.person, "object_entity_id": m["id"], "company_id": world.a,
                                      "valid_from": "2026-01-01T00:00:00Z"})
    world.reg.post(f"/relations/{r['id']}/changes", {"expected_version": 1, "action": "end", "effective_at": "2026-04-01T00:00:00Z", "reason": "انتقال"})
    world.reg_b.post("/relations", {"relation_type": "owns", "subject_entity_id": world.reg_b.person, "object_entity_id": m["id"], "company_id": world.b,
                                    "valid_from": "2026-04-01T00:00:00Z"})
    at = lambda d: [x["company_id"] for x in world.admin.get("/relations", entity_id=m["id"], valid_at=d)["items"]]
    assert at("2026-02-01T00:00:00Z") == [world.a] and at("2026-05-01T00:00:00Z") == [world.b]
    assert len(world.admin.get(f"/entities/{m['id']}/history")) == 1


def test_ac_08_new_part_has_new_identity_and_lineage(world):
    raw, st = world.entity("گرانول ABS"), world.process("تزریق بدنه")
    run = world.run(st)
    part = world.entity("بدنهٔ فلاش‌تانک")
    world.part(run, raw, "input", quantity=5, unit="kg", document_kind="issue", document_no="H-1")
    world.part(run, part, "output", quantity=4, unit="عدد", document_kind="receipt")
    world.reg.post("/lineage", {"source_entity_id": raw["id"], "output_entity_id": part["id"], "run_id": run["id"], "lineage_type": "made_from", "company_id": world.a})
    assert raw["id"] != part["id"]
    assert world.reg.get(f"/entities/{part['id']}/profile")["lineage"][0]["source_entity_name"] == "گرانول ABS"


def test_ac_09_energy_is_a_capital_in_a_run(world):
    power = world.entity("برق سالن ۱", concept_id=world.concept("C05.01"))
    run = world.run(world.process("تزریق"))
    p = world.part(run, power, "energy", quantity=12.5, unit="kWh")
    assert p["value_state"] == "unknown" and p["value_amount"] is None
    world.reg.post(f"/runs/{run['id']}/participations", {"entity_id": power["id"], "role": "energy", "document_kind": "issue"}, 422)


def test_ac_10_supplier_relation(world):
    s = world.entity("تأمین‌کنندهٔ نمونه")
    r = world.reg.post("/relations", {"relation_type": "supplier", "subject_entity_id": s["id"], "role_label": "پیچ", "company_id": world.a})
    out = world.reg.post(f"/relations/{r['id']}/changes", {"expected_version": 1, "action": "suspend", "effective_at": now(world), "reason": "عدم کیفیت"})
    assert out["relation_state"] == "suspended" and len(world.reg.get(f"/relations/{r['id']}/history")) == 2


def test_ac_16_external_event_makes_no_internal_process(world):
    e = world.entity("قطعهٔ آهنی")
    world.reg.post("/analysis/pestel", {"pestel_factor": "En", "title": "رطوبت بالا", "company_id": world.a, "method": "رطوبت‌سنج", "source": "هواشناسی",
                   "reliability": "B", "affected": [{"entity_id": e["id"], "modifier": 1.4}, {"entity_id": world.reg.person}]})
    assert world.reg.get("/process-defs")["total"] == 0 and world.reg.get("/runs")["total"] == 0
    env = world.reg.get("/observations", subject_entity_id=e["id"])["items"][0]
    base = {"subject_entity_id": e["id"], "attribute_key": "corrosion", "value": 0.2, "unit": "mm/y", "method": "ضخامت‌سنج", "source": "نت", "reliability": "A",
            "purpose": "depreciation", "company_id": world.a}
    world.reg.post("/observations", base, 422)
    world.reg.post("/observations", base | {"environment_observation_id": env["id"]})


def test_ac_17_taxonomy_rename_is_a_new_version(world):
    cid, before = world.concept("C03.01"), now(world)
    e = world.entity("ورق", concept_id=cid)
    cr = world.reg.post("/taxonomy/changes", {"op": "rename", "concept_id": cid, "expected_version": 1, "name_fa": "مواد خام", "reason": "یکسان‌سازی", "company_id": world.a})
    approve(world.boss, cr)
    name = lambda **t: next(n["name_fa"] for n in world.reg.get("/taxonomy/tree", **t)["nodes"] if n["id"] == cid)
    assert name() == "مواد خام" and name(known_at=before) == "مواد اولیه"
    assert world.reg.get("/entities", concept_id=cid)["items"][0]["id"] == e["id"]


def test_ax_13_taxonomy_grows_without_breaking_links(world):
    parent = world.concept("C03.02")
    cr = world.reg.post("/taxonomy/changes", {"op": "add", "parent_id": parent, "code": "C03.02.01", "name_fa": "شناور", "reason": "نیاز", "company_id": world.a})
    approve(world.boss, cr)
    e = world.entity("شناور ۱", concept_id=world.concept("C03.02.01"))
    assert world.reg.get("/entities", concept_id=world.concept("C03"))["items"][0]["id"] == e["id"]


def test_ac_18_documented_void(world):
    e = world.entity("اشتباه")
    known = now(world)
    cr = world.reg.post("/void", {"table": "entity", "id": e["id"], "reason": "ثبت دوباره", "company_id": world.a})
    world.reg.post("/void", {"table": "entity", "id": e["id"], "reason": "باز هم", "company_id": world.a}, 422)
    done = approve(world.boss, cr)
    assert done["approved_by"] == world.boss.id and done["authority_relation_id"]
    world.reg.get(f"/entities/{e['id']}", 404)
    assert world.reg.get(f"/entities/{e['id']}", known_at=known)["display_name"] == "اشتباه"
    assert [h["record_status"] for h in world.reg.get(f"/entities/{e['id']}/history")] == ["active", "voided"]
    world.reg.post(f"/entities/{e['id']}/versions", {"expected_version": 2, "display_name": "زنده"}, 422)


def test_void_requester_cannot_approve_and_rejection_changes_nothing(world):
    e = world.entity("الف")
    cr = world.boss.post("/void", {"table": "entity", "id": e["id"], "reason": "خطا", "company_id": world.a})
    approve(world.boss, cr, expect=403)
    approve(world.reg, cr, expect=403)
    approve(world.admin, cr, ok=False)
    world.reg.get(f"/entities/{e['id']}")


def test_void_refused_if_the_record_changed_after_the_request(world):
    e = world.entity("الف")
    cr = world.reg.post("/void", {"table": "entity", "id": e["id"], "reason": "خطا", "company_id": world.a})
    world.reg.post(f"/entities/{e['id']}/versions", {"expected_version": 1, "display_name": "ب"})
    approve(world.boss, cr, expect=409)
    assert world.reg.get("/change-requests")["items"][0]["approval_status"] == "pending"


def test_ac_19_no_delete_endpoint(world):
    for path, ops in world.app.openapi()["paths"].items():
        assert "delete" not in ops and "put" not in ops, path


def test_ac_20_duplicate_rejection_is_reported(world):
    first = world.entity("دستگاه تزریق", identifiers=[{"key": "serial_no", "value": "SN-77"}], company_id=world.a)
    err = world.reg.post("/entities", {"ontological_kind": "capital", "display_name": "پرس", "identifiers": [{"key": "serial_no", "value": "sn-۷۷"}],
                                       "company_id": world.a}, 409)
    assert err["detail"]["candidates"][0]["id"] == first["id"]
    world.entity("دستگاه تزریق", confirm_new_reason="دستگاه دوم همان مدل")
    log = world.boss.get("/audit", action="duplicate_stopped")
    assert log["total"] == 1
    assert world.admin.get("/audit", action="duplicate_overridden")["total"] == 1


@pytest.mark.parametrize("typed", ["فلاش تانك سارودي ۵", "فلاش‌تانک سارودی 5", "فلاشتانک  سارودی ٥"])
def test_ac_42_duplicate_with_arabic_letters(world, typed):
    e = world.entity("فلاش‌تانک سارودی ۵")
    assert world.reg.post("/entities", {"ontological_kind": "capital", "display_name": typed}, 409)["detail"]["candidates"][0]["id"] == e["id"]
    assert world.reg.get("/entities", q=typed)["total"] == 1
    assert world.reg.get("/entities", q="100%")["total"] == 0


def test_ac_21_concurrent_edits_one_wins(world):
    e, results = world.entity("مشترک"), []

    def edit(n):
        r = world.reg.http.post(f"/api/v1/entities/{e['id']}/versions", json={"expected_version": 1, "display_name": f"نسخه {n}"})
        results.append(r.status_code)

    threads = [threading.Thread(target=edit, args=(n,)) for n in range(6)]
    [t.start() for t in threads], [t.join() for t in threads]
    assert sorted(results) == [201] + [409] * 5
    assert len(world.reg.get(f"/entities/{e['id']}/history")) == 2


def test_ac_23_companies_do_not_see_each_other(world):
    e = world.entity("مشترک")
    c = claim(world, e)
    assert world.reg_b.get("/attributes", entity_id=e["id"])["total"] == 0
    world.reg_b.get(f"/attributes/{c['id']}", 404)
    world.reg_b.get(f"/attributes/{c['id']}/history", 404)
    world.reg_b.post(f"/attributes/{c['id']}/versions", {"expected_version": 1, "value": "x"}, 404)
    assert world.admin.get("/attributes", entity_id=e["id"])["total"] == 1


def test_ac_24_refused_access_is_logged(world):
    e = world.entity("هدف")
    world.reg.post(f"/entities/{e['id']}/attributes", {"attribute_key": "x", "value": 1, "company_id": world.b}, 403)
    row = world.admin.get("/audit", action="access_denied")["items"][0]
    assert row["actor_user_id"] == world.reg.id and row["payload"]["path"].endswith("/attributes")
    world.reg.get("/audit", 403)
    assert world.admin.get("/audit/verify")["first_broken_seq"] is None


def test_ax_12_sensitive_attribute_over_api(world):
    e = world.entity("کارمند")
    body = {"attribute_key": "national_code", "value": "0012345679", "sensitivity": 2, "company_id": world.a}
    world.reg.post(f"/entities/{e['id']}/attributes", body | {"legal_basis": "بیمه"}, 403)
    assert "مبنای قانونی" in world.boss.post(f"/entities/{e['id']}/attributes", body, 422)["message_fa"]
    world.boss.post(f"/entities/{e['id']}/attributes", body | {"legal_basis": "بیمه"})
    assert world.reg.get(f"/entities/{e['id']}/profile")["attributes"] == []
    assert len(world.boss.get(f"/entities/{e['id']}/profile")["attributes"]) == 1
    assert "0012345679" not in str(world.admin.get("/audit"))


def test_viewer_writes_nothing(world):
    v = world.user("viewer", world.a, "viewer")
    v.post("/entities", {"ontological_kind": "capital", "display_name": "x"}, 403)
    v.post("/intakes", {"intake_kind": "idea", "title": "x", "company_id": world.a}, 403)
    v.get("/entities")


def test_login_lockout_and_session_revocation(world):
    c = world.reg.http.__class__(world.app, base_url="https://test")
    login = lambda pw: c.post("/api/v1/auth/login", json={"username": "REG", "password": pw}).status_code
    assert login(PASSWORD) == 200 and c.get("/api/v1/auth/me").json()["username"] == "reg"
    assert [login("wrong") for _ in range(5)] == [401] * 5
    assert login(PASSWORD) == 401, "locked even with the right password"
    r = world.admin.http.patch(f"/api/v1/admin/users/{world.reg.id}", json={"password": "another-long-password"})
    assert r.status_code == 200 and c.get("/api/v1/auth/me").status_code == 401
    assert world.reg.http.__class__(world.app).get("/api/v1/entities").status_code == 401


def test_evidence_file_round_trip(world):
    r = world.reg.http.post("/api/v1/evidence", data={"kind": "drawing", "title": "نقشه", "company_id": world.a},
                            files={"file": ("../../نقشه.svg", b"<svg onload=alert(1)>", "image/svg+xml")})
    assert r.status_code == 201, r.text
    ev = r.json()
    f = world.reg.http.get(f"/api/v1/evidence/{ev['id']}/file")
    assert f.content == b"<svg onload=alert(1)>" and f.headers["content-type"] == "application/octet-stream"
    assert f.headers["content-disposition"].startswith("attachment") and ".." not in ev["file_name"]
    world.reg_b.get(f"/evidence/{ev['id']}/file", 404)


def test_errors_never_leak_internals(world):
    bad = world.reg.post("/entities", {"ontological_kind": "ghost", "display_name": "x", "extra": 1}, 422)
    assert bad["code"] == "INVALID" and {f["field"] for f in bad["detail"]["fields"]} == {"ontological_kind", "extra"}
    world.reg.get("/relations", 422, known_at="2026-01-01")
    world.reg.get("/attributes", 422, entity_id="nope")
