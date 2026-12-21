import { useState } from "react";
import { useGet, type Page, type Row } from "../api";
import { latin, num, percent } from "../format";
import { t } from "../labels";
import { Empty, Head, Load, Panel, Table } from "../ui";
import { InterventionTable } from "./Runs";

export default function Interventions() {
  const q = useGet("/reports/interventions/trend");
  const list = useGet<Page>("/change-requests", { kind: "intervention", limit: 200 }, true);
  const r = q.data;
  return <>
    <Head title="مداخلات" note="هدف این است که مداخلهٔ پراجکتی به کنترل پراسسی تبدیل شود و سهمش پایین بیاید. مداخله را از صفحهٔ اجرا ثبت کنید." />
    <Load q={q}>{r && <>
      <Panel title="ماتریس شش‌خانه" note={r.total ? `${num(r.total)} مداخله، ${percent(r.project_share)} پراجکتی` : undefined}>
        <div className="scroll"><table className="matrix"><thead><tr><td />{[1, 2, 3].map((d) => <th key={d} scope="col">{t("depth", d)}</th>)}</tr></thead>
          <tbody>{["process", "project"].map((k) => <tr key={k}><th scope="row">{t("intervention", k)}</th>{[1, 2, 3].map((d) => <td key={d} data-zero={!r.matrix[`${k}-${d}`]}>{num(r.matrix[`${k}-${d}`])}</td>)}</tr>)}</tbody></table></div></Panel>
      <Panel title="روند ماهانه">{r.months.length ? <Trend months={r.months} /> : <Empty>پس از ثبت نخستین مداخله، روند ماه‌ها اینجا می‌آید.</Empty>}</Panel></>}</Load>
    <Panel title="همهٔ مداخله‌ها"><Load q={list}><InterventionTable rows={list.data?.items ?? []} /></Load></Panel>
  </>;
}

const month = (m: string) => m.split("/").map((x) => new Intl.NumberFormat("fa-IR", { useGrouping: false, minimumIntegerDigits: 2 }).format(Number(latin(x)))).join("/");
/** Stacked monthly counts, right to left like the text around them. The table carries the same numbers. */
function Trend({ months }: { months: Row[] }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(...months.map((m) => m.process + m.project));
  const m = at === null ? months[months.length - 1] : months[at];
  return <>
    <p className="legend"><i className="key process" /> پراسسی <i className="key project" /> پراجکتی</p>
    <p className="readout" aria-live="polite">{month(m.month)}: {num(m.process)} پراسسی، {num(m.project)} پراجکتی، سهم پراجکتی {percent(m.project_share)}</p>
    <div className="bars" onMouseLeave={() => setAt(null)}><span className="ymax">{num(max)}</span>{months.map((x, i) => (
      <button key={x.month} className="bar-col" onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} aria-label={`${month(x.month)}: ${num(x.process)} پراسسی، ${num(x.project)} پراجکتی`}>
        <span className="stack">{x.project > 0 && <i className="project" style={{ blockSize: `${(x.project / max) * 100}%` }} />}{x.process > 0 && <i className="process" style={{ blockSize: `${(x.process / max) * 100}%` }} />}</span>
        <small>{month(x.month)}</small></button>))}</div>
    <details><summary>جدول همین نمودار</summary><Table rows={months.map((x) => ({ ...x, id: x.month }))} cols={[{ key: "month", label: "ماه", show: (r) => month(r.month) }, { key: "process", label: "پراسسی", show: (r) => num(r.process) }, { key: "project", label: "پراجکتی", show: (r) => num(r.project) },
      { key: "converted", label: "تبدیل به کنترل", show: (r) => num(r.converted) }, { key: "s", label: "سهم پراجکتی", show: (r) => percent(r.project_share) }]} /></details>
  </>;
}
