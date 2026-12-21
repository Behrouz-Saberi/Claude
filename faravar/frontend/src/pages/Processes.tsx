import type { ElementDefinition } from "cytoscape";
import { useMemo, useState } from "react";
import { useAct, useGet, type Row } from "../api";
import Graph from "../Graph";
import { num } from "../format";
import { ACTIONS, L, options, t } from "../labels";
import { useSession } from "../session";
import { Box, Empty, EntityLink, Form, Head, History, Load, Open, Panel, Table, VoidButton, type Field } from "../ui";

const LEVELS = Object.keys(L.level);
const actionOptions = ACTIONS.map((label, i) => ({ value: i + 1, label }));

/** One row per level; within a row, each node sits near the average of its parents. */
function place(nodes: Row[], edges: Row[]) {
  const x = new Map<string, number>(), pos = new Map<string, { x: number; y: number }>();
  const parents = (id: string) => edges.filter((e) => e.child === id && x.has(e.parent)).map((e) => x.get(e.parent)!);
  LEVELS.forEach((level, row) => {
    const wanted = nodes.filter((n) => n.level === level).map((n) => {
      const p = parents(n.process_entity_id);
      return { id: n.process_entity_id, x: p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0 };
    }).sort((a, b) => b.x - a.x);
    const mean = wanted.reduce((s, w) => s + w.x, 0) / (wanted.length || 1);
    wanted.forEach((w, i) => { const at = mean + ((wanted.length - 1) / 2 - i) * 165; x.set(w.id, at); pos.set(w.id, { x: at, y: row * 105 }); });
  });
  return pos;
}

export default function Processes() {
  const { can } = useSession();
  const [chosen, setChosen] = useState<string | null>(null);
  const q = useGet("/process-tree");
  const nodes: Row[] = q.data?.nodes ?? [];
  const elements = useMemo<ElementDefinition[]>(() => {
    if (!q.data) return [];
    const pos = place(q.data.nodes, q.data.edges);
    return [...q.data.nodes.map((n: Row) => ({ data: { id: n.process_entity_id, label: n.name }, position: pos.get(n.process_entity_id), classes: n.box_type })),
      ...q.data.edges.map((e: Row) => ({ data: { id: e.id, source: e.parent, target: e.child, label: "" } }))];
  }, [q.data]);
  const layout = useMemo(() => ({ name: "preset" as const }), []);
  const d = nodes.find((n) => n.process_entity_id === chosen);
  return <>
    <Head title="درخت فرآیند" note="هر گره می‌تواند زیر چند بالادست باشد و یک بار کشیده می‌شود.">
      <Open label="تعریف فرآیند" primary when={can("register")}>{(close) => <Define close={close} nodes={nodes} />}</Open></Head>
    <Load q={q}>{nodes.length ? <>
      <p className="legend"><Box type="processing" /> ماده را دگرگون می‌کند <Box type="link" /> فقط جابه‌جا یا وصل می‌کند</p>
      <Graph elements={elements} layout={layout} onSelect={setChosen} label={`درخت فرآیند با ${num(nodes.length)} گره؛ همین گره‌ها در جدول پایین آمده‌اند`} />
      {d && <Detail d={d} />}
      <Panel title="همهٔ فرآیندها"><Table rows={nodes} cols={[{ key: "name", label: "نام", show: (r) => <button className="text" onClick={() => setChosen(r.process_entity_id)}>{r.name}</button> },
        { key: "level", label: "سطح", show: (r) => t("level", r.level) }, { key: "box_type", label: "بسته", show: (r) => <Box type={r.box_type} /> },
        { key: "f", label: "کنش‌های بنیادین", show: (r) => r.fundamental_actions.map((a: number) => ACTIONS[a - 1]).join("، ") },
        { key: "c", label: "ظرفیت اسمی", show: (r) => (r.nominal_capacity === null ? "—" : `${num(r.nominal_capacity)} ${r.unit ?? ""}`) }, { key: "version", label: "نسخه", show: (r) => num(r.version) }]} /></Panel>
    </> : <Empty>فرآیندی تعریف نشده است. از سیستم فرآوری شروع کنید و تا ایستگاه پایین بیایید.</Empty>}</Load>
  </>;
}

function Detail({ d }: { d: Row }) {
  const { can } = useSession();
  const act = useAct("نسخهٔ تازهٔ تعریف ثبت شد");
  const q = useGet(`/process-defs/${d.id}`);
  const p = q.data;
  return <Panel title={d.name} note={`${t("level", d.level)}، نسخهٔ ${num(d.version)}`} action={<div className="row">
    {p && <Open label="نسخهٔ تازه" when={can("register", d.company_id)}>{(close) => <Form submit="ثبت نسخهٔ تازه" fields={content(p)} onSubmit={async (v) => { await act.mutateAsync({ path: `/process-defs/${d.id}/versions`, body: { ...v, expected_version: p.version } }); close(); }} />}</Open>}
    <History path={`/process-defs/${d.id}`} /><VoidButton table="process_def" row={d} /></div>}>
    <Load q={q}><p><EntityLink id={d.process_entity_id} name="شناسنامهٔ این فرآیند" /></p>
      <Table rows={(p?.control_points ?? []).map((c: Row, i: number) => ({ ...c, id: i }))} empty="نقطهٔ کنترلی تعریف نشده است." cols={[{ key: "name", label: "نقطهٔ کنترل" }, { key: "note", label: "توضیح" }, { key: "from_intervention", label: "خاستگاه", show: (r) => (r.from_intervention ? "تبدیل از مداخلهٔ پراجکتی" : "تعریف اولیه") }]} />
    </Load></Panel>;
}
const content = (d?: Row): Field[] => [
  { name: "name", label: "نام", required: true, initial: d?.name },
  { name: "box_type", label: "نوع بسته", type: "select", options: options("box"), required: true, initial: d?.box_type, hint: "تا تعیین قاعدهٔ RFP، نوع بسته را خودتان اعلام می‌کنید" },
  { name: "fundamental_actions", label: "کنش‌های بنیادین", type: "checks", options: actionOptions, required: true, initial: d?.fundamental_actions },
  { name: "nominal_capacity", label: "ظرفیت اسمی", type: "number", initial: d?.nominal_capacity ?? undefined }, { name: "unit", label: "واحد", initial: d?.unit }, { name: "valid_from", label: "معتبر از", type: "date" }];

function Define({ close, nodes }: { close: () => void; nodes: Row[] }) {
  const { company } = useSession();
  const act = useAct("فرآیند تعریف شد");
  const above = (level: string) => nodes.filter((n) => LEVELS.indexOf(n.level) < LEVELS.indexOf(level)).map((n) => ({ value: n.process_entity_id as string, label: `${n.name} (${t("level", n.level)})` }));
  const parents: Field[] = LEVELS.slice(1).map((level) => ({ name: "parent_process_entity_ids", label: "بالادست‌ها", type: "checks", options: above(level), when: (v) => v.level === level && above(level).length > 0 }));
  return <Form submit="تعریف فرآیند" fields={[{ name: "level", label: "سطح", type: "select", options: options("level"), required: true }, ...content(), ...parents]}
    onSubmit={async (v) => { await act.mutateAsync({ path: "/process-defs", body: { ...v, company_id: company } }); close(); }} />;
}
