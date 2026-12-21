import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { call, type ApiError, type Row } from "../api";
import { num } from "../format";
import { useSession } from "../session";
import { Empty, Head, Panel, Problem } from "../ui";

const KINDS: Record<string, { label: string; columns: string; sample: string }> = {
  items: { label: "کالا و قطعه", columns: "item_code, name, tax_code (اختیاری)", sample: "item_code,name,tax_code\nFT-100,فلاش‌تانک نمونه,C03.03\nSH-10,شناور نمونه,C03.02\n" },
  bom: { label: "BOM", columns: "parent_code, child_code, quantity, unit", sample: "parent_code,child_code,quantity,unit\nFT-100,SH-10,1,عدد\n" },
  stations: { label: "ایستگاه‌ها", columns: "name, box_type, actions, opc_name، capacity، unit (سه تای آخر اختیاری)", sample: "name,box_type,actions,opc_name,capacity,unit\nتزریق,processing,\"3,4\",,120,عدد/ساعت\nحمل به انبار,link,5,,,\n" },
};

export default function Import() {
  const { can, company, companyName, notify } = useSession();
  const client = useQueryClient();
  const [kind, setKind] = useState("items");
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState<Row | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const k = KINDS[kind];
  const reset = () => { setChecked(null); setError(null); };
  async function send(dry: boolean) {
    const body = new FormData();
    body.append("kind", kind);
    body.append("company_id", company!);
    body.append("dry_run", String(dry));
    body.append("file", file!);
    setBusy(true);
    setError(null);
    try {
      const r = await call("POST", "/integration/import", body);
      setChecked(dry ? r : null);
      if (!dry) { notify(`${num(r.created)} ردیف ثبت شد`); setFile(null); await client.invalidateQueries(); }
    } catch (x) { setChecked(null); setError(x as ApiError); } finally { setBusy(false); }
  }
  if (!company || !can("register")) return <><Head title="ورود از فایل" /><Empty>برای ورود از فایل، بالای صفحه شرکتی را انتخاب کنید که در آن اجازهٔ ثبت دارید.</Empty></>;
  return <>
    <Head title="ورود از فایل" note={`فایل CSV یا JSON با کدگذاری UTF-8. یا همهٔ ردیف‌ها ثبت می‌شود یا هیچ‌کدام. ثبت برای ${companyName(company)}.`} />
    <Panel>
      <div className="fields">
        <div className="field"><label htmlFor="kind">چه چیزی</label><select id="kind" value={kind} onChange={(e) => { setKind(e.target.value); reset(); }}>{Object.entries(KINDS).map(([v, x]) => <option key={v} value={v}>{x.label}</option>)}</select>
          <small>ستون‌ها: <span dir="ltr">{k.columns}</span></small></div>
        <div className="field"><label htmlFor="file">فایل</label><input key={file ? "f" : "e"} id="file" type="file" accept=".csv,.json" onChange={(e) => { setFile(e.target.files?.[0] ?? null); reset(); }} />
          <small><a download={`${kind}.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent("\ufeff" + k.sample)}`}>دریافت فایل نمونه</a></small></div>
      </div>
      {error && <Problem error={error} />}
      {checked && <p className="note" role="status">فایل درست است: {num(checked.created)} ردیف تازه و {num(checked.skipped)} ردیف تکراری که دوباره ثبت نمی‌شود.</p>}
      <div className="row"><button className={checked ? "" : "primary"} disabled={!file || busy} onClick={() => send(true)}>{busy ? "در حال خواندن فایل…" : "بررسی فایل"}</button>
        {checked && checked.created > 0 && <button className="primary" disabled={busy} onClick={() => send(false)}>ثبت {num(checked.created)} ردیف</button>}</div>
    </Panel></>;
}
