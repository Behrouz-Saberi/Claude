import { useNavigate } from "react-router";
import { useAct, useGet, type Row } from "../api";
import { options } from "../labels";
import { useSession } from "../session";
import { Empty, Form, Head, Load, Open } from "../ui";
import { Scorecard } from "./Dashboard";

export default function Arrangements() {
  const { can, company } = useSession();
  const go = useNavigate();
  const act = useAct("آرایش ساخته شد");
  const q = useGet<Row[]>("/analysis/bsc", {}, true);
  return <>
    <Head title="آرایش‌ها" note="ترکیب سرمایه‌ها و فرآیندها برای یک هدف، از طرح تا اجرا."><Open label="ساخت آرایش" primary when={can("register")}>{(close) => <Form submit="ساخت آرایش"
      fields={[{ name: "title", label: "عنوان", required: true }, { name: "description", label: "هدف", type: "area" }, ...options("dimension").map((d) => ({ name: `d_${d.value}`, label: d.label }))]}
      onSubmit={async ({ title, description, ...d }) => {
        const r = await act.mutateAsync({ path: "/value-cases", body: { title, description, case_kind: "arrangement", company_id: company, dimensions: Object.fromEntries(Object.entries(d).map(([k, v]) => [k.slice(2), v])) } });
        close(); go(`/cases/${r.id}`);
      }} />}</Open></Head>
    <Load q={q}>{q.data?.length ? q.data.map((c) => <Scorecard key={c.case_id} c={c} />) : <Empty>آرایشی ساخته نشده است.</Empty>}</Load>
  </>;
}
