import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useAct, useGet, type Row } from "../api";
import { jdate, num } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { Form, Head, Load, Open, Panel, Table } from "../ui";

export default function Workflow() {
  const { can, company } = useSession();
  const [mine, setMine] = useState(false);
  const act = useAct("آورده ثبت شد");
  const q = useGet("/workflow/board", { company_id: mine ? company : null }, true);
  return <>
    <Head title="گردش کار آورده" note="از دریافت تا پاداش، یک گام در هر بار.">
      <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />فقط شرکت انتخاب‌شده</label>
      <Open label="ثبت آورده" primary when={can("register")}>{(close) => <Form submit="ثبت آورده" fields={[{ name: "title", label: "عنوان", required: true }, { name: "intake_kind", label: "نوع", type: "select", options: options("intake"), required: true },
        { name: "submitted_by_entity_id", label: "آورنده", type: "entity", kind: "capital" }, { name: "received_at", label: "تاریخ دریافت", type: "date" }, { name: "description", label: "شرح", type: "area" }]}
        onSubmit={async (v) => { await act.mutateAsync({ path: "/intakes", body: { ...v, company_id: company } }); close(); }} />}</Open></Head>
    <Load q={q}><div className="board" tabIndex={0} role="region" aria-label="تابلوی هشت گام">{q.data?.columns.map((c: Row) => (
      <section key={c.step} aria-label={`گام ${num(c.step)}، ${c.title}`}><h2><b>{num(c.step)}</b> {c.title}</h2>
        {c.cards.map((x: Row) => <Card key={x.id} x={x} step={c.step} others={q.data!.columns[0].cards} />)}
        {!c.cards.length && <p className="muted">خالی</p>}</section>))}</div>
      {q.data?.closed.length > 0 && <Panel title="آورده‌های ردشده یا ادغام‌شده"><Table rows={q.data!.closed} cols={[{ key: "title", label: "عنوان" }, { key: "d", label: "تصمیم", show: (r) => t("triage", r.decision) }, { key: "decision_reason", label: "دلیل" }]} /></Panel>}
    </Load>
  </>;
}

function Card({ x, step, others }: { x: Row; step: number; others: Row[] }) {
  const { can, companyName } = useSession();
  const go = useNavigate();
  const act = useAct("ثبت شد");
  if (x.card === "case") return <article className="card"><Link to={`/cases/${x.id}`}>{x.title}</Link><small>{companyName(x.company_id)}</small></article>;
  return <article className="card"><b>{x.title}</b><small>{t("intake", x.intake_kind)}، {jdate(x.received_at)}، {companyName(x.company_id)}</small>
    {x.decision === "defer" && <small>به تعویق افتاد: {x.decision_reason}</small>}
    {step === 1 && <Open label="گزینش" title={`گزینش «${x.title}»`} when={can("approve", x.company_id)}>{(close) => <>{x.description && <p>{x.description}</p>}<Form submit="ثبت تصمیم" fields={[{ name: "decision", label: "تصمیم", type: "select", options: options("triage"), required: true },
      { name: "merged_into_intake_id", label: "ادغام با", type: "select", required: true, when: (v) => v.decision === "merge", options: others.filter((o) => o.id !== x.id).map((o) => ({ value: o.id, label: o.title })) }, { name: "reason", label: "دلیل", type: "area", required: true }]}
      onSubmit={async (v) => { await act.mutateAsync({ path: `/intakes/${x.id}/triage`, body: v }); close(); }} /></>}</Open>}
    {step === 2 && <Open label="گشودن پرونده" when={can("register", x.company_id)}>{(close) => <Form submit="گشودن پرونده" fields={[{ name: "title", label: "عنوان پرونده", required: true, initial: x.title }, { name: "description", label: "طرح انگاره", type: "area" }, { name: "expected_nva", label: "ارزش خالص مورد انتظار (ریال)", type: "money" }]}
      onSubmit={async (v) => { const c = await act.mutateAsync({ path: "/value-cases", body: { ...v, case_kind: "initiative", intake_id: x.id, company_id: x.company_id } }); close(); go(`/cases/${c.id}`); }} />}</Open>}</article>;
}
