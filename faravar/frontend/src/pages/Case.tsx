import { useState } from "react";
import { Link, useParams } from "react-router";
import { useAct, useGet, type Page, type Row } from "../api";
import { jdate, num, rial } from "../format";
import { options, STEPS, t } from "../labels";
import { useSession } from "../session";
import { Amount, EntityLink, EvidenceForm, Form, Head, History, Load, Open, Panel, Problem, Table, Tabs, Tag, VoidButton } from "../ui";
import { NewRun, RunTable } from "./Runs";

export default function Case() {
  const { id } = useParams();
  const { can, past, companyName } = useSession();
  const [tab, setTab] = useState("plan");
  const q = useGet(`/value-cases/${id}`);
  const act = useAct("ثبت شد");
  const step = useAct("یک گام جلو رفت");
  const c = q.data;
  if (!c) return <Load q={q}>{null}</Load>;
  const arrangement = c.case_kind === "arrangement";
  const names = arrangement ? [1, 2, 3, 4, 5].map((n) => `مرحلهٔ ${num(n)}`) : STEPS;
  const at = arrangement ? c.lifecycle_stage : c.workflow_step;
  const write = can("register", c.company_id);
  const version = (body: Row, close: () => void) => act.mutateAsync({ path: `/value-cases/${id}/versions`, body: { ...body, expected_version: c.version } }).then(close);
  return <>
    <Head title={c.title} note={<>{arrangement ? "آرایش" : "پروندهٔ ارزش"}، {companyName(c.company_id)}</>}>
      {at < names.length && !past && <button className="primary" disabled={step.isPending} onClick={() => step.mutate({ path: `/value-cases/${id}/advance`, body: { expected_version: c.version } })}>رفتن به «{names[at]}»</button>}
      <Open label="ویرایش" when={write}>{(close) => <Form submit="ثبت نسخهٔ تازه" fields={[{ name: "title", label: "عنوان", required: true, initial: c.title }, { name: "description", label: "شرح", type: "area", initial: c.description }, { name: "expected_nva", label: "ارزش خالص مورد انتظار (ریال)", type: "money", initial: c.expected_nva ?? undefined },
        ...(arrangement ? options("dimension").map((d) => ({ name: `d_${d.value}`, label: d.label, initial: c.dimensions[d.value] ?? undefined })) : [])]}
        onSubmit={({ title, description, expected_nva, ...d }) => version({ title, description, expected_nva, ...(arrangement ? { dimensions: Object.fromEntries(Object.entries(d).map(([k, v]) => [k.slice(2), v])) } : {}) }, close)} />}</Open>
      <History path={`/value-cases/${id}`} /><VoidButton table="value_case" row={c} /></Head>
    <ol className="steps" aria-label="گام‌ها">{names.map((n, i) => <li key={n} className={i + 1 < at ? "past-step" : i + 1 === at ? "now" : ""} aria-current={i + 1 === at ? "step" : undefined}><b>{num(i + 1)}</b>{n}</li>)}</ol>
    {arrangement && <p className="muted">نام پنج مرحله در RFP نیامده است و نیاز به تصمیم کارفرما دارد.</p>}
    {step.error && <Problem error={step.error} />}
    {c.description && <p className="prose">{c.description}</p>}
    <Tabs value={tab} onChange={setTab} tabs={[["plan", "تخصیص، طرح و اجرا"], ["value", "ارزش خالص"], ["effects", "اثر و پاداش"], ["swot", "SWOT"], ...(arrangement ? [["bsc", "اهداف و ابعاد"] as [string, string]] : []), ["lessons", "گواه و درس‌آموخته"]]} />
    {tab === "plan" && <Plan c={c} write={write} />}
    {tab === "value" && <Nva id={id!} expected={c.expected_nva} />}
    {tab === "effects" && <Effects c={c} />}
    {tab === "swot" && <Swot c={c} />}
    {tab === "bsc" && <Goals c={c} write={write} save={version} />}
    {tab === "lessons" && <Lessons c={c} write={write} />}
  </>;
}

const PLAN: Row = { matched: "good", under: "warn", over: "warn", not_started: "plain", unknown: "warn", unit_mismatch: "bad" };
function Plan({ c, write }: { c: Row; write: boolean }) {
  const act = useAct("سرمایه تخصیص یافت");
  const alloc = useGet<Page>("/allocations", { value_case_id: c.id }, true);
  const plan = useGet("/reports/arrangement-plan-vs-actual", { value_case: c.id }, true);
  const runs = useGet<Page>("/runs", { value_case_id: c.id });
  const short = alloc.data?.items.filter((a) => a.capacity.status === "conflict") ?? [];
  return <>
    {short.length > 0 && <div className="problem" role="alert"><b>تداخل ظرفیت</b><ul>{short.map((a) => <li key={a.id}>{a.entity_name}: اوج بار {num(a.capacity.peak)} در برابر پتانسیل {num(a.capacity.potential)} {a.capacity.unit}</li>)}</ul></div>}
    <Panel title="سرمایه‌های تخصیص‌یافته" action={<Open label="تخصیص سرمایه" when={write}>{(close) => <Form submit="تخصیص سرمایه" fields={[{ name: "entity_id", label: "سرمایه", type: "entity", kind: "capital", required: true }, { name: "process_entity_id", label: "در فرآیند", type: "entity", kind: "process", required: true },
      { name: "capability_id", label: "قابلیت", type: "capability", hint: "برای سنجش ظرفیت لازم است" }, { name: "planned_quantity", label: "مقدار طرح", type: "number" }, { name: "unit", label: "واحد" }, { name: "valid_from", label: "از", type: "date" }, { name: "valid_to", label: "تا پایان روز", type: "until" },
      { name: "is_external", label: "برون‌سپاری به تأمین‌کننده یا شریک", type: "check" }]} onSubmit={async (v) => { await act.mutateAsync({ path: "/allocations", body: { ...v, value_case_id: c.id } }); close(); }} />}</Open>}>
      <Load q={alloc}><Table rows={alloc.data?.items ?? []} empty="سرمایه‌ای تخصیص نیافته است." cols={[{ key: "e", label: "سرمایه", show: (r) => <><EntityLink id={r.entity_id} name={r.entity_name} /> {r.is_external && <Tag tone="info">برون‌سپاری</Tag>}</> }, { key: "p", label: "فرآیند", show: (r) => <EntityLink id={r.process_entity_id} name={r.process_entity_name} /> },
        { key: "q", label: "مقدار طرح", show: (r) => (r.planned_quantity === null ? "—" : `${num(r.planned_quantity)} ${r.unit ?? ""}`) }, { key: "d", label: "بازه", show: (r) => `${jdate(r.valid_from)} تا ${r.valid_to ? jdate(r.valid_to) : "نامحدود"}` },
        { key: "c", label: "ظرفیت", show: (r) => <span title={r.capacity.reason ?? ""}><Tag tone={r.capacity.status === "ok" ? "good" : r.capacity.status === "conflict" ? "bad" : "warn"}>{t("capacity", r.capacity.status)}</Tag></span> }, { key: "x", label: "", show: (r) => <VoidButton table="allocation" row={r} /> }]} /></Load></Panel>
    <Panel title="طرح در برابر اجرا"><Load q={plan}><Table rows={(plan.data?.rows ?? []).map((r: Row) => ({ ...r, id: r.allocation_id }))} empty="طرحی برای مقایسه نیست." cols={[{ key: "entity", label: "سرمایه" }, { key: "process", label: "فرآیند" }, { key: "planned", label: "طرح", show: (r) => `${num(r.planned)} ${r.unit ?? ""}` }, { key: "actual", label: "اجرا", show: (r) => num(r.actual) },
      { key: "s", label: "وضعیت", show: (r) => <Tag tone={PLAN[r.status]}>{t("plan", r.status)}</Tag> }]} />
      {plan.data?.unplanned.length > 0 && <p>بیرون از طرح به کار رفته: {plan.data!.unplanned.map((u: Row) => `${u.entity_name} در ${u.station}`).join("، ")}</p>}</Load></Panel>
    <Panel title="اجراها" action={<Open label="ثبت اجرا" when={write}>{(close) => <NewRun close={close} caseId={c.id} />}</Open>}><Load q={runs}><RunTable rows={runs.data?.items ?? []} /></Load></Panel>
  </>;
}

/** The formula itself is the picture: what came out against what went in. */
export function Nva({ id, expected }: { id: string; expected?: number | null }) {
  const q = useGet("/reports/nva", { value_case: id });
  const r = q.data;
  return <Load q={q}>{r && <Panel title="ارزش خالص (NVA)" note="(ستاندهٔ پذیرفته + خودافزایی فرآیند) منهای (ورودی + استهلاک)">
    <div className="nva">
      <div><span>ستاندهٔ پذیرفته</span><b>{rial(r.v_out)}</b></div><i>+</i><div><span>خودافزایی</span><b>{rial(r.gain)}</b></div><i>−</i>
      <div><span>ورودی</span><b>{rial(r.v_in)}</b></div><i>−</i><div><span>استهلاک</span><b>{rial(r.depreciation)}</b></div><i>=</i>
      <div className="sum"><span>ارزش خالص</span><b>{r.complete ? rial(r.nva) : "ناقص"}</b></div>
    </div>
    {expected != null && <p>مورد انتظار: {rial(expected)}</p>}
    {!r.runs && <p className="note">تا اجرایی پایان نیابد، ارزش خالص محاسبه نمی‌شود.</p>}
    {!!r.runs && !r.value_creating && <p className="note">این پرونده هنوز ستاندهٔ پذیرفته‌ای از بستهٔ فرآوری ندارد؛ زنجیرهٔ پیوندی به‌تنهایی ارزش نهایی نمی‌سازد.</p>}
    {(r.unknown.length > 0 || r.pending_acceptance.length > 0) && <div className="note"><b>برای کامل شدن محاسبه</b><ul>
      {r.unknown.map((u: Row, i: number) => <li key={i}>{u.what} «{u.name}» نامعلوم است. {u.run_id && <Link to={`/runs/${u.run_id}`}>تکمیل در اجرا</Link>}</li>)}
      {r.pending_acceptance.map((u: Row) => <li key={u.id}>ستاندهٔ «{u.name}» در انتظار پذیرش است. <Link to={`/runs/${u.run_id}`}>رفتن به اجرا</Link></li>)}</ul></div>}
  </Panel>}</Load>;
}

function Effects({ c }: { c: Row }) {
  const { can, past } = useSession();
  const act = useAct("ثبت شد");
  const q = useGet<Page>("/effects", { value_case_id: c.id, limit: 300 });
  const rewards = useGet<Page>("/rewards", { value_case_id: c.id }, true);
  const rows = q.data?.items.filter((e) => !e.swot_quadrant) ?? [];
  const accepted = rows.filter((e) => e.acceptance_status === "accepted");
  return <>
    <Panel title="اثرها" note="هر «مرز اثر» در گروه فقط یک بار شمرده می‌شود." action={<Open label="ثبت اثر" when={can("analyse", c.company_id)}>{(close) => <Form submit="ثبت اثر" fields={[{ name: "title", label: "عنوان", required: true }, { name: "effect_kind", label: "نوع", type: "select", options: options("effect", ["value_created", "process_gain", "shortfall_cost"]), required: true },
      { name: "value_concept", label: "مفهوم ارزش", type: "select", options: options("concept") }, { name: "amount", label: "مبلغ به ریال", type: "money", hint: "خالی: نامعلوم" }, { name: "origin", label: "خاستگاه", type: "select", options: [{ value: "internal", label: "درون هلدینگ" }, { value: "external", label: "بیرونی" }], initial: "internal" }]}
      onSubmit={async (v) => { await act.mutateAsync({ path: "/effects", body: { ...v, value_case_id: c.id, company_id: c.company_id } }); close(); }} />}</Open>}>
      <Load q={q}><Table rows={rows} empty="اثری ثبت نشده است." cols={[{ key: "title", label: "عنوان" }, { key: "k", label: "نوع", show: (r) => t("effect", r.effect_kind) }, { key: "a", label: "مبلغ", end: true, show: (r) => <Amount v={r.amount} /> }, { key: "boundary_key", label: "مرز اثر" },
        { key: "s", label: "وضعیت", show: (r) => <Tag tone={r.acceptance_status === "accepted" ? "good" : r.acceptance_status === "rejected" ? "bad" : "warn"}>{t("acceptance", r.acceptance_status)}</Tag> },
        { key: "x", label: "", show: (r) => <span className="row tight">{r.acceptance_status === "claimed" && <Decide e={r} />}<VoidButton table="effect" row={r} /></span> }]} /></Load></Panel>
    <Panel title="پاداش" note="پاداش فقط بر پایهٔ اثر پذیرفته و برای شخص دیگر ثبت می‌شود. مقدار کوین تا تعیین قاعدهٔ هلدینگ دستی است." action={<Open label="ثبت پاداش" when={!past && can("approve", c.company_id) && accepted.length > 0}>{(close) => <Form submit="ثبت پاداش" fields={[{ name: "effect_id", label: "برای اثر", type: "select", options: accepted.map((e) => ({ value: e.id, label: e.title })), required: true },
      { name: "recipient_entity_id", label: "گیرنده", type: "entity", kind: "capital", required: true, hint: "شخص یا تیم انسانی" }, { name: "coin_amount", label: "مقدار کوین ایمنزی", type: "number", required: true }, { name: "basis", label: "مبنا", type: "area", required: true }]}
      onSubmit={async (v) => { await act.mutateAsync({ path: "/rewards", body: { ...v, value_case_id: c.id } }); close(); }} />}</Open>}>
      <Load q={rewards}><Table rows={rewards.data?.items ?? []} empty="پاداشی ثبت نشده است." cols={[{ key: "r", label: "گیرنده", show: (r) => <EntityLink id={r.recipient_entity_id} name={r.recipient_entity_name} /> }, { key: "coin_amount", label: "کوین", show: (r) => num(r.coin_amount) }, { key: "basis", label: "مبنا" }, { key: "tx_at", label: "تاریخ", show: (r) => jdate(r.tx_at) }, { key: "x", label: "", show: (r) => <VoidButton table="reward_record" row={r} /> }]} /></Load></Panel>
  </>;
}
function Decide({ e }: { e: Row }) {
  const { can } = useSession();
  const act = useAct("تصمیم ثبت شد");
  const yes = (v: Row) => v.accept === "yes";
  return <Open label="تصمیم" title={`تصمیم دربارهٔ «${e.title}»`} when={can("approve", e.company_id)}>{(close) => <Form submit="ثبت تصمیم" fields={[{ name: "accept", label: "تصمیم", type: "select", options: [{ value: "yes", label: "پذیرش" }, { value: "no", label: "رد" }], required: true },
    { name: "beneficiary_entity_id", label: "ذی‌نفع", type: "entity", required: true, when: yes }, { name: "baseline_from", label: "دورهٔ مبنا از", type: "date", required: true, when: yes }, { name: "baseline_to", label: "دورهٔ مبنا تا پایان روز", type: "until", required: true, when: yes },
    { name: "boundary_key", label: "مرز اثر", required: true, when: yes, hint: "نامی یکسان برای یک اثر در همهٔ شرکت‌ها، تا دوبار شمرده نشود" }, { name: "evidence_id", label: "گواه", type: "evidence", required: true, when: yes, hint: "گواه را از پیش در زبانهٔ «گواه و درس‌آموخته» یا شناسنامه ثبت کنید" }, { name: "reason", label: "دلیل", type: "area", required: true }]}
    onSubmit={async ({ accept, ...v }) => { await act.mutateAsync({ path: `/effects/${e.id}/decision`, body: { ...v, accept: accept === "yes", expected_version: e.version } }); close(); }} />}</Open>;
}

function Swot({ c }: { c: Row }) {
  const { can } = useSession();
  const act = useAct("به SWOT افزوده شد");
  const q = useGet("/analysis/swot", { value_case: c.id }, true);
  return <Panel title="SWOT" action={<Open label="افزودن مورد" when={can("analyse", c.company_id)}>{(close) => <Form submit="افزودن مورد" fields={[{ name: "quadrant", label: "خانه", type: "select", options: options("swot"), required: true }, { name: "title", label: "شرح", required: true }]}
    onSubmit={async (v) => { await act.mutateAsync({ path: "/analysis/swot", body: { value_case_id: c.id, items: [v] } }); close(); }} />}</Open>}>
    <Load q={q}><div className="swot">{["S", "W", "O", "T"].map((k) => <section key={k}><h3>{t("swot", k)}</h3><ul>{q.data?.[k].map((e: Row) => <li key={e.id}>{e.title}</li>)}</ul>{!q.data?.[k].length && <p className="muted">موردی نیست</p>}</section>)}</div></Load></Panel>;
}

function Goals({ c, write, save }: { c: Row; write: boolean; save: (b: Row, close: () => void) => Promise<void> }) {
  const views = ["financial", "customer", "process", "learning"];
  return <>
    <Panel title="ابعاد هشت‌گانه"><dl className="facts">{options("dimension").map((d) => <div key={d.value}><dt>{d.label}</dt><dd>{c.dimensions[d.value] || "—"}</dd></div>)}</dl></Panel>
    <Panel title="اهداف در چهار منظر" action={<Open label="افزودن هدف" when={write}>{(close) => <Form submit="افزودن هدف" fields={[{ name: "view", label: "منظر", type: "select", options: options("bsc"), required: true }, { name: "title", label: "عنوان هدف", required: true },
      { name: "metric", label: "سنجه", type: "select", options: options("metric"), required: true, initial: "manual" }, { name: "target", label: "مقدار هدف", type: "number", required: true }, { name: "actual", label: "مقدار کنونی", type: "number", when: (v) => v.metric === "manual" }, { name: "unit", label: "واحد", when: (v) => v.metric === "manual" },
      { name: "direction", label: "جهت خوب", type: "select", options: [{ value: "up", label: "بیشتر بهتر" }, { value: "down", label: "کمتر بهتر" }], initial: "up" }]}
      onSubmit={({ view, ...g }) => save({ bsc: { ...c.bsc, [view]: [...(c.bsc[view] ?? []), g] } }, close)} />}</Open>}>
      <Table rows={views.flatMap((v) => (c.bsc[v] ?? []).map((g: Row, i: number) => ({ ...g, view: v, i, id: `${v}${i}` })))} empty="هدفی ثبت نشده است." cols={[{ key: "view", label: "منظر", show: (r) => t("bsc", r.view) }, { key: "title", label: "هدف" }, { key: "metric", label: "سنجه", show: (r) => t("metric", r.metric) }, { key: "target", label: "مقدار هدف", show: (r) => num(r.target) }, { key: "actual", label: "کنونی", show: (r) => (r.metric === "manual" ? num(r.actual) : "خودکار") },
        { key: "x", label: "", show: (r) => write && r.metric === "manual" && <Open label="مقدار کنونی">{(close) => <Form submit="ثبت مقدار" fields={[{ name: "actual", label: "مقدار کنونی", type: "number", required: true }]} onSubmit={({ actual }) => save({ bsc: { ...c.bsc, [r.view]: c.bsc[r.view].map((g: Row, i: number) => (i === r.i ? { ...g, actual } : g)) } }, close)} />}</Open> }]} /></Panel>
  </>;
}

function Lessons({ c, write }: { c: Row; write: boolean }) {
  const q = useGet<Page>("/evidence", { value_case_id: c.id, limit: 500 });
  return <Panel title="درس‌آموخته‌ها و گواه‌ها" action={<Open label="افزودن" when={write}>{(close) => <EvidenceForm extra={{ value_case_id: c.id }} kinds={["lesson", "document", "measurement", "photo"]} onDone={close} />}</Open>}>
    <Load q={q}><Table rows={q.data?.items ?? []} empty="درسی ثبت نشده است." cols={[{ key: "title", label: "عنوان" }, { key: "kind", label: "نوع", show: (r) => t("evidence", r.kind) }, { key: "description", label: "شرح" }, { key: "f", label: "فایل", show: (r) => (r.sha256 ? <a href={`/api/v1/evidence/${r.id}/file`}>{r.file_name}</a> : "—") }]} /></Load></Panel>;
}
