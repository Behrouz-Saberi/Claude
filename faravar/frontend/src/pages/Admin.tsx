import { useState } from "react";
import { useAct, useGet, type Page, type Row } from "../api";
import { jdate, num } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { EntityLink, Form, Head, History, Load, Open, Panel, Table, Tabs, Tag, type Field } from "../ui";

export default function Admin() {
  const { me } = useSession();
  const [tab, setTab] = useState(me.is_holding_admin ? "users" : "rules");
  return <><Head title="مدیریت" />
    <Tabs value={tab} onChange={setTab} tabs={[...(me.is_holding_admin ? [["users", "کاربران"] as [string, string]] : []), ["companies", "شرکت‌ها"], ["rules", "قواعد باز RFP"]]} />
    {tab === "users" && <Users />}{tab === "companies" && <Companies />}{tab === "rules" && <Rules />}</>;
}

const person: Field = { name: "entity_id", label: "شناسنامهٔ شخص", type: "entity", kind: "capital", hint: "اختیار تصمیم به شناسنامهٔ شخص داده می‌شود، نه به حساب" };
const clearance: Field = { name: "clearance", label: "سطح دسترسی به ویژگی محرمانه", type: "select", options: [{ value: 0, label: "عمومی" }, { value: 1, label: "داخلی" }, { value: 2, label: "محرمانه" }, { value: 3, label: "بسیار محرمانه" }] };
function Users() {
  const { me, companyName, past } = useSession();
  const act = useAct("ثبت شد");
  const q = useGet<Row[]>("/admin/users", {}, true);
  const companies = me.companies.map((c) => ({ value: c.id, label: c.name }));
  return <Panel title="کاربران" action={<Open label="ساخت کاربر" primary when={!past}>{(close) => <Form submit="ساخت کاربر" fields={[{ name: "full_name", label: "نام و نام خانوادگی", required: true }, { name: "username", label: "نام کاربری", required: true, hint: "حروف انگلیسی، عدد، نقطه و خط" }, { name: "password", label: "رمز نخست", type: "password", required: true, hint: "دست‌کم ۱۰ نویسه" }, person, { ...clearance, initial: 0 }]}
    onSubmit={async (v) => { await act.mutateAsync({ path: "/admin/users", body: v }); close(); }} />}</Open>}>
    <Load q={q}><Table rows={q.data ?? []} dim={(r) => !r.is_active} cols={[{ key: "full_name", label: "نام" }, { key: "username", label: "نام کاربری" }, { key: "e", label: "شناسنامه", show: (r) => (r.entity_id ? <EntityLink id={r.entity_id} name={r.entity_name} /> : <Tag tone="warn">وصل نیست</Tag>) }, { key: "clearance", label: "محرمانگی", show: (r) => num(r.clearance) },
      { key: "roles", label: "نقش‌ها", show: (r) => r.roles.map((x: Row) => <div key={x.id} className="row tight">{t("roles", x.role)}، {companyName(x.company_id)} {!past && <button className="text" onClick={() => act.mutate({ path: `/admin/roles/${x.id}/revoke` })}>گرفتن نقش</button>}</div>) },
      { key: "x", label: "", show: (r) => !past && <span className="row tight"><Open label="دادن نقش">{(close) => <Form submit="دادن نقش" fields={[{ name: "role", label: "نقش", type: "select", options: options("roles"), required: true }, { name: "company_id", label: "در شرکت", type: "select", options: companies, hint: "خالی: کل هلدینگ", when: (v) => v.role !== "holding_admin" }]} onSubmit={async (v) => { await act.mutateAsync({ path: `/admin/users/${r.id}/roles`, body: v }); close(); }} />}</Open>
        <Open label="ویرایش">{(close) => <Form submit="ثبت" fields={[{ name: "full_name", label: "نام", initial: r.full_name, required: true }, { ...clearance, initial: r.clearance }, person, { name: "password", label: "رمز تازه", type: "password", hint: "خالی: بدون تغییر" }, { name: "is_active", label: "حساب فعال است", type: "check", initial: r.is_active }]}
          onSubmit={async (v) => { await act.mutateAsync({ method: "PATCH", path: `/admin/users/${r.id}`, body: v }); close(); }} />}</Open></span> }]} /></Load>
    {act.error && <div className="problem" role="alert">{act.error.message}</div>}
  </Panel>;
}
function Companies() {
  const { me, past } = useSession();
  const act = useAct("ثبت شد. برای دیدن شرکت تازه در فهرست بالا، صفحه را دوباره باز کنید");
  const q = useGet<Page>("/admin/companies");
  return <Panel title="شرکت‌ها" note="شرکتی که جدا می‌شود پایان اعتبار می‌گیرد و سابقه‌اش می‌ماند." action={<Open label="افزودن شرکت" primary when={me.is_holding_admin && !past}>{(close) => <Form submit="افزودن شرکت" fields={[{ name: "name", label: "نام", required: true }, { name: "kind", label: "نوع", type: "select", options: [{ value: "subsidiary", label: "شرکت تابعه" }, { value: "holding", label: "هلدینگ" }], initial: "subsidiary", required: true }]}
    onSubmit={async (v) => { await act.mutateAsync({ path: "/admin/companies", body: v }); close(); }} />}</Open>}>
    <Load q={q}><Table rows={q.data?.items ?? []} cols={[{ key: "name", label: "نام" }, { key: "kind", label: "نوع", show: (r) => (r.kind === "holding" ? "هلدینگ" : "شرکت تابعه") }, { key: "a", label: "از", show: (r) => jdate(r.valid_from) }, { key: "b", label: "تا", show: (r) => jdate(r.valid_to) },
      { key: "x", label: "", show: (r) => me.is_holding_admin && !past && <Open label="ویرایش">{(close) => <Form submit="ثبت نسخهٔ تازه" fields={[{ name: "name", label: "نام", required: true, initial: r.name }, { name: "valid_to", label: "پایان اعتبار", type: "until" }]} onSubmit={async (v) => { await act.mutateAsync({ path: `/admin/companies/${r.id}/versions`, body: { ...v, expected_version: r.version } }); close(); }} />}</Open> }]} /></Load></Panel>;
}
function Rules() {
  const { me, past } = useSession();
  const act = useAct("تصمیم هلدینگ ثبت شد");
  const q = useGet<Page>("/admin/rules");
  return <Panel title="قواعدی که RFP باز گذاشته است" note="ثبت تصمیم در اینجا آن را مستند می‌کند. خودکار شدن محاسبهٔ متناظر، به پیاده‌سازی همان قاعده نیاز دارد.">
    <Load q={q}><Table rows={q.data?.items ?? []} cols={[{ key: "title", label: "قاعده" }, { key: "rfp_section", label: "بند RFP" }, { key: "status", label: "وضعیت", show: (r) => (r.status === "defined" ? <Tag tone="good">تعیین‌شده</Tag> : <Tag tone="warn">نیاز به تصمیم کارفرما</Tag>) },
      { key: "value", label: "اکنون", show: (r) => r.value.decision ?? r.value.effect ?? r.value.assumed ?? r.value.available ?? r.value.current ?? (r.value.names ?? r.value.conditions ?? []).join("، ") },
      { key: "x", label: "", show: (r) => <span className="row tight"><Open label="ثبت تصمیم" when={me.is_holding_admin && !past}>{(close) => <Form submit="ثبت تصمیم" fields={[{ name: "decision", label: "تصمیم هلدینگ", type: "area", required: true, initial: r.value.decision }]} onSubmit={async (v) => { await act.mutateAsync({ path: `/admin/rules/${r.id}/versions`, body: { value: { ...r.value, decision: v.decision }, status: "defined", expected_version: r.version } }); close(); }} />}</Open><History path={`/admin/rules/${r.id}`} /></span> }]} /></Load></Panel>;
}
