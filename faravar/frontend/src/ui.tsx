import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { call, useAct, useGet, type ApiError, type Page, type Row } from "./api";
import { jdate, jdatetime, latin, num, parseJalali, parseNumber, rial } from "./format";
import { options, t } from "./labels";
import { useSession } from "./session";

// ------------------------------------------------------------------ layout
export function Head({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return <header className="head"><div><h1>{title}</h1>{note && <p>{note}</p>}</div><div className="row">{children}</div></header>;
}
export function Panel({ title, note, action, children }: { title?: ReactNode; note?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="panel">{(title || action) && <div className="panel-head"><div><h2>{title}</h2>{note && <p>{note}</p>}</div>{action}</div>}{children}</section>;
}
export function Tag({ tone = "plain", children }: { tone?: "plain" | "good" | "warn" | "bad" | "info"; children: ReactNode }) {
  return <span className={`tag ${tone}`}>{children}</span>;
}
/** The two kinds of box, drawn the same way everywhere: a solid block transforms, a dashed one only connects. */
export const Box = ({ type }: { type: string }) => <span className={`box ${type}`}>{t("box", type)}</span>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function Load({ q, children }: { q: { isPending: boolean; error: ApiError | null; data?: unknown; refetch: () => unknown }; children: ReactNode }) {
  if (q.error) return <div className="problem" role="alert">{q.error.message} <button className="text" onClick={() => q.refetch()}>تلاش دوباره</button></div>;
  if (q.isPending) return <p className="empty" aria-busy="true">در حال خواندن…</p>;
  return <>{children}</>;
}

export interface Col { key: string; label: string; show?: (r: Row) => ReactNode; end?: boolean }
export function Table({ cols, rows, empty = "رکوردی ثبت نشده است.", caption, dim }: {
  cols: Col[]; rows: Row[]; empty?: ReactNode; caption?: string; dim?: (r: Row) => boolean;
}) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={caption ?? "جدول"}>
      <table>
        <thead><tr>{cols.map((c) => <th key={c.key} scope="col" className={c.end ? "end" : ""}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={r.row_id ?? r.id ?? i} className={dim?.(r) ? "dim" : ""}>
            {cols.map((c) => <td key={c.key} className={c.end ? "end" : ""}>{c.show ? c.show(r) : (r[c.key] ?? "—")}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
export function Pager({ total, limit, offset, onChange }: { total: number; limit: number; offset: number; onChange: (o: number) => void }) {
  if (total <= limit) return null;
  return (
    <nav className="pager" aria-label="صفحه‌بندی">
      <button disabled={!offset} onClick={() => onChange(Math.max(0, offset - limit))}>قبلی</button>
      <span>{num(offset + 1)} تا {num(Math.min(total, offset + limit))} از {num(total)}</span>
      <button disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>بعدی</button>
    </nav>
  );
}
export function Tabs({ tabs, value, onChange }: { tabs: [string, ReactNode][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, label]) => (
    <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)}>{label}</button>))}</div>;
}
export const EntityLink = ({ id, name }: { id?: string | null; name?: ReactNode }) => (id ? <Link to={`/entities/${id}`}>{name || "بی‌نام"}</Link> : <>—</>);

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={(e) => e.target === ref.current && onClose()}>
      <div className="panel-head"><h2 id={id}>{title}</h2><button className="text" onClick={() => ref.current?.close()}>بستن</button></div>
      {children}
    </dialog>
  );
}
/** A button that opens its own form. Hidden when the person may not use it. */
export function Open({ label, title, primary, when = true, children }: {
  label: string; title?: string; primary?: boolean; when?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!when) return null;
  return <>
    <button className={primary ? "primary" : ""} onClick={() => setOpen(true)}>{label}</button>
    {open && <Dialog title={title ?? label} onClose={() => setOpen(false)}>{children(() => setOpen(false))}</Dialog>}
  </>;
}

// ------------------------------------------------------------------- forms
type Kind = "text" | "area" | "number" | "money" | "date" | "until" | "select" | "checks" | "check" | "entity" | "process" | "evidence" | "capability" | "concept" | "password";
export interface Field {
  name: string; label: string; type?: Kind; required?: boolean; hint?: string; options?: { value: string | number; label: string }[];
  when?: (v: Row) => boolean; initial?: unknown; kind?: string;
}

export function Form({ fields, submit, onSubmit, children }: {
  fields: Field[]; submit: string; onSubmit: (v: Row) => Promise<unknown>; children?: ReactNode;
}) {
  const [v, setV] = useState<Row>(() => Object.fromEntries(fields.filter((f) => f.initial !== undefined).map((f) => [f.name, f.initial])));
  const [bad, setBad] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useId();
  const visible = fields.filter((f) => !f.when || f.when(v));

  async function send(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const out: Row = {}, wrong: Record<string, string> = {};
    for (const f of visible) {
      const raw = v[f.name];
      if (raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length)) {
        if (f.required) wrong[f.name] = "این فیلد لازم است";
        continue;
      }
      if (f.type === "number" || f.type === "money") {
        const n = parseNumber(String(raw));
        if (n === null || (f.type === "money" && !/^\d+$/.test(n))) wrong[f.name] = f.type === "money" ? "مبلغ را به ریال و بدون اعشار بنویسید" : "عدد بنویسید";
        else out[f.name] = n;
      } else if (f.type === "date" || f.type === "until") {
        const d = parseJalali(String(raw), f.type === "until");
        if (d) out[f.name] = d; else wrong[f.name] = "تاریخ شمسی بنویسید، مانند ۱۴۰۵/۰۹/۳۰";
      } else out[f.name] = typeof raw === "string" && f.type !== "password" ? raw.trim() : raw;
    }
    setBad(wrong);
    setError(null);
    const first = visible.find((f) => wrong[f.name]);
    if (first) return document.getElementById(`${base}-${first.name}`)?.focus();
    setBusy(true);
    try { await onSubmit(out); } catch (x) {
      const err = x as ApiError;
      setError(err);
      for (const f of err.detail?.fields ?? []) setBad((b) => ({ ...b, [f.field]: "مقدار پذیرفته نشد" }));
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={send} noValidate>
      <div className="fields">{visible.map((f) => (
        <FieldView key={f.name} f={f} id={`${base}-${f.name}`} value={v[f.name]} error={bad[f.name]} onChange={(x) => setV((o) => ({ ...o, [f.name]: x }))} />
      ))}</div>
      {children}
      {error && <Problem error={error} />}
      <div className="row"><button className="primary" disabled={busy}>{busy ? "در حال ثبت…" : submit}</button></div>
    </form>
  );
}

export function Problem({ error }: { error: ApiError }) {
  const lines: Row[] = error.detail?.errors ?? [];
  return <div className="problem" role="alert">{error.message}
    {error.code === "AUTHORITY" && <p>اختیار را مدیر شرکت با رابطهٔ «اختیار» روی شناسنامهٔ شما ثبت می‌کند.</p>}
    {lines.length > 0 && <ul>{lines.map((l) => <li key={l.line}>سطر {num(l.line)}: {l.message}</li>)}</ul>}</div>;
}

function FieldView({ f, id, value, error, onChange }: { f: Field; id: string; value: any; error?: string; onChange: (v: unknown) => void }) {
  const described = f.hint || error ? `${id}-d` : undefined;
  const common = { id, "aria-describedby": described, "aria-invalid": !!error || undefined, "aria-required": f.required || undefined };
  const text = (extra: object = {}) => <input {...common} {...extra} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
  let control: ReactNode;
  switch (f.type) {
    case "area": control = <textarea {...common} rows={3} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />; break;
    case "password": control = text({ type: "password", autoComplete: "new-password", dir: "ltr" }); break;
    case "number": case "money": control = text({ inputMode: "decimal", className: "short" }); break;
    case "date": case "until":
      control = <span className="row tight">{text({ placeholder: "۱۴۰۵/۰۹/۳۰", className: "short" })}
        {f.type === "date"
          ? <button type="button" className="text" onClick={() => onChange(jdatetime(new Date().toISOString()))}>اکنون</button>
          : <button type="button" className="text" onClick={() => onChange(jdate(new Date().toISOString()))}>امروز</button>}</span>; break;
    case "select":
      control = <select {...common} value={value ?? ""} onChange={(e) => onChange(f.options!.find((o) => String(o.value) === e.target.value)?.value ?? null)}>
        <option value="">انتخاب کنید</option>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>; break;
    case "check": return <label className="check wide"><input type="checkbox" id={id} checked={!!value} onChange={(e) => onChange(e.target.checked)} />{f.label}</label>;
    case "checks": {
      const set: unknown[] = value ?? [];
      return <fieldset className="wide" id={id} tabIndex={-1}><legend>{f.label}</legend><div className="checks">{f.options!.map((o) => (
        <label className="check" key={o.value}><input type="checkbox" checked={set.includes(o.value)}
          onChange={(e) => onChange(e.target.checked ? [...set, o.value] : set.filter((x) => x !== o.value))} />{o.label}</label>))}</div>
        {error && <small className="wrong">{error}</small>}</fieldset>;
    }
    case "entity": case "process": case "evidence": case "capability": case "concept":
      control = <Picker common={common} source={f.type} kind={f.kind} value={value} onChange={onChange} />; break;
    default: control = text();
  }
  return <div className={`field ${f.type === "area" ? "wide" : ""}`}><label htmlFor={id}>{f.label}{f.required && <b aria-hidden> *</b>}</label>{control}
    {described && <small id={described} className={error ? "wrong" : ""}>{error ?? f.hint}</small>}</div>;
}

const SOURCES: Record<string, (q: string, kind?: string) => Promise<[string, string][]>> = {
  entity: async (q, kind) => (await call<Page>("GET", "/entities", undefined, { q, kind, limit: 20 })).items.map((e) => [e.id, e.classes ? `${e.display_name} (${e.classes})` : e.display_name]),
  process: async (q, level) => match((await call<Page>("GET", "/process-defs", undefined, { limit: 500, level })).items.map((d) => [d.id, `${d.name} (${t("level", d.level)})`]), q),
  evidence: async (q) => match((await call<Page>("GET", "/evidence", undefined, { limit: 500 })).items.map((d) => [d.id, `${d.title} (${t("evidence", d.kind)})`]), q),
  capability: async (q) => match((await call<Page>("GET", "/capabilities", undefined, { limit: 500 })).items.map((d) => [d.id, d.unit ? `${d.name_fa} (${d.unit})` : d.name_fa]), q),
  concept: async (q) => match((await call("GET", "/taxonomy/tree")).nodes.map((d: Row) => [d.id, `${d.code} ${d.name_fa}`]), q),
};
const plain = (s: string) => latin(s).replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[\s\u200c]/g, "").toLowerCase();
const match = (rows: [string, string][], q: string) => rows.filter(([, n]) => plain(n).includes(plain(q))).slice(0, 60);

/** Type to search, arrows and Enter to choose. The form receives the identity, never the typed name. */
function Picker({ common, source, kind, value, onChange }: { common: object & { id: string }; source: string; kind?: string; value: any; onChange: (v: unknown) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<[string, string][]>([]);
  const [at, setAt] = useState(0);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  useEffect(() => {
    if (!open) return;
    let live = true;
    setState("busy");
    const timer = setTimeout(() => SOURCES[source](q, kind).then((r) => { if (live) { setFound(r); setAt(0); setState("idle"); } }, () => live && setState("failed")), 180);
    return () => { live = false; clearTimeout(timer); };
  }, [q, open, source, kind]);
  const choose = (r?: [string, string]) => { if (r) { onChange(r[0]); setQ(r[1]); setOpen(false); } };
  const list = `${common.id}-list`;
  return (
    <div className="picker">
      <input {...common} role="combobox" aria-expanded={open} aria-controls={list} aria-activedescendant={open && found[at] ? `${list}-${at}` : undefined} autoComplete="off"
        value={q} placeholder="جست‌وجو و انتخاب" onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); if (value) onChange(null); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setAt((a) => Math.min(a + 1, found.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && open) { e.preventDefault(); choose(found[at]); }
          else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        }} />
      {open && <ul id={list} role="listbox">
        {found.map((r, i) => <li key={r[0]} id={`${list}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); choose(r); }}>{r[1]}</li>)}
        {!found.length && <li className="none">{state === "busy" ? "در حال جست‌وجو…" : state === "failed" ? "جست‌وجو انجام نشد" : "چیزی پیدا نشد"}</li>}
      </ul>}
    </div>
  );
}

// ------------------------------------------------------------ shared actions
export function VoidButton({ table, row }: { table: string; row: Row }) {
  const { can, company } = useSession();
  const act = useAct("درخواست ابطال ثبت شد و در انتظار تأیید است");
  const owner = row.company_id ?? company;
  return <Open label="درخواست ابطال" when={can("register", owner)}>{(close) => <>
    <p className="note">رکورد پاک نمی‌شود. پس از تأیید شخص دیگر، از نماها کنار می‌رود و در تاریخچه می‌ماند.</p>
    <Form submit="ثبت درخواست ابطال" fields={[{ name: "reason", label: "دلیل ابطال", type: "area", required: true }, { name: "evidence_id", label: "گواه", type: "evidence" }]}
      onSubmit={async (v) => { await act.mutateAsync({ path: "/void", body: { ...v, table, id: row.id, company_id: owner } }); close(); }} /></>}</Open>;
}

export function EvidenceForm({ extra = {}, kinds, onDone }: { extra?: Row; kinds?: string[]; onDone: () => void }) {
  const { company } = useSession();
  const act = useAct("گواه ثبت شد");
  const [file, setFile] = useState<File | null>(null);
  const id = useId();
  return <Form submit="ثبت گواه" fields={[
    { name: "title", label: "عنوان", required: true }, { name: "kind", label: "نوع", type: "select", options: options("evidence", kinds), required: true, initial: kinds?.[0] },
    { name: "source", label: "منبع" }, { name: "captured_at", label: "تاریخ تهیه", type: "date" }, { name: "uri", label: "نشانی یا شمارهٔ بایگانی" },
    { name: "description", label: "شرح", type: "area" }]}
    onSubmit={async (v) => {
      const body = new FormData();
      for (const [k, x] of Object.entries({ ...v, ...extra, company_id: company })) if (x) body.append(k, String(x));
      if (file) body.append("file", file);
      await act.mutateAsync({ path: "/evidence", body });
      onDone();
    }}>
    <div className="field wide"><label htmlFor={id}>فایل</label><input id={id} type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><small>حداکثر ۲۵ مگابایت</small></div>
  </Form>;
}

export function History({ path, label = "تاریخچه" }: { path: string; label?: string }) {
  return <Open label={label} title="تاریخچهٔ نسخه‌ها">{() => <HistoryList path={path} />}</Open>;
}
const META = new Set(["row_id", "id", "version", "tx_at", "recorded_by", "recorded_by_name", "company_id", "change_request_id", "name_normalized"]);
function HistoryList({ path }: { path: string }) {
  const q = useGet<Row[]>(`${path}/history`, {}, true);
  const rows = q.data ?? [];
  const text = (v: unknown) => (v === null ? "خالی" : typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? jdate(v) : typeof v === "object" ? JSON.stringify(v) : String(v));
  return <Load q={q}><ol className="history">{rows.map((r, i) => {
    const old = rows[i - 1];
    const changed = Object.keys(r).filter((k) => !META.has(k) && old && JSON.stringify(old[k]) !== JSON.stringify(r[k]));
    return <li key={r.version}><b>نسخهٔ {num(r.version)}</b> {r.record_status === "voided" && <Tag tone="bad">ابطال‌شده</Tag>}
      <div className="muted">{jdate(r.tx_at)} به ثبت {r.recorded_by_name}، معتبر از {jdate(r.valid_from)}{r.valid_to && ` تا ${jdate(r.valid_to)}`}</div>
      {changed.map((k) => <div key={k}><code>{k}</code>: <del>{text(old[k])}</del> <ins>{text(r[k])}</ins></div>)}</li>;
  })}</ol></Load>;
}
export const Amount = ({ v, state }: { v: unknown; state?: string }) => (state === "not_applicable" ? <span className="muted">بی‌مورد</span> : v == null ? <Tag tone="warn">نامعلوم</Tag> : <>{rial(v)}</>);
