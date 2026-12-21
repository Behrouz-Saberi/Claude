import { useState } from "react";
import { call, useGet, type ApiError, type Page, type Row } from "../api";
import { jdatetime, num } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { Head, Load, Open, Pager, Problem, Table } from "../ui";

export default function Audit() {
  const { me, companyName } = useSession();
  const [action, setAction] = useState("");
  const [offset, setOffset] = useState(0);
  const [chain, setChain] = useState<Row | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const q = useGet<Page>("/audit", { action, limit: 100, offset }, true);
  return <>
    <Head title="ممیزی" note="هر سطر به سطر پیش از خود زنجیر شده است و پاک یا بازنویسی نمی‌شود.">
      {me.is_holding_admin && <button onClick={() => { setError(null); call("GET", "/audit/verify").then(setChain, setError); }}>بررسی درستی زنجیره</button>}</Head>
    {error && <Problem error={error} />}
    {chain && (chain.first_broken_seq ? <div className="problem" role="alert">زنجیره در سطر {num(chain.first_broken_seq)} شکسته است. دسترسی مستقیم به پایگاه داده را بررسی کنید.</div> : <p className="note" role="status">هر {num(chain.rows)} سطر درست است.</p>)}
    <div className="filters"><label>رویداد<select value={action} onChange={(e) => { setAction(e.target.value); setOffset(0); }}><option value="">همه</option>{options("audit").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label></div>
    <Load q={q}><Table rows={(q.data?.items ?? []).map((r) => ({ ...r, id: r.seq, row_id: r.seq }))} cols={[{ key: "seq", label: "شماره", show: (r) => num(r.seq) }, { key: "at", label: "زمان", show: (r) => jdatetime(r.at) }, { key: "actor_name", label: "کاربر" }, { key: "action", label: "رویداد", show: (r) => t("audit", r.action) },
      { key: "table_name", label: "نوع رکورد", show: (r) => t("table", r.table_name) }, { key: "company_id", label: "شرکت", show: (r) => companyName(r.company_id) }, { key: "x", label: "", show: (r) => <Open label="جزئیات" title={`سطر ${num(r.seq)}`}>{() => <pre dir="ltr">{JSON.stringify(r.payload, null, 2)}</pre>}</Open> }]} />
      <Pager total={q.data?.total ?? 0} limit={100} offset={offset} onChange={setOffset} /></Load>
  </>;
}
