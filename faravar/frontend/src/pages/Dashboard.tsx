import { Link } from "react-router";
import { useGet, type Page, type Row } from "../api";
import { jdate, num, percent, rial } from "../format";
import { t } from "../labels";
import { useSession } from "../session";
import { Empty, Head, Load, Panel, Table, Tag } from "../ui";

export default function Dashboard() {
  const { me } = useSession();
  const cards = useGet<Row[]>("/analysis/bsc", {}, true);
  const pending = useGet<Page>("/change-requests", { approval_status: "pending", limit: 8 }, true);
  const board = useGet("/workflow/board", {}, true);
  const conflicts = useGet<Row[]>("/conflicts", {}, true);
  const effects = useGet("/reports/group-effects", {}, true);
  const trend = useGet("/reports/interventions/trend", {}, true);
  const waiting = [
    { n: board.data?.columns[0].cards.length, label: "آورده در انتظار گزینش", to: "/workflow" },
    { n: pending.data?.total, label: "درخواست در انتظار تأیید", to: "/changes" },
    { n: conflicts.data?.filter((c) => !c.settled_by).length, label: "مشاهدهٔ ناهمخوان", to: "/analysis?tab=conflicts" },
  ];
  return <>
    <Head title="میز کار" note={me.full_name} />
    <div className="desk">
      <Panel title="منتظر رسیدگی">
        <ul className="waiting">{waiting.map((w) => <li key={w.label}><Link to={w.to}><b>{num(w.n)}</b>{w.label}</Link></li>)}</ul>
        <dl className="facts">
          <div><dt>خالص اثرهای پذیرفتهٔ گروه</dt><dd>{effects.data ? rial(effects.data.total) : "—"}</dd></div>
          <div><dt>سهم مداخلهٔ پراجکتی</dt><dd>{percent(trend.data?.project_share)}</dd></div>
        </dl>
      </Panel>
      <div>
        <Panel title="آرایش‌ها در چهار منظر"><Load q={cards}>
          {!cards.data?.length && <Empty>آرایشی تعریف نشده است. از <Link to="/arrangements">آرایش‌ها</Link> نخستین را بسازید.</Empty>}
          {cards.data?.map((c) => <Scorecard key={c.case_id} c={c} />)}
        </Load></Panel>
        <Panel title="آخرین درخواست‌های در انتظار"><Load q={pending}>
          <Table rows={pending.data?.items ?? []} empty="درخواستی در انتظار نیست." cols={[
            { key: "kind", label: "نوع", show: (r) => t("change", r.kind) }, { key: "reason", label: "دلیل" },
            { key: "requested_by_name", label: "درخواست‌کننده" }, { key: "tx_at", label: "تاریخ", show: (r) => jdate(r.tx_at) }]} />
        </Load></Panel>
      </div>
    </div>
  </>;
}

const STATUS: Row = { met: ["good", "رسیده"], missed: ["bad", "نرسیده"], unknown: ["warn", "نامعلوم"] };
export function Scorecard({ c }: { c: Row }) {
  const metric = (g: Row, v: unknown) => (v === null ? "نامعلوم" : g.metric === "nva" ? rial(v) : g.metric === "project_intervention_share" ? percent(v) : `${num(v)} ${g.unit ?? ""}`);
  return <article className="score">
    <h3><Link to={`/cases/${c.case_id}`}>{c.title}</Link> <span className="muted">مرحلهٔ {num(c.lifecycle_stage)} از ۵</span></h3>
    <div className="views">{(["financial", "customer", "process", "learning"] as const).map((v) => (
      <div key={v}><h4>{t("bsc", v)}</h4>
        {c.views[v].map((g: Row, i: number) => <p key={i}>{g.title}<br />{metric(g, g.actual)} <span className="muted">از هدف {metric(g, g.target)}</span> <Tag tone={STATUS[g.status][0]}>{STATUS[g.status][1]}</Tag></p>)}
        {!c.views[v].length && <p className="muted">هدفی ثبت نشده</p>}</div>))}</div>
  </article>;
}
