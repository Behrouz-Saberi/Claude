import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call, useAct, useGet, type Page, type Row } from "../api";
import { jdate, jdatetime, num } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { Amount, Box, EntityLink, Form, Head, History, Load, Open, Pager, Panel, Table, Tag, VoidButton, type Field } from "../ui";

const runFields = (r?: Row): Field[] => [
  { name: "run_status", label: "وضعیت", type: "select", options: options("run", r ? undefined : ["planned", "running", "done"]), required: true, initial: r?.run_status ?? "planned" },
  { name: "started_at", label: "آغاز", type: "date", required: true, hint: "ساعت را هم می‌توانید بنویسید: ۱۴۰۵/۰۹/۳۰ ۰۸:۰۰", initial: r?.started_at ? jdatetime(r.started_at) : undefined, when: (v) => v.run_status === "running" || v.run_status === "done" },
  { name: "ended_at", label: "پایان", type: "date", required: true, initial: r?.ended_at ? jdatetime(r.ended_at) : undefined, when: (v) => v.run_status === "done" },
  { name: "note", label: "توضیح", type: "area", initial: r?.note }];

export function NewRun({ close, caseId }: { close: () => void; caseId?: string }) {
  const { company } = useSession();
  const go = useNavigate();
  const act = useAct("اجرا ثبت شد");
  return <Form submit="ثبت اجرا" fields={[{ name: "process_def_id", label: "ایستگاه", type: "process", kind: "station", required: true }, ...runFields()]}
    onSubmit={async (v) => { const r = await act.mutateAsync({ path: "/runs", body: { ...v, company_id: company, value_case_id: caseId } }); close(); go(`/runs/${r.id}`); }} />;
}

export const RunTable = ({ rows }: { rows: Row[] }) => <Table caption="اجراها" rows={rows} empty="اجرایی ثبت نشده است." cols={[
  { key: "station", label: "ایستگاه", show: (r) => <Link to={`/runs/${r.id}`}>{r.station ?? "بی‌نام"}</Link> }, { key: "box_type", label: "بسته", show: (r) => r.box_type && <Box type={r.box_type} /> },
  { key: "run_status", label: "وضعیت", show: (r) => t("run", r.run_status) }, { key: "started_at", label: "آغاز", show: (r) => jdatetime(r.started_at) }, { key: "ended_at", label: "پایان", show: (r) => jdatetime(r.ended_at) }]} />;

export default function Runs() {
  const { can } = useSession();
  const [status, setStatus] = useState("");
  const [doc, setDoc] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useGet<Page>("/runs", { run_status: status, limit: 50, offset });
  const docs = useGet<Page>(doc ? "/participations" : null, { document_kind: doc, limit: 200 });
  return <>
    <Head title="اجراها" note="هر اجرا روی یک ایستگاه است و با همان نسخهٔ تعریفی می‌ماند که با آن ثبت شده."><Open label="ثبت اجرا" primary when={can("register")}>{(close) => <NewRun close={close} />}</Open></Head>
    <div className="filters"><label>وضعیت<select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">همه</option>{options("run").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label></div>
    <Load q={q}><RunTable rows={q.data?.items ?? []} /><Pager total={q.data?.total ?? 0} limit={50} offset={offset} onChange={setOffset} /></Load>
    <Panel title="رسیدها و حواله‌ها" action={<label className="inline">نوع سند <select value={doc} onChange={(e) => setDoc(e.target.value)}><option value="">انتخاب کنید</option>{options("doc").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>}>
      {doc && <Load q={docs}><Table rows={docs.data?.items ?? []} cols={[{ key: "document_no", label: "شماره", show: (r) => <Link to={`/runs/${r.run_id}`}>{r.document_no ?? "بی‌شماره"}</Link> }, { key: "role", label: "نقش", show: (r) => t("role", r.role) },
        { key: "quantity", label: "مقدار", show: (r) => `${num(r.quantity)} ${r.unit ?? ""}` }, { key: "tx_at", label: "تاریخ ثبت", show: (r) => jdate(r.tx_at) }]} /></Load>}</Panel>
  </>;
}

export function RunPage() {
  const { id } = useParams();
  const { can } = useSession();
  const q = useGet(`/runs/${id}`);
  const past = useGet<Page>("/change-requests", { kind: "intervention", target_id: id }, true);
  const act = useAct("ثبت شد");
  const r = q.data;
  if (!r) return <Load q={q}>{null}</Load>;
  const write = can("register", r.company_id);
  const price = (p?: Row): Field[] => [
    { name: "quantity", label: "مقدار", type: "number", initial: p?.quantity ?? undefined }, { name: "unit", label: "واحد", initial: p?.unit },
    { name: "value_state", label: "ارزش", type: "select", options: options("state"), initial: p?.value_state ?? "unknown", required: true }, { name: "value_amount", label: "ارزش به ریال", type: "money", required: true, initial: p?.value_amount ?? undefined, when: (v) => v.value_state === "known" },
    { name: "depreciation_state", label: "استهلاک", type: "select", options: options("state"), initial: p?.depreciation_state ?? "not_applicable", required: true }, { name: "depreciation_amount", label: "استهلاک به ریال", type: "money", required: true, initial: p?.depreciation_amount ?? undefined, when: (v) => v.depreciation_state === "known" }];
  return <>
    <Head title={`اجرای ${r.process_def.name}`} note={<><Box type={r.process_def.box_type} /> {t("run", r.run_status)}، تعریف نسخهٔ {num(r.process_def_version)}، {jdatetime(r.started_at)} تا {jdatetime(r.ended_at)}</>}>
      <Open label="تغییر وضعیت" when={write}>{(close) => <Form submit="ثبت نسخهٔ تازه" fields={runFields(r)} onSubmit={async (v) => { await act.mutateAsync({ path: `/runs/${id}/versions`, body: { ...v, expected_version: r.version } }); close(); }} />}</Open>
      {r.value_case_id && <Link className="button" to={`/cases/${r.value_case_id}`}>پرونده</Link>}<History path={`/runs/${id}`} /><VoidButton table="process_run" row={r} /></Head>
    {r.note && <p>{r.note}</p>}
    <Panel title="اقلام اجرا" note="هر چه مبلغش معلوم نیست «نامعلوم» بماند؛ صفر یعنی واقعاً بی‌هزینه." action={<Open label="افزودن قلم" when={write} primary>{(close) => <Form submit="افزودن قلم" fields={[
      { name: "entity_id", label: "موجودیت", type: "entity", kind: "capital", required: true }, { name: "role", label: "نقش", type: "select", options: options("role"), required: true },
      { name: "document_kind", label: "سند", type: "select", options: options("doc"), when: (v) => v.role === "input" || v.role === "output" }, { name: "document_no", label: "شمارهٔ سند", when: (v) => !!v.document_kind }, ...price()]}
      onSubmit={async (v) => { await act.mutateAsync({ path: `/runs/${id}/participations`, body: v }); close(); }} />}</Open>}>
      <Table rows={r.participations} empty="هنوز قلمی ثبت نشده است." cols={[{ key: "e", label: "موجودیت", show: (p) => <EntityLink id={p.entity_id} name={p.entity_name} /> }, { key: "role", label: "نقش", show: (p) => t("role", p.role) },
        { key: "d", label: "سند", show: (p) => (p.document_kind ? `${t("doc", p.document_kind)} ${p.document_no ?? ""}` : "—") }, { key: "q", label: "مقدار", show: (p) => `${num(p.quantity)} ${p.unit ?? ""}` },
        { key: "v", label: "ارزش", end: true, show: (p) => <Amount v={p.value_amount} state={p.value_state} /> }, { key: "w", label: "استهلاک", end: true, show: (p) => <Amount v={p.depreciation_amount} state={p.depreciation_state} /> },
        { key: "a", label: "پذیرش", show: (p) => p.role === "output" && (p.accepted === null ? can("approve", p.company_id) ? <span className="row tight">{[true, false].map((accepted) => <button key={String(accepted)} onClick={() => act.mutate({ path: `/participations/${p.id}/acceptance`, body: { expected_version: p.version, accepted } })}>{accepted ? "پذیرش" : "رد"}</button>)}</span> : <Tag tone="warn">در انتظار</Tag> : <Tag tone={p.accepted ? "good" : "bad"}>{p.accepted ? "پذیرفته" : "ردشده"}</Tag>) },
        { key: "x", label: "", show: (p) => <span className="row tight"><Open label="اصلاح" when={write}>{(close) => <Form submit="ثبت نسخهٔ تازه" fields={price(p)} onSubmit={async (v) => { await act.mutateAsync({ path: `/participations/${p.id}/versions`, body: { ...v, expected_version: p.version } }); close(); }} />}</Open><VoidButton table="participation" row={p} /></span> }]} />
    </Panel>
    <Panel title="مداخله‌ها" action={<Intervene table="process_run" id={id!} />}><Load q={past}><InterventionTable rows={past.data?.items ?? []} /></Load></Panel>
  </>;
}

export function Intervene({ table, id }: { table: string; id: string }) {
  const { past } = useSession();
  const act = useAct("مداخله ثبت شد");
  return <Open label="ثبت مداخله" when={!past}>{(close) => <Form submit="ثبت مداخله" fields={[
    { name: "intervention_type", label: "نوع", type: "select", options: [{ value: "process", label: "پراسسی (پیش‌بینی‌پذیر)" }, { value: "project", label: "پراجکتی (پیش‌بینی‌ناپذیر)" }], required: true },
    { name: "intervention_depth", label: "سطح", type: "select", options: options("depth").map((o) => ({ ...o, value: Number(o.value) })), required: true }, { name: "decided_at", label: "زمان تصمیم", type: "date", hint: "خالی: اکنون" },
    { name: "reason", label: "دلیل", type: "area", required: true }, { name: "evidence_id", label: "گواه", type: "evidence" }]}
    onSubmit={async (v) => { await act.mutateAsync({ path: "/interventions", body: { ...v, target_table: table, target_id: id } }); close(); }} />}</Open>;
}
export function InterventionTable({ rows }: { rows: Row[] }) {
  const { past } = useSession();
  const act = useAct("به نقطهٔ کنترل تبدیل شد");
  return <Table rows={rows} empty="مداخله‌ای ثبت نشده است." cols={[{ key: "valid_from", label: "زمان", show: (r) => jdate(r.valid_from) }, { key: "t", label: "نوع", show: (r) => t("intervention", r.intervention_type) },
    { key: "d", label: "سطح", show: (r) => t("depth", r.intervention_depth) }, { key: "reason", label: "دلیل" }, { key: "requested_by_name", label: "تصمیم‌گیرنده" },
    { key: "x", label: "", show: (r) => r.converted_to_process_def_id ? <Tag tone="good">تبدیل‌شده به کنترل</Tag> : r.intervention_type === "project" && <Open label="تبدیل به کنترل" when={!past}>{(close) => <><p className="note">برچسب «پراجکتی» این مداخله در سابقه می‌ماند.</p>
      <Form submit="تبدیل به کنترل" fields={[{ name: "process_def_id", label: "فرآیند", type: "process", required: true }, { name: "name", label: "نام نقطهٔ کنترل", required: true }, { name: "note", label: "توضیح", type: "area" }]}
        onSubmit={async (v) => {
          const d = await call("GET", `/process-defs/${v.process_def_id}`);
          await act.mutateAsync({ path: `/interventions/${r.id}/convert`, body: { expected_version: r.version, process_def_id: v.process_def_id, process_def_expected_version: d.version, control_point: { name: v.name, note: v.note } } });
          close();
        }} /></>}</Open> }]} />;
}
