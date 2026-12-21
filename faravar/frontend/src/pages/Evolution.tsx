import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useGet, type Row } from "../api";
import Graph from "../Graph";
import { num } from "../format";
import { t } from "../labels";
import { EntityLink, Form, Head, Load, Panel, Table } from "../ui";

const LAYERS: [string, string][] = [["tracking", "ردیابی"], ["emergence", "پیدایش"], ["ambiguity", "ابهام"]];
const EDGE: Record<string, string> = { branch: "شاخه", environment: "محیط", effect: "اثر", conflict: "تعارض" };

export default function Evolution() {
  const [params, setParams] = useSearchParams();
  const [on, setOn] = useState(LAYERS.map(([k]) => k));
  const [chosen, setChosen] = useState<string | null>(null);
  const entity = params.get("entity");
  const q = useGet(entity ? "/analysis/evolution-graph" : null, { entity, depth: 6 });
  const shown = useMemo(() => {
    const nodes: Row[] = (q.data?.nodes ?? []).filter((n: Row) => n.focus || on.includes(n.layer));
    const ids = new Set(nodes.map((n) => n.id));
    return { nodes, edges: (q.data?.edges ?? []).filter((e: Row) => on.includes(e.layer) && ids.has(e.source) && ids.has(e.target)) as Row[] };
  }, [q.data, on]);
  const elements = useMemo(() => [
    ...shown.nodes.map((n) => ({ data: { id: n.id, label: n.label }, classes: `${n.kind} ${n.layer} ${n.focus ? "focus" : ""}` })),
    ...shown.edges.map((e) => ({ data: { id: e.id, source: e.source, target: e.target, label: EDGE[e.label] ?? (e.layer === "emergence" ? t("lineage", e.label) : t("role", e.label)) }, classes: e.layer }))], [shown]);
  const layout = useMemo(() => ({ name: "breadthfirst" as const, directed: true, spacingFactor: 1.15, transform: (_: unknown, p: { x: number; y: number }) => ({ x: -p.x, y: p.y }) }), []);
  const n = shown.nodes.find((x) => x.id === chosen);
  return <>
    <Head title="گراف فرگشت" note="برای دیدن گذشته، تاریخ را در نوار بالای صفحه بنویسید." />
    <Form submit="نمایش گراف" fields={[{ name: "entity", label: "موجودیت", type: "entity", required: true }]} onSubmit={async (v) => { setChosen(null); setParams({ entity: v.entity }); }} />
    {entity && <Load q={q}>
      <div className="row legend" role="group" aria-label="لایه‌ها">{LAYERS.map(([k, label]) => <label key={k} className={`check layer ${k}`}><input type="checkbox" checked={on.includes(k)} onChange={() => setOn(on.includes(k) ? on.filter((x) => x !== k) : [...on, k])} />{label}</label>)}</div>
      {q.data?.truncated && <p className="note">گراف بزرگ‌تر از حد نمایش است و بخش دورتر آن نیامده است.</p>}
      <Graph elements={elements} layout={layout} onSelect={setChosen} label={`گراف فرگشت با ${num(shown.nodes.length)} گره؛ همین گره‌ها در جدول پایین آمده‌اند`} />
      {n && <p className="readout">{t("graph", n.kind)}: {n.kind === "entity" ? <EntityLink id={n.id} name={n.label} /> : n.label}</p>}
      <Panel title="گره‌ها"><Table rows={shown.nodes} cols={[{ key: "label", label: "نام", show: (r) => (r.kind === "entity" ? <EntityLink id={r.id} name={r.label} /> : r.label) }, { key: "kind", label: "نوع", show: (r) => t("graph", r.kind) }, { key: "layer", label: "لایه", show: (r) => LAYERS.find(([k]) => k === r.layer)?.[1] }]} /></Panel>
    </Load>}
  </>;
}
