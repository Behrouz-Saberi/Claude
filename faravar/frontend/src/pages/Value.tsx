import { Link } from "react-router";
import { useGet, type Row } from "../api";
import { num, rial } from "../format";
import { t } from "../labels";
import { useSession } from "../session";
import { Amount, Head, Load, Panel, Table, Tag } from "../ui";
import { Compare } from "./Entity";

export default function Value() {
  const { companyName } = useSession();
  const all = useGet<Row[]>("/reports/nva-all", {}, true);
  const group = useGet("/reports/group-effects");
  const compare = useGet<Row[]>("/reports/potential-vs-performance");
  const g = group.data;
  const effects = [{ key: "title", label: "اثر" }, { key: "k", label: "نوع", show: (r: Row) => t("effect", r.effect_kind) }, { key: "boundary_key", label: "مرز اثر" }, { key: "company", label: "شرکت", show: (r: Row) => companyName(r.company_id) }, { key: "beneficiary", label: "ذی‌نفع" }];
  return <>
    <Head title="ارزش و اثر" />
    <Panel title="ارزش خالص پرونده‌ها و آرایش‌ها" note="تا همهٔ اجزای محاسبه معلوم نباشد، عددی نشان داده نمی‌شود."><Load q={all}><Table rows={(all.data ?? []).map((r) => ({ ...r, id: r.case_id }))} empty="پرونده‌ای نیست." cols={[
      { key: "title", label: "عنوان", show: (r) => <Link to={`/cases/${r.case_id}`}>{r.title}</Link> }, { key: "company_id", label: "شرکت", show: (r) => companyName(r.company_id) }, { key: "runs", label: "اجرای پایان‌یافته", show: (r) => num(r.runs) },
      { key: "expected_nva", label: "مورد انتظار", end: true, show: (r) => (r.expected_nva === null ? "—" : rial(r.expected_nva)) },
      { key: "nva", label: "ارزش خالص", end: true, show: (r) => (r.complete ? rial(r.nva) : <Tag tone="warn">{r.runs ? "ناقص" : "اجرا نشده"}</Tag>) },
      { key: "s", label: "نتیجه", show: (r) => (!r.complete ? "—" : r.positive ? <Tag tone="good">مثبت</Tag> : <Tag tone="bad">صفر یا منفی</Tag>) }]} /></Load></Panel>
    <Panel title="اثر در سطح گروه" note={g && `خالص ${rial(g.total)}${g.unknown_amounts ? `؛ ${num(g.unknown_amounts)} اثر بی‌مبلغ در جمع نیامده است` : ""}`}><Load q={group}>
      <Table rows={g?.items ?? []} empty="اثر پذیرفته‌ای نیست." cols={[...effects, { key: "a", label: "مبلغ", end: true, show: (r) => <>{r.polarity < 0 && r.amount !== null && "منفی "}<Amount v={r.amount} /></> },
        { key: "d", label: "تکرار", show: (r) => (r.duplicates ? <Tag tone={r.amount_conflict ? "warn" : "info"}>{num(r.duplicates)} مورد دیگر{r.amount_conflict && " با مبلغ متفاوت"}</Tag> : "—") }]} />
      {g?.external.length > 0 && <><h3>اثرهای بیرونی</h3><p className="muted">در ارزش ساخته‌شدهٔ هلدینگ جمع نمی‌شوند.</p><Table rows={g!.external} cols={[...effects, { key: "a", label: "مبلغ", end: true, show: (r) => <Amount v={r.amount} /> }]} /></>}
    </Load></Panel>
    <Panel title="پتانسیل در برابر کارکرد"><Load q={compare}><Compare rows={(compare.data ?? []).map((r) => ({ ...r, id: `${r.entity_id}${r.capability_id}` }))} named /></Load></Panel>
  </>;
}
