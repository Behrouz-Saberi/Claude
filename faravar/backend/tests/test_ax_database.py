"""Axioms the database itself enforces, attacked directly over SQL (no API in between)."""
import uuid

import psycopg
import pytest
from psycopg import errors

A, B = (str(uuid.uuid4()) for _ in range(2))
U2 = str(uuid.uuid4())

EXPECTED = set("""entity taxonomy_concept taxonomy_edge classification_link relation attribute_claim capability observation
capability_state process_def process_run participation branch lineage effect evidence audit_log change_request event intake
triage_decision allocation value_case reward_record""".split())


def refused(code, fn, *a, **k):
    with pytest.raises(psycopg.Error) as e:
        fn(*a, **k)
    assert e.value.sqlstate == code, e.value
    return str(e.value)


def ent(s, name="ماشین", kind="capital", **k):
    return s.insert("entity", ontological_kind=kind, display_name=name, name_normalized=name, **k)["id"]


def prc(s, name, level, company, box="processing", actions=(4,)):
    e = ent(s, name, "process")
    d = s.insert("process_def", process_entity_id=e, level=level, box_type=box, fundamental_actions=list(actions),
                 name=name, company_id=company)
    return e, d


def test_exactly_the_24_reference_tables(owner):
    names = {r["table_name"] for r in owner.execute("SELECT table_name FROM reference_meta WHERE is_reference")}
    assert names == EXPECTED and len(names) == 24


def test_ax_01_identity_is_uuid4_and_carries_no_company(session):
    s = session()
    ids = [uuid.UUID(str(ent(s, f"م{i}"))) for i in range(200)]
    assert all(i.version == 4 for i in ids) and len(set(ids)) == 200
    refused("23514", ent, s, "x", id=str(uuid.uuid1()))
    refused("23514", ent, s, "x", company_id=A)


@pytest.mark.parametrize("table", sorted(EXPECTED))
def test_ax_04_no_update_delete_truncate(table, session, owner):
    s = session(holding=True)
    ent(s)
    for verb in (f"UPDATE {table} SET {'action' if table == 'audit_log' else 'version'} = NULL", f"DELETE FROM {table}", f"TRUNCATE {table}"):
        refused("42501", s.c.execute, verb)
    refused("FV403", owner.execute, f"TRUNCATE {table}")
    if owner.execute(f"SELECT count(*) n FROM {table}").fetchone()["n"]:
        refused("FV403", owner.execute, f"DELETE FROM {table}")
        refused("FV403", owner.execute, f"UPDATE {table} SET row_id = row_id" if table == "audit_log" else f"UPDATE {table} SET version = version")


def test_ax_05_transaction_time_belongs_to_the_database(session):
    s = session()
    row = s.insert("entity", ontological_kind="capital", display_name="x", name_normalized="x",
                   tx_at="2001-01-01", recorded_by=U2, valid_from="2020-01-01")
    assert row["tx_at"].year > 2025 and str(row["recorded_by"]) != U2 and row["valid_from"].year in (2019, 2020)


def test_versions_are_consecutive_and_races_lose(session):
    s, t = session(), session()
    e = ent(s, "الف")
    v2 = dict(id=e, version=2, ontological_kind="capital", name_normalized="ب")
    s.insert("entity", display_name="ب", **v2)
    assert "نسخهٔ جاری 2" in refused("FV409", t.insert, "entity", display_name="پ", **v2)
    refused("FV422", s.insert, "entity", id=e, version=3, ontological_kind="process", display_name="x", name_normalized="x")


def test_ac_04_succession_keeps_earlier_value(session):
    s = session(companies=[A])
    e = ent(s, valid_from="2026-01-01")
    base = dict(entity_id=e, attribute_key="color", company_id=A)
    c = s.insert("attribute_claim", value={"v": "red"}, valid_from="2026-01-01", **base)
    before = s.one("SELECT clock_timestamp() t")["t"]
    s.insert("attribute_claim", id=c["id"], version=2, value={"v": "blue"}, valid_from="2026-03-01", **base)

    def at(known, valid):
        return [r["value"]["v"] for r in s.all("SELECT value FROM attribute_claim_as_of(%s, %s)", known, valid)]

    now = s.one("SELECT clock_timestamp() t")["t"]
    assert at(now, "2026-02-01") == ["red"]
    assert at(now, "2026-04-01") == ["blue"]
    assert at(before, "2026-04-01") == ["red"]
    assert at(now, "2025-01-01") == []


def void(s, approver, table, row, **k):
    cr = s.insert("change_request", kind="void", target_table=table, target_id=row["id"], reason="خطای ورود",
                  requested_by=s.one("SELECT app_user_id() u")["u"], company_id=row["company_id"] or A)
    cr.pop("row_id"), cr.pop("tx_at")
    cr.update(version=2, approval_status="approved", approved_by=approver.one("SELECT app_user_id() u")["u"])
    approver.insert("change_request", **cr)
    new = {k2: v for k2, v in row.items() if k2 not in ("row_id", "tx_at")}
    new.update(version=row["version"] + 1, record_status="voided", change_request_id=cr["id"], **k)
    return approver.insert(table, **{a: b for a, b in new.items() if b is not None})


def test_ax_04_void_needs_approval_by_a_second_person(session):
    s, boss = session(companies=[A]), session(user=U2, companies=[A])
    e = ent(s)
    row = s.insert("branch", entity_id=e, label="شاخه", company_id=A)
    bad = dict(id=row["id"], version=2, entity_id=e, label="شاخه", company_id=A, record_status="voided")
    refused("FV422", s.insert, "branch", **bad)
    refused("23514", void, s, s, "branch", row)
    refused("FV422", void, s, boss, "branch", row, label="دست‌کاری")
    known = s.one("SELECT clock_timestamp() t")["t"]
    void(s, boss, "branch", row)
    assert s.all("SELECT 1 FROM v_branch") == []
    assert len(s.all("SELECT 1 FROM branch")) == 2
    assert len(s.all("SELECT 1 FROM branch_as_of(%s)", known)) == 1
    assert s.all("SELECT 1 FROM branch_as_of()") == []


def test_void_refused_while_others_depend_on_it(session):
    s, boss = session(companies=[A]), session(user=U2, companies=[A], holding=True)
    e = ent(s)
    s.insert("branch", entity_id=e, label="ش", company_id=A)
    row = s.one("SELECT * FROM entity WHERE id = %s", e)
    assert "branch (1)" in refused("FV422", void, s, boss, "entity", row)


def test_rls_separates_companies(session):
    a, b, h = session(companies=[A]), session(user=U2, companies=[B]), session(holding=True)
    e = ent(a)
    a.insert("branch", entity_id=e, label="ش", company_id=A)
    assert len(b.all("SELECT 1 FROM v_entity WHERE id = %s", e)) == 1, "the registry is shared"
    assert b.all("SELECT 1 FROM branch") == [] and b.all("SELECT 1 FROM v_branch") == [] and b.all("SELECT 1 FROM branch_as_of()") == []
    assert len(h.all("SELECT 1 FROM branch")) == 1
    refused("42501", b.insert, "branch", entity_id=e, label="ش", company_id=A)
    refused("42501", b.insert, "branch", entity_id=e, label="ش")
    s = session(companies=[A])
    s.c.execute("SELECT set_config('app.user_id', '', false)")
    assert s.all("SELECT 1 FROM entity") == []


def test_rls_cannot_version_other_company_row(session):
    a, b = session(companies=[A]), session(user=U2, companies=[B])
    e = ent(a)
    row = a.insert("branch", entity_id=e, label="ش", company_id=A)
    refused("FV422", b.insert, "branch", id=row["id"], version=2, entity_id=e, label="ربوده", company_id=B)
    refused("42501", b.insert, "branch", id=row["id"], version=2, entity_id=e, label="ربوده", company_id=A)
    p = b.insert("branch", entity_id=e, label="ب", company_id=B)
    refused("FV422", a.insert, "branch", entity_id=e, label="x", company_id=A, parent_branch_id=p["id"])


def test_ax_12_sensitive_claims(session):
    low, high = session(companies=[A]), session(user=U2, companies=[A], clearance=2)
    e = ent(low)
    claim = dict(entity_id=e, attribute_key="health", value={"v": 1}, company_id=A)
    refused("23514", high.insert, "attribute_claim", sensitivity=2, **claim)
    c = high.insert("attribute_claim", sensitivity=2, legal_basis="قرارداد", **claim)
    refused("42501", low.insert, "attribute_claim", sensitivity=2, legal_basis="x", **claim)
    refused("FV422", low.insert, "attribute_claim", id=c["id"], version=2, sensitivity=0, **claim)
    assert low.all("SELECT 1 FROM attribute_claim") == [] and len(high.all("SELECT 1 FROM attribute_claim")) == 1
    logged = low.one("SELECT payload FROM audit_log WHERE record_id = %s", c["id"])
    assert logged["payload"]["value"] == "[محرمانه]"


def test_ax_15_no_third_box_type(session):
    s = session(companies=[A])
    refused("23514", prc, s, "x", "station", A, box="hybrid")


def test_ax_21_runs_only_on_stations(session):
    s = session(companies=[A])
    _, opc = prc(s, "OPC", "opc", A)
    _, st = prc(s, "تزریق", "station", A)
    refused("FV422", s.insert, "process_run", process_def_id=opc["id"], process_def_version=1, company_id=A)
    refused("FV422", s.insert, "process_run", process_def_id=st["id"], process_def_version=9, company_id=A)
    s.insert("process_run", process_def_id=st["id"], process_def_version=1, company_id=A)


def test_ax_22_banyan_two_parents_no_cycle(session):
    s = session(companies=[A])
    o1, _ = prc(s, "OPC1", "opc", A)
    o2, _ = prc(s, "OPC2", "opc", A)
    st, _ = prc(s, "ایستگاه مشترک", "station", A)
    part = dict(relation_type="part_of", company_id=A)
    s.insert("relation", subject_entity_id=st, object_entity_id=o1, **part)
    s.insert("relation", subject_entity_id=st, object_entity_id=o2, **part)
    refused("FV422", s.insert, "relation", subject_entity_id=o1, object_entity_id=st, **part)
    x, y, z = ent(s, "x"), ent(s, "y"), ent(s, "z")
    s.insert("relation", subject_entity_id=x, object_entity_id=y, **part)
    s.insert("relation", subject_entity_id=y, object_entity_id=z, **part)
    assert "حلقه" in refused("FV422", s.insert, "relation", subject_entity_id=z, object_entity_id=x, **part)


def test_ax_03_processes_have_no_tax_class(session):
    s = session()
    concept = s.one("SELECT id FROM v_taxonomy_concept WHERE code = 'C03.04'")["id"]
    s.insert("classification_link", entity_id=ent(s), concept_id=concept)
    refused("FV422", s.insert, "classification_link", entity_id=ent(s, "ف", "process"), concept_id=concept)


def test_ax_10_lineage_needs_a_different_entity(session):
    s = session(companies=[A])
    a, b = ent(s, "گرانول"), ent(s, "بدنه")
    lin = dict(lineage_type="made_from", company_id=A)
    refused("FV422", s.insert, "lineage", source_entity_id=a, output_entity_id=a, **lin)
    s.insert("lineage", source_entity_id=a, output_entity_id=b, **lin)
    refused("FV422", s.insert, "lineage", source_entity_id=b, output_entity_id=a, **lin)


def test_ax_14_accepted_state_points_to_observations(session, owner):
    s = session(companies=[A])
    e, other = ent(s), ent(s, "دیگر")
    cap = s.insert("capability", code="PRESS", name_fa="ظرفیت تزریق", unit="عدد/ساعت")["id"]
    obs = s.insert("observation", subject_entity_id=e, capability_id=cap, value=psycopg.types.json.Jsonb(90), method="شمارش",
                   source="سرپرست", reliability="B", company_id=A)
    st = dict(capability_id=cap, state_kind="potential", value_num=90, acceptance_rule="آخرین", company_id=A)
    refused("23514", s.insert, "capability_state", subject_entity_id=e, observation_ids=[], **st)
    refused("FV422", s.insert, "capability_state", subject_entity_id=other, observation_ids=[obs["id"]], **st)
    s.insert("capability_state", subject_entity_id=e, observation_ids=[obs["id"]], **st)
    deps = owner.execute("SELECT * FROM dependents_of('observation', %s)", (obs["id"],)).fetchall()
    assert deps == [{"table_name": "capability_state", "n": 1}]


def test_ax_16_accepted_effect_is_documented(session):
    s = session(companies=[A])
    vc = s.insert("value_case", case_kind="initiative", title="پ", workflow_step=3, company_id=A)["id"]
    refused("23514", s.insert, "effect", value_case_id=vc, title="صرفه‌جویی", effect_kind="value_created", polarity=1,
            amount=10, acceptance_status="accepted", company_id=A)


def test_app_role_cannot_forge_audit_rows(session):
    s = session(holding=True)
    refused("42501", s.c.execute, "INSERT INTO audit_log SELECT * FROM audit_log")
    refused("42501", s.c.execute, "SELECT audit_append('x', NULL, NULL, NULL, NULL, '{}')")
    refused("FV403", s.c.execute, "SELECT audit_write('insert', NULL, '{}')")


def test_audit_chain_detects_tampering(session, owner):
    s = session()
    ent(s, "الف"), ent(s, "ب")
    assert owner.execute("SELECT audit_verify() v").fetchone()["v"] is None
    seq = owner.execute("SELECT max(seq) - 1 m FROM audit_log").fetchone()["m"]
    owner.execute("SET session_replication_role = replica")
    owner.execute("UPDATE audit_log SET payload = '{}' WHERE seq = %s", (seq,))
    assert owner.execute("SELECT audit_verify() v").fetchone()["v"] == seq


def test_audit_chain_is_independent_of_session_timezone(session, owner):
    s = session()
    s.c.execute("SET timezone = 'Asia/Tehran'")
    ent(s)
    owner.execute("SET timezone = 'America/New_York'")
    assert owner.execute("SELECT audit_verify() v").fetchone()["v"] is None


def test_seed(owner):
    n = {r["level"]: r["n"] for r in owner.execute("SELECT level, count(*) n FROM v_taxonomy_concept GROUP BY 1")}
    assert n == {"class": 11, "subclass": 58}
    assert owner.execute("SELECT count(*) n FROM v_rule_config WHERE status = 'undefined'").fetchone()["n"] == 10
