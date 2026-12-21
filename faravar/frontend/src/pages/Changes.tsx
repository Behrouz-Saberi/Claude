import { useState } from "react";
import { useAct, useGet, type Page, type Row } from "../api";
import { jdate, show } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { Form, Head, Load, Open, Pager, Table, Tag } from "../ui";

export default function Changes() {
  const [status, setStatus] = useState("pending");
  const [kind, setKind] = useState("");
  const [offset, setOffset] = useState(0);
  const q = useGet<Page>("/change-requests", { approval_status: status, kind, limit: 50, offset }, true);
  const pick = (f: (v: string) => void) => (e: { target: { value: string } }) => { f(e.target.value); setOffset(0); };
  return <>
    <Head title="درخواست‌های تغییر" note="ابطال و تغییر طبقه‌بندی را کسی غیر از درخواست‌کننده تأیید می‌کند." />
    <div className="filters"><label>وضعیت<select value={status} onChange={pick(setStatus)}><option value="">همه</option>{options("approval").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      <label>نوع<select value={kind} onChange={pick(setKind)}><option value="">همه</option>{options("change").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label></div>
    <Load q={q}><Table rows={q.data?.items ?? []} empty="درخواستی با این شرط‌ها نیست." cols={[{ key: "kind", label: "نوع", show: (r) => t("change", r.kind) }, { key: "target_table", label: "دربارهٔ", show: (r) => (r.kind === "taxonomy_change" ? `${r.payload.op === "add" ? "طبقهٔ تازه" : "نام تازه"}: ${r.payload.name_fa}` : t("table", r.target_table)) },
      { key: "reason", label: "دلیل" }, { key: "requested_by_name", label: "درخواست‌کننده" }, { key: "approved_by_name", label: "تصمیم‌گیرنده" }, { key: "tx_at", label: "تاریخ", show: (r) => jdate(r.tx_at) },
      { key: "s", label: "وضعیت", show: (r) => <Tag tone={r.approval_status === "approved" ? "good" : r.approval_status === "rejected" ? "bad" : "warn"}>{t("approval", r.approval_status)}</Tag> },
      { key: "x", label: "", show: (r) => r.approval_status === "pending" && (r.own ? <span className="muted">درخواست خودتان</span> : <Review r={r} />) }]} />
      <Pager total={q.data?.total ?? 0} limit={50} offset={offset} onChange={setOffset} /></Load>
  </>;
}

function Review({ r }: { r: Row }) {
  const { can } = useSession();
  const act = useAct("تصمیم ثبت شد");
  return <Open label="بررسی" title="بررسی درخواست" when={can("approve", r.company_id)}>{(close) => <><Target r={r} /><p><b>دلیل درخواست:</b> {r.reason}</p>
    <Form submit="ثبت تصمیم" fields={[{ name: "approve", label: "تصمیم", type: "select", options: [{ value: "yes", label: "تأیید" }, { value: "no", label: "رد" }], required: true }, { name: "reason", label: "دلیل تصمیم", type: "area", required: true }]}
      onSubmit={async (v) => { await act.mutateAsync({ path: `/change-requests/${r.id}/decision`, body: { reason: v.reason, approve: v.approve === "yes", expected_version: r.version } }); close(); }} /></>}</Open>;
}
const HIDE = /_id$|^id$|_ids$|normalized|row_id|tx_at|recorded_by|version|record_status|^valid_/;
function Target({ r }: { r: Row }) {
  const q = useGet<Row | null>(r.target_table ? `/change-requests/${r.id}/target` : null, {}, true);
  if (!r.target_table) return null;
  return <Load q={q}>{q.data ? <dl className="facts">{Object.entries(q.data).filter(([k, v]) => !HIDE.test(k) && v !== null && v !== "").map(([k, v]) => <div key={k}><dt><code>{k}</code></dt><dd>{show(v)}</dd></div>)}</dl> : <p className="note">سطح دسترسی شما برای دیدن محتوای این رکورد کافی نیست.</p>}</Load>;
}
