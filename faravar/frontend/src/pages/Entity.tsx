import { useState } from "react";
import { Link, useParams } from "react-router";
import { useAct, useGet, type Row } from "../api";
import { jdate, num, percent, rial, show } from "../format";
import { L, options, t } from "../labels";
import { useSession } from "../session";
import { Box, EntityLink, EvidenceForm, Form, Head, History, Load, Open, Panel, Table, Tabs, Tag, VoidButton, type Field } from "../ui";

export default function Entity() {
  const { id } = useParams();
  const { can, company, companyName } = useSession();
  const [tab, setTab] = useState("identity");
  const q = useGet(`/entities/${id}/profile`);
  const p = q.data;
  const act = useAct("ثبت شد");
  const write = can("register");
  if (!p) return <Load q={q}>{null}</Load>;
  const e = p.entity;
  const add = (path: string, extra: Row = {}) => (close: () => void) => async (v: Row) => { await act.mutateAsync({ path, body: { ...v, ...extra, company_id: company } }); close(); };
  const file = (r: Row) => (r.sha256 ? <a href={`/api/v1/evidence/${r.id}/file`}>{r.file_name}</a> : r.uri || "—");
  const proof = (rows: Row[]) => <Table rows={rows} empty="گواهی پیوست نشده است." cols={[
    { key: "title", label: "عنوان" }, { key: "kind", label: "نوع", show: (r) => t("evidence", r.kind) }, { key: "source", label: "منبع" },
    { key: "file", label: "فایل یا نشانی", show: file }, { key: "x", label: "", show: (r) => <VoidButton table="evidence" row={r} /> }]} />;

  return <>
    <Head title={e.display_name} note={<>{t("kind", e.ontological_kind)}{p.classes.map((c: Row) => `، ${c.name_fa}`).join("")} <code className="uuid">{e.id}</code></>}>
      <Open label="ویرایش نام" when={write}>{(close) => <Form submit="ثبت نسخهٔ تازه" fields={[
        { name: "display_name", label: "نام", required: true, initial: e.display_name }, { name: "note", label: "توضیح", type: "area", initial: e.note }]}
        onSubmit={async (v) => { await act.mutateAsync({ path: `/entities/${id}/versions`, body: { ...v, expected_version: e.version } }); close(); }} />}</Open>
      <History path={`/entities/${id}`} /><Link className="button" to={`/evolution?entity=${id}`}>گراف فرگشت</Link><VoidButton table="entity" row={e} />
    </Head>
    <Tabs value={tab} onChange={setTab} tabs={[["identity", "شناسه"], ["potential", "پتانسیل و کارکرد"], ["flow", "اجراها و تبار"], ["goods", "شناسنامهٔ کالا"], ["proof", "گواه‌ها"]]} />

    {tab === "identity" && <>
      {p.process && <Panel title="تعریف فرآیند"><p><Box type={p.process.box_type} /> {t("level", p.process.level)}، {p.process.name}</p></Panel>}
      <Panel title="طبقه‌بندی" action={<Open label="افزودن طبقه" when={write && e.ontological_kind === "capital"}>{(close) => <Form submit="افزودن طبقه" fields={[{ name: "concept_id", label: "طبقه", type: "concept", required: true }]}
        onSubmit={async (v) => { await act.mutateAsync({ path: "/classifications", body: { ...v, entity_id: id } }); close(); }} />}</Open>}>
        <Table rows={p.classes} empty="طبقه‌ای تعیین نشده است." cols={[{ key: "code", label: "کد" }, { key: "name_fa", label: "طبقه" }, { key: "parent_name", label: "طبقهٔ بالاتر" },
          { key: "valid_from", label: "از", show: (r) => jdate(r.valid_from) }, { key: "valid_to", label: "تا", show: (r) => jdate(r.valid_to) },
          { key: "x", label: "", show: (r) => write && !r.valid_to && <button onClick={() => act.mutate({ path: `/classifications/${r.id}/end?expected_version=${r.version}` })}>پایان اعتبار</button> }]} /></Panel>
      <Panel title="ویژگی‌ها" note="ویژگی محرمانه فقط به دارندگان سطح دسترسی نشان داده می‌شود." action={<Open label="افزودن ویژگی" when={write}>{(close) => <Form submit="ثبت ویژگی" fields={attributeFields} onSubmit={(v) => add(`/entities/${id}/attributes`)(close)(claim(v))} />}</Open>}>
        <Table rows={p.attributes} empty="ویژگی‌ای ثبت نشده است." cols={[{ key: "attribute_key", label: "ویژگی", show: (r) => t("attribute", r.attribute_key) },
          { key: "value", label: "مقدار", show: (r) => (r.value_state === "known" ? <>{show(r.value)} {r.unit}</> : <Tag tone="warn">{t("state", r.value_state)}</Tag>) },
          { key: "sensitivity", label: "محرمانگی", show: (r) => (r.sensitivity ? <Tag tone="info">سطح {num(r.sensitivity)}</Tag> : "عمومی") },
          { key: "company_id", label: "شرکت", show: (r) => companyName(r.company_id) }, { key: "valid_from", label: "از", show: (r) => jdate(r.valid_from) },
          { key: "x", label: "", show: (r) => <span className="row tight">
            <Open label="مقدار تازه" when={can("register", r.company_id)}>{(close) => <Form submit="ثبت نسخهٔ تازه" fields={[{ name: "value", label: "مقدار تازه", required: true, initial: r.value === null ? "" : String(r.value) }, { name: "unit", label: "واحد", initial: r.unit }, { name: "valid_from", label: "معتبر از", type: "date", hint: "خالی: از همان آغاز پیشین، یعنی مقدار پیشین نادرست بوده است" }]}
              onSubmit={async (v) => { await act.mutateAsync({ path: `/attributes/${r.id}/versions`, body: { ...v, value_state: "known", expected_version: r.version } }); close(); }} />}</Open>
            <History path={`/attributes/${r.id}`} /><VoidButton table="attribute_claim" row={r} /></span> }]} /></Panel>
      <Panel title="رابطه‌ها" action={<Open label="افزودن رابطه" when={write}>{(close) => <RelationForm subject={id!} close={close} />}</Open>}>
        <Table rows={p.relations} empty="رابطه‌ای ثبت نشده است." dim={(r) => !!r.valid_to && new Date(r.valid_to) < new Date()} cols={[{ key: "relation_type", label: "نوع", show: (r) => t("relation", r.relation_type) },
          { key: "s", label: "از سوی", show: (r) => <EntityLink id={r.subject_entity_id} name={r.subject_entity_name} /> },
          { key: "o", label: "با", show: (r) => (r.object_entity_id ? <EntityLink id={r.object_entity_id} name={r.object_entity_name} /> : companyName(r.company_id)) },
          { key: "role_label", label: "نقش یا اختیار", show: (r) => r.role_label ?? (r.rights?.actions ?? []).map((a: string) => t("authority", a)).join("، ") }, { key: "relation_state", label: "وضعیت", show: (r) => (r.valid_to ? "پایان‌یافته" : r.relation_state === "suspended" ? <Tag tone="warn">معلق</Tag> : "جاری") },
          { key: "valid_from", label: "از", show: (r) => jdate(r.valid_from) }, { key: "valid_to", label: "تا", show: (r) => jdate(r.valid_to) },
          { key: "x", label: "", show: (r) => <span className="row tight"><RelationChange r={r} /><History path={`/relations/${r.id}`} /></span> }]} /></Panel>
      <Panel title="شاخه‌ها" action={<Open label="افزودن شاخه" when={write}>{(close) => <Form submit="ثبت شاخه" fields={[{ name: "label", label: "نام شاخه", required: true }]} onSubmit={add("/branches", { entity_id: id })(close)} />}</Open>}>
        <Table rows={p.branches} empty="شاخهٔ موازی ندارد." cols={[{ key: "label", label: "شاخه" }, { key: "company_id", label: "شرکت", show: (r) => companyName(r.company_id) }, { key: "valid_from", label: "از", show: (r) => jdate(r.valid_from) }]} /></Panel>
    </>}

    {tab === "potential" && <>
      <Panel title="پتانسیل در برابر کارکرد"><Compare rows={p.process ? p.used_capitals : p.comparison} named={!!p.process} /></Panel>
      {p.conflicts.length > 0 && <Panel title="مشاهده‌های ناهمخوان" note="هر دو مقدار نگه داشته می‌شود تا یک وضعیت پذیرفته با قاعدهٔ روشن ثبت شود."><Conflicts rows={p.conflicts} /></Panel>}
      <Panel title="وضعیت‌های پذیرفته" action={<Open label="ثبت وضعیت پذیرفته" when={can("approve")}>{(close) => <Form submit="ثبت وضعیت" fields={[
        { name: "state_kind", label: "نوع", type: "select", options: options("statekind", ["potential", "performance"]), required: true }, { name: "capability_id", label: "قابلیت", type: "capability", required: true },
        { name: "value_num", label: "مقدار", type: "number", required: true }, { name: "unit", label: "واحد" }, { name: "acceptance_rule", label: "قاعدهٔ پذیرش", required: true, hint: "چرا این مقدار پذیرفته شد" },
        { name: "observation_ids", label: "بر پایهٔ مشاهده‌ها", type: "checks", required: true, options: p.observations.filter((o: Row) => o.capability_id).map((o: Row) => ({ value: o.id, label: `${o.capability_name}: ${show(o.value)} ${o.unit ?? ""} (${o.source}، ${jdate(o.valid_from)})` })) },
        { name: "valid_from", label: "معتبر از", type: "date" }]} onSubmit={add("/capability-states", { subject_entity_id: id })(close)} />}</Open>}>
        <Table rows={p.states.filter((s: Row) => s.state_kind !== "vrio")} empty="هنوز وضعیتی پذیرفته نشده است." cols={[{ key: "capability_name", label: "قابلیت" }, { key: "state_kind", label: "نوع", show: (r) => t("statekind", r.state_kind) },
          { key: "value_num", label: "مقدار", show: (r) => `${num(r.value_num)} ${r.unit ?? ""}` }, { key: "acceptance_rule", label: "قاعدهٔ پذیرش" }, { key: "valid_from", label: "از", show: (r) => jdate(r.valid_from) },
          { key: "x", label: "", show: (r) => <VoidButton table="capability_state" row={r} /> }]} /></Panel>
      <Panel title="مشاهده‌ها" action={<Open label="ثبت مشاهده" when={can("analyse")}>{(close) => <Form submit="ثبت مشاهده" fields={observationFields} onSubmit={(v) => add("/observations", { subject_entity_id: id })(close)(claim(v))} />}</Open>}>
        <Table rows={p.observations} empty="مشاهده‌ای ثبت نشده است." cols={[{ key: "w", label: "چه چیزی", show: (r) => r.capability_name ?? t("attribute", r.attribute_key) },
          { key: "value", label: "مقدار", show: (r) => (r.value_state === "known" ? (r.purpose === "vrio" ? "VRIO" : `${show(r.value)} ${r.unit ?? ""}`) : <Tag tone="warn">نامعلوم</Tag>) }, { key: "method", label: "روش" }, { key: "source", label: "منبع" },
          { key: "reliability", label: "اعتبار", show: (r) => t("reliability", r.reliability) }, { key: "purpose", label: "منظور", show: (r) => t("purpose", r.purpose) }, { key: "valid_from", label: "تاریخ", show: (r) => jdate(r.valid_from) },
          { key: "x", label: "", show: (r) => <VoidButton table="observation" row={r} /> }]} /></Panel>
    </>}

    {tab === "flow" && <>
      <Panel title="حضور در اجراها"><Table rows={p.runs} empty="در هیچ اجرایی به کار نرفته است." cols={[{ key: "station", label: "ایستگاه", show: (r) => <Link to={`/runs/${r.run_id}`}>{r.station}</Link> },
        { key: "role", label: "نقش", show: (r) => t("role", r.role) }, { key: "quantity", label: "مقدار", show: (r) => `${num(r.quantity)} ${r.unit ?? ""}` },
        { key: "run_status", label: "وضعیت", show: (r) => t("run", r.run_status) }, { key: "started_at", label: "آغاز", show: (r) => jdate(r.started_at) }]} /></Panel>
      <Panel title="تبار" action={<Open label="ثبت تبار" when={write}>{(close) => <Form submit="ثبت تبار" fields={[{ name: "output_entity_id", label: "موجودیت پدیدآمده", type: "entity", required: true, hint: "این موجودیت منشأ آن است" },
        { name: "lineage_type", label: "نوع", type: "select", options: options("lineage"), required: true }, { name: "quantity", label: "مقدار", type: "number" }, { name: "unit", label: "واحد" }]} onSubmit={add("/lineage", { source_entity_id: id })(close)} />}</Open>}>
        <Table rows={p.lineage} empty="منشأ یا فرزندی ثبت نشده است." cols={[{ key: "a", label: "منشأ", show: (r) => <EntityLink id={r.source_entity_id} name={r.source_entity_name} /> },
          { key: "lineage_type", label: "نوع", show: (r) => t("lineage", r.lineage_type) }, { key: "b", label: "پدیدآمده", show: (r) => <EntityLink id={r.output_entity_id} name={r.output_entity_name} /> },
          { key: "x", label: "", show: (r) => <VoidButton table="lineage" row={r} /> }]} /></Panel>
    </>}

    {tab === "goods" && <Goods p={p} id={id!} proof={proof} write={write} />}
    {tab === "proof" && <Panel title="گواه‌ها" action={<Open label="افزودن گواه" when={write}>{(close) => <EvidenceForm extra={{ entity_id: id }} onDone={close} />}</Open>}>{proof(p.evidence)}</Panel>}
  </>;
}

function Goods({ p, id, proof, write }: { p: Row; id: string; proof: (r: Row[]) => React.ReactNode; write: boolean }) {
  const { company } = useSession();
  const act = useAct("ثبت شد");
  const [tab, setTab] = useState("card");
  const relate = (type: string, fields: Field[], child: boolean) => (close: () => void) => <Form submit="ثبت" fields={fields} onSubmit={async ({ other, ...v }) => {
    await act.mutateAsync({ path: "/relations", body: { ...v, relation_type: type, company_id: company, subject_entity_id: child ? other : id, object_entity_id: child ? id : other } }); close(); }} />;
  return <>
    <Tabs value={tab} onChange={setTab} tabs={[["card", "شناسنامه"], ["drawing", "نقشهٔ فنی"], ["route", "نقشهٔ فرآیند تأمین"], ["bom", "BOM"], ["cost", "بهای تمام‌شدهٔ ایستگاه"]]} />
    {tab === "card" && <Panel title="شناسنامه"><Table rows={p.attributes} empty="ویژگی‌ای ثبت نشده است. از زبانهٔ «شناسه» اضافه کنید." cols={[{ key: "attribute_key", label: "ویژگی", show: (r) => t("attribute", r.attribute_key) }, { key: "value", label: "مقدار", show: (r) => `${show(r.value)} ${r.unit ?? ""}` }]} /></Panel>}
    {tab === "drawing" && <Panel title="نقشهٔ فنی" action={<Open label="افزودن نقشه" when={write}>{(close) => <EvidenceForm extra={{ entity_id: id }} kinds={["drawing"]} onDone={close} />}</Open>}>{proof(p.evidence.filter((e: Row) => e.kind === "drawing"))}</Panel>}
    {tab === "route" && <Panel title="نقشهٔ فرآیند تأمین" action={<Open label="اتصال به فرآیند" when={write}>{relate("produced_by", [{ name: "other", label: "فرآیند یا OPC", type: "entity", kind: "process", required: true }], false)}</Open>}>
      <Table rows={p.product.routes} empty="به هیچ OPC یا ایستگاهی وصل نیست." cols={[{ key: "o", label: "فرآیند", show: (r) => <EntityLink id={r.object_entity_id} name={r.object_entity_name} /> }, { key: "valid_from", label: "از", show: (r) => jdate(r.valid_from) }]} /></Panel>}
    {tab === "bom" && <Panel title="اجزای BOM" action={<Open label="افزودن جزء" when={write}>{relate("bom_component", [{ name: "other", label: "جزء", type: "entity", kind: "capital", required: true }, { name: "quantity", label: "مقدار", type: "number", required: true }, { name: "unit", label: "واحد", required: true }], true)}</Open>}>
      <Table rows={p.product.bom} empty="جزئی ثبت نشده است. می‌توانید BOM را یک‌جا از فایل وارد کنید." cols={[{ key: "s", label: "جزء", show: (r) => <EntityLink id={r.subject_entity_id} name={r.subject_entity_name} /> }, { key: "q", label: "مقدار", show: (r) => `${num(r.quantity)} ${r.unit}` },
        { key: "x", label: "", show: (r) => <span className="row tight"><History path={`/relations/${r.id}`} /><VoidButton table="relation" row={r} /></span> }]} /></Panel>}
    {tab === "cost" && <Panel title="بهای تمام‌شدهٔ ریز ایستگاه" note="جمع ارزش ورودی‌ها و استهلاک در هر اجرای پایان‌یافته. تا همهٔ اقلام معلوم نباشد، عددی نشان داده نمی‌شود.">
      <Table rows={p.product.station_costs} empty="اجرای پایان‌یافته‌ای با این ستانده نیست." cols={[{ key: "station", label: "ایستگاه", show: (r) => <Link to={`/runs/${r.run_id}`}>{r.station}</Link> }, { key: "ended_at", label: "پایان", show: (r) => jdate(r.ended_at) },
        { key: "quantity", label: "تولید", show: (r) => `${num(r.quantity)} ${r.unit ?? ""}` }, { key: "cost", label: "بهای کل اجرا", end: true, show: (r) => (r.cost === null ? <Tag tone="warn">{num(r.unknown_items)} قلم نامعلوم</Tag> : <>{rial(r.cost)}{r.outputs > 1 && <span className="muted"> برای {num(r.outputs)} ستانده</span>}</>) }]} /></Panel>}
  </>;
}

export function Compare({ rows, named }: { rows: Row[]; named?: boolean }) {
  return <Table rows={rows} empty="تا پتانسیل یا کارکردی پذیرفته نشود، مقایسه‌ای نیست." cols={[
    ...(named ? [{ key: "e", label: "سرمایه", show: (r: Row) => <EntityLink id={r.entity_id} name={r.entity_name} /> }] : []), { key: "capability", label: "قابلیت" },
    { key: "potential", label: "پتانسیل", show: (r) => (r.potential === null ? "ثبت نشده" : `${num(r.potential)} ${r.potential_unit ?? ""}`) },
    { key: "performance", label: "کارکرد", show: (r) => (r.performance === null ? "ثبت نشده" : `${num(r.performance)} ${r.performance_unit ?? ""}`) },
    { key: "ratio", label: "نسبت", show: (r) => (r.ratio === null ? <span className="muted">قابل سنجش نیست</span> : <span className="meter"><i style={{ inlineSize: `${Math.min(100, r.ratio * 100)}%` }} />{percent(r.ratio)}</span>) }]} />;
}
export function Conflicts({ rows, named }: { rows: Row[]; named?: boolean }) {
  const side = (r: Row, s: string) => <>{show(r[`${s}_value`])} {r[`${s}_unit`]} <span className="muted">{r[`${s}_source`]}، {t("reliability", r[`${s}_reliability`])}</span></>;
  return <Table rows={rows} empty="مشاهدهٔ ناهمخوانی نیست." cols={[...(named ? [{ key: "e", label: "موجودیت", show: (r: Row) => <EntityLink id={r.subject_entity_id} name={r.subject_entity_name} /> }] : []),
    { key: "what", label: "چه چیزی" }, { key: "a", label: "مشاهدهٔ یک", show: (r) => side(r, "a") }, { key: "b", label: "مشاهدهٔ دو", show: (r) => side(r, "b") }, { key: "d", label: "تاریخ", show: (r) => jdate(r.a_at) },
    { key: "settled_by", label: "وضعیت", show: (r) => (r.settled_by ? <Tag tone="good">تعیین تکلیف شده</Tag> : <Tag tone="warn">باز</Tag>) }]} />;
}

/** A typed number is stored as a number, anything else as text; identifiers always stay text. */
const claim = (v: Row): Row => {
  const { custom_key, capability_mode, ...r } = v;
  if (custom_key) r.attribute_key = custom_key;
  if (r.value_type === "number") r.value = Number(r.value);
  delete r.value_type;
  return r;
};
const valueFields: Field[] = [
  { name: "value_state", label: "وضعیت مقدار", type: "select", options: options("state", ["known", "unknown"]), required: true, initial: "known" },
  { name: "value_type", label: "نوع مقدار", type: "select", options: [{ value: "number", label: "عدد" }, { value: "text", label: "متن" }], required: true, initial: "number", when: (v) => v.value_state === "known" },
];
const both: Field[] = [
  { name: "value", label: "مقدار", type: "number", required: true, when: (v) => v.value_state === "known" && v.value_type === "number" },
  { name: "value", label: "مقدار", required: true, when: (v) => v.value_state === "known" && v.value_type === "text" }];
const attributeFields: Field[] = [
  { name: "attribute_key", label: "ویژگی", type: "select", required: true, options: [...Object.entries(L.attribute).filter(([k]) => k !== "environment_modifier").map(([value, label]) => ({ value, label })), { value: "custom", label: "ویژگی دیگر" }] },
  { name: "custom_key", label: "نام ویژگی", required: true, when: (v) => v.attribute_key === "custom" },
  { name: "value_state", label: "وضعیت مقدار", type: "select", options: options("state"), required: true, initial: "known" },
  { name: "value_type", label: "نوع مقدار", type: "select", options: [{ value: "number", label: "عدد" }, { value: "text", label: "متن" }], required: true, initial: "text", when: (v) => v.value_state === "known" },
  ...both, { name: "unit", label: "واحد" },
  { name: "sensitivity", label: "محرمانگی", type: "select", initial: 0, options: [{ value: 0, label: "عمومی" }, { value: 1, label: "داخلی" }, { value: 2, label: "محرمانه" }, { value: 3, label: "بسیار محرمانه" }] },
  { name: "legal_basis", label: "مبنای قانونی نگهداری", required: true, when: (v) => v.sensitivity >= 2 }, { name: "valid_from", label: "معتبر از", type: "date" }, { name: "evidence_id", label: "گواه", type: "evidence" }];
const observationFields: Field[] = [
  { name: "capability_mode", label: "چه چیزی دیده شد", type: "select", options: [{ value: "capability", label: "یک قابلیت" }, { value: "attribute", label: "یک ویژگی" }], required: true, initial: "capability" },
  { name: "capability_id", label: "قابلیت", type: "capability", required: true, when: (v) => v.capability_mode === "capability" }, { name: "attribute_key", label: "ویژگی", required: true, when: (v) => v.capability_mode === "attribute" },
  ...valueFields, ...both, { name: "unit", label: "واحد" }, { name: "method", label: "روش سنجش", required: true }, { name: "source", label: "منبع", required: true },
  { name: "reliability", label: "اعتبار", type: "select", options: options("reliability"), required: true }, { name: "purpose", label: "منظور", type: "select", options: options("purpose", ["measurement", "valuation"]), initial: "measurement" },
  { name: "valid_from", label: "زمان مشاهده", type: "date" }, { name: "evidence_id", label: "گواه", type: "evidence" }];

function RelationForm({ subject, close }: { subject: string; close: () => void }) {
  const { company, me, can } = useSession();
  const act = useAct("رابطه ثبت شد");
  const types = Object.keys(L.relation).filter((k) => k !== "authority_grant" || can("admin"));
  return <Form submit="ثبت رابطه" fields={[{ name: "relation_type", label: "نوع", type: "select", options: options("relation", types), required: true },
    { name: "object_entity_id", label: "با کدام موجودیت", type: "entity", hint: "خالی: با شرکتی که بالای صفحه انتخاب شده است", when: (v) => v.relation_type !== "authority_grant" },
    { name: "actions", label: "اختیار دربارهٔ", type: "checks", options: options("authority", ["*", ...(me.authority_actions as string[])]), required: true, when: (v) => v.relation_type === "authority_grant" },
    { name: "role_label", label: "نقش یا سمت" }, { name: "quantity", label: "مقدار", type: "number", when: (v) => v.relation_type === "bom_component" }, { name: "unit", label: "واحد", when: (v) => v.relation_type === "bom_component" },
    { name: "valid_from", label: "از تاریخ", type: "date" }, { name: "valid_to", label: "تا پایان روز", type: "until" }, { name: "evidence_id", label: "گواه", type: "evidence" }]}
    onSubmit={async ({ actions, ...v }) => { await act.mutateAsync({ path: "/relations", body: { ...v, ...(actions ? { rights: { actions } } : {}), subject_entity_id: subject, company_id: company } }); close(); }} />;
}
function RelationChange({ r }: { r: Row }) {
  const { can } = useSession();
  const act = useAct("تغییر رابطه ثبت شد");
  const actions = [{ value: "end", label: "پایان" }, r.relation_state === "suspended" ? { value: "resume", label: "ازسرگیری" } : { value: "suspend", label: "تعلیق" }, { value: "transform", label: "تغییر نقش" }];
  return <Open label="تغییر" title="تغییر رابطه" when={can(r.relation_type === "authority_grant" ? "admin" : "register", r.company_id) && !r.valid_to}>{(close) => <>
    <p className="note">رابطه پاک نمی‌شود؛ تغییر و دلیل آن کنار سابقه ثبت می‌شود.</p>
    <Form submit="ثبت تغییر" fields={[{ name: "action", label: "چه تغییری", type: "select", options: actions, required: true }, { name: "effective_at", label: "از چه زمانی", type: "date", required: true },
      { name: "role_label", label: "نقش تازه", required: true, when: (v) => v.action === "transform" }, { name: "reason", label: "دلیل", type: "area", required: true }]}
      onSubmit={async (v) => { await act.mutateAsync({ path: `/relations/${r.id}/changes`, body: { ...v, expected_version: r.version } }); close(); }} /></>}</Open>;
}
