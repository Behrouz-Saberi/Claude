import { useSearchParams } from "react-router";
import { useAct, useGet, type Page, type Row } from "../api";
import { jdate, num } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { EntityLink, Form, Head, Load, Open, Panel, Table, Tabs, Tag, VoidButton, type Field } from "../ui";
import { Conflicts } from "./Entity";

const proof: Field[] = [{ name: "method", label: "روش سنجش", required: true }, { name: "source", label: "منبع", required: true }, { name: "reliability", label: "اعتبار", type: "select", options: options("reliability"), required: true }];

export default function Analysis() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "pestel";
  return <>
    <Head title="محیط و قابلیت" />
    <Tabs value={tab} onChange={(v) => setParams({ tab: v })} tabs={[["pestel", "PESTEL"], ["vrio", "VRIO"], ["capabilities", "قابلیت‌ها"], ["conflicts", "مشاهده‌های ناهمخوان"]]} />
    {tab === "pestel" && <Pestel />}{tab === "vrio" && <Vrio />}{tab === "capabilities" && <Capabilities />}{tab === "conflicts" && <Open_ />}
  </>;
}
function Open_() {
  const q = useGet<Row[]>("/conflicts");
  return <Panel title="مشاهده‌های ناهمخوان" note="دو مقدار متفاوت برای یک چیز در یک زمان. برای تعیین تکلیف، در شناسنامه وضعیت پذیرفته ثبت کنید و هر دو مشاهده را انتخاب کنید."><Load q={q}><Conflicts rows={(q.data ?? []).map((r) => ({ ...r, id: r.a_id + r.b_id }))} named /></Load></Panel>;
}

function Pestel() {
  const { can, company } = useSession();
  const act = useAct("رویداد محیطی ثبت شد");
  const q = useGet<Row[]>("/analysis/pestel");
  return <Panel title="رویدادهای محیطی" note="رویداد بیرونی فرآیند داخلی نمی‌سازد؛ اثرش بر سرمایه‌ها جداگانه مشاهده می‌شود." action={<Open label="ثبت رویداد" primary when={can("analyse")}>{(close) => <Form submit="ثبت رویداد" fields={[
    { name: "pestel_factor", label: "عامل", type: "select", options: options("pestel"), required: true }, { name: "title", label: "عنوان", required: true }, { name: "severity", label: "شدت", type: "select", options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: num(n) })) },
    { name: "valid_from", label: "از", type: "date" }, { name: "valid_to", label: "تا پایان روز", type: "until" }, { name: "entity_id", label: "سرمایهٔ در معرض", type: "entity" }, { name: "modifier", label: "ضریب محیطی", type: "number", when: (v) => !!v.entity_id, hint: "خالی: نامعلوم" }, ...proof, { name: "description", label: "شرح", type: "area" }]}
    onSubmit={async ({ entity_id, modifier, ...v }) => { await act.mutateAsync({ path: "/analysis/pestel", body: { ...v, company_id: company, affected: entity_id ? [{ entity_id, modifier }] : [] } }); close(); }} />}</Open>}>
    <Load q={q}><Table rows={q.data ?? []} empty="رویدادی ثبت نشده است." cols={[{ key: "f", label: "عامل", show: (r) => t("pestel", r.pestel_factor) }, { key: "title", label: "رویداد" }, { key: "severity", label: "شدت", show: (r) => num(r.severity) }, { key: "d", label: "بازه", show: (r) => `${jdate(r.valid_from)} تا ${r.valid_to ? jdate(r.valid_to) : "اکنون"}` },
      { key: "a", label: "سرمایه‌های در معرض", show: (r) => (r.affected.length ? r.affected.map((o: Row) => <div key={o.id}><EntityLink id={o.subject_entity_id} name={o.subject_entity_name} /> <span className="muted">ضریب {o.value === null ? "نامعلوم" : num(o.value)}</span></div>) : "—") }, { key: "x", label: "", show: (r) => <VoidButton table="event" row={r} /> }]} /></Load></Panel>;
}

const RESULT: Row = { sustained: "good", temporary: "info", parity: "plain", disadvantage: "bad" };
function Vrio() {
  const { can, company } = useSession();
  const act = useAct("ارزیابی ثبت شد");
  const q = useGet<Row[]>("/analysis/vrio");
  const parts = [["valuable", "ارزشمند است"], ["rare", "کمیاب است"], ["inimitable", "تقلیدناپذیر است"], ["organized", "سازمان آمادهٔ بهره‌گیری است"]];
  return <Panel title="ارزیابی VRIO" action={<Open label="ثبت ارزیابی" primary when={can("analyse") && can("approve")}>{(close) => <Form submit="ثبت ارزیابی" fields={[{ name: "entity_id", label: "سرمایه", type: "entity", kind: "capital", required: true }, ...parts.map(([name, label]) => ({ name, label, type: "check" as const, initial: false })), ...proof]}
    onSubmit={async (v) => { await act.mutateAsync({ path: "/analysis/vrio", body: { ...v, company_id: company } }); close(); }} />}</Open>}>
    <Load q={q}><Table rows={q.data ?? []} empty="ارزیابی‌ای ثبت نشده است." cols={[{ key: "e", label: "سرمایه", show: (r) => <EntityLink id={r.subject_entity_id} name={r.subject_entity_name} /> }, ...parts.map(([k, label]) => ({ key: k, label, show: (r: Row) => (r.value[k] ? "بله" : "خیر") })),
      { key: "r", label: "نتیجه", show: (r) => <Tag tone={RESULT[r.value.result]}>{t("vrio", r.value.result)}</Tag> }, { key: "d", label: "تاریخ", show: (r) => jdate(r.valid_from) }]} /></Load></Panel>;
}
function Capabilities() {
  const { can } = useSession();
  const act = useAct("قابلیت تعریف شد");
  const q = useGet<Page>("/capabilities", { limit: 500 });
  return <Panel title="قابلیت‌های سنجش‌پذیر" action={<Open label="تعریف قابلیت" primary when={can("register")}>{(close) => <Form submit="تعریف قابلیت" fields={[{ name: "code", label: "کد", required: true }, { name: "name_fa", label: "نام", required: true }, { name: "unit", label: "واحد" }, { name: "scale", label: "مقیاس" }, { name: "method", label: "روش سنجش" }, { name: "domain", label: "حوزه" },
    { name: "applies_to_kind", label: "برای", type: "select", options: [{ value: "capital", label: "سرمایه" }, { value: "process", label: "فرآیند" }, { value: "both", label: "هر دو" }], initial: "capital" }]} onSubmit={async (v) => { await act.mutateAsync({ path: "/capabilities", body: v }); close(); }} />}</Open>}>
    <Load q={q}><Table rows={q.data?.items ?? []} empty="قابلیتی تعریف نشده است. بدون آن نمی‌توان پتانسیل و ظرفیت را سنجید." cols={[{ key: "code", label: "کد" }, { key: "name_fa", label: "نام" }, { key: "unit", label: "واحد" }, { key: "scale", label: "مقیاس" }, { key: "method", label: "روش سنجش" }, { key: "x", label: "", show: (r) => <VoidButton table="capability" row={r} /> }]} /></Load></Panel>;
}
