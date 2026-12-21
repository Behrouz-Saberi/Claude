import { useMemo } from "react";
import { useAct, useGet, type Row } from "../api";
import { num } from "../format";
import { useSession } from "../session";
import { Form, Head, Load, Open } from "../ui";

export default function Taxonomy() {
  const q = useGet("/taxonomy/tree");
  const children = useMemo(() => {
    const byId = new Map<string, Row>(q.data?.nodes.map((n: Row) => [n.id, n]));
    const out = new Map<string, Row[]>();
    for (const e of q.data?.edges ?? []) {
      const child = byId.get(e.child_concept_id);
      if (child) out.set(e.parent_concept_id, [...(out.get(e.parent_concept_id) ?? []), child]);
    }
    for (const list of out.values()) list.sort((a, b) => a.code.localeCompare(b.code));
    return out;
  }, [q.data]);
  const count = (n: Row): number => n.entities + (children.get(n.id) ?? []).reduce((s, c) => s + count(c), 0);
  return <>
    <Head title="طبقه‌بندی سرمایه" note="یازده طبقه. هر تغییر، نسخه‌ای تازه می‌سازد و پیوند موجودیت‌ها سر جایش می‌ماند." />
    <Load q={q}><div className="classes">{q.data?.nodes.filter((n: Row) => n.level === "class").map((c: Row) => (
      <section key={c.id}>
        <div className="panel-head"><h2>{num(Number(c.code.slice(1)))}. {c.name_fa}</h2><span className="muted">{num(count(c))} موجودیت</span><Change node={c} /></div>
        <Branch nodes={children.get(c.id) ?? []} of={children} />
      </section>))}</div></Load>
  </>;
}
function Branch({ nodes, of }: { nodes: Row[]; of: Map<string, Row[]> }) {
  return <ul className="tree">{nodes.map((n) => <li key={n.id}>
    <span><code>{n.code}</code> {n.name_fa}</span><span className="muted">{n.entities ? num(n.entities) : ""}</span><Change node={n} />
    {of.has(n.id) && <Branch nodes={of.get(n.id)!} of={of} />}</li>)}</ul>;
}
function Change({ node }: { node: Row }) {
  const { can, company } = useSession();
  const act = useAct("درخواست ثبت شد و در انتظار تأیید است");
  const send = (body: Row, close: () => void) => act.mutateAsync({ path: "/taxonomy/changes", body: { ...body, company_id: company } }).then(close);
  if (!can("register")) return null;
  return <span className="row tight quiet">
    <Open label="تغییر نام" title={`تغییر نام «${node.name_fa}»`}>{(close) => <Form submit="ثبت درخواست" fields={[{ name: "name_fa", label: "نام تازه", required: true, initial: node.name_fa }, { name: "reason", label: "دلیل", type: "area", required: true }]}
      onSubmit={(v) => send({ ...v, op: "rename", concept_id: node.id, expected_version: node.version }, close)} />}</Open>
    {node.level !== "type" && <Open label="زیرطبقه" title={`زیرطبقهٔ تازه برای «${node.name_fa}»`}>{(close) => <Form submit="ثبت درخواست" fields={[{ name: "code", label: "کد", required: true, hint: `مانند ${node.code}.09` }, { name: "name_fa", label: "نام", required: true }, { name: "reason", label: "دلیل", type: "area", required: true }]}
      onSubmit={(v) => send({ ...v, op: "add", parent_id: node.id }, close)} />}</Open>}</span>;
}
