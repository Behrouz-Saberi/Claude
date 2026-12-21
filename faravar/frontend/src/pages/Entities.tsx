import { useState } from "react";
import { useNavigate } from "react-router";
import { useAct, useGet, type ApiError, type Page, type Row } from "../api";
import { jdate, num } from "../format";
import { options, t } from "../labels";
import { useSession } from "../session";
import { EntityLink, Form, Head, Load, Open, Pager, Table } from "../ui";

export default function Entities() {
  const { can } = useSession();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [concept, setConcept] = useState("");
  const [offset, setOffset] = useState(0);
  const tree = useGet("/taxonomy/tree", {}, true);
  const list = useGet<Page>("/entities", { q, kind, concept_id: concept, limit: 50, offset });
  const set = (f: (v: string) => void) => (e: { target: { value: string } }) => { f(e.target.value); setOffset(0); };
  return <>
    <Head title="موجودیت‌ها" note={list.data && `${num(list.data.total)} موجودیت با این شرط‌ها`}>
      <Open label="ثبت موجودیت" primary when={can("register")}>{(close) => <Register close={close} />}</Open>
    </Head>
    <div className="filters">
      <label>جست‌وجو<input type="search" value={q} onChange={set(setQ)} placeholder="نام، سریال، کد کالا یا شناسه" /></label>
      <label>گونه<select value={kind} onChange={set(setKind)}><option value="">همه</option>{options("kind").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      <label>طبقه<select value={concept} onChange={set(setConcept)}><option value="">همه</option>
        {tree.data?.nodes.map((n: Row) => <option key={n.id} value={n.id}>{n.level === "class" ? n.name_fa : `\u2003${n.name_fa}`}</option>)}</select></label>
    </div>
    <Load q={list}>
      <Table caption="فهرست موجودیت‌ها" rows={list.data?.items ?? []} empty="موجودیتی با این شرط‌ها نیست. شرط‌ها را تغییر دهید یا موجودیت تازه ثبت کنید." cols={[
        { key: "display_name", label: "نام", show: (r) => <EntityLink id={r.id} name={r.display_name} /> },
        { key: "classes", label: "طبقه" }, { key: "ontological_kind", label: "گونه", show: (r) => t("kind", r.ontological_kind) },
        { key: "valid_from", label: "از تاریخ", show: (r) => jdate(r.valid_from) }]} />
      <Pager total={list.data?.total ?? 0} limit={50} offset={offset} onChange={setOffset} />
    </Load>
  </>;
}

function Register({ close }: { close: () => void }) {
  const { company } = useSession();
  const go = useNavigate();
  const act = useAct("موجودیت ثبت شد");
  const [twins, setTwins] = useState<Row[]>([]);
  return <Form submit={twins.length ? "ثبت با وجود مشابه" : "ثبت موجودیت"} fields={[
    { name: "display_name", label: "نام", required: true },
    { name: "ontological_kind", label: "گونه", type: "select", options: options("kind"), required: true, initial: "capital" },
    { name: "concept_id", label: "طبقهٔ سرمایه", type: "concept", when: (v) => v.ontological_kind === "capital" },
    { name: "id_key", label: "نوع شناسهٔ بیرونی", type: "select", options: options("attribute", ["serial_no", "item_code", "national_code"]) },
    { name: "id_value", label: "مقدار شناسه", required: true, when: (v) => !!v.id_key },
    { name: "legal_basis", label: "مبنای قانونی نگهداری", required: true, when: (v) => v.id_key === "national_code" },
    { name: "note", label: "توضیح", type: "area" },
    { name: "confirm_new_reason", label: "چرا این موجودیت با موارد بالا یکی نیست؟", type: "area", required: true, when: () => twins.length > 0 }]}
    onSubmit={async ({ id_key, id_value, legal_basis, ...v }) => {
      try {
        const e = await act.mutateAsync({ path: "/entities", body: { ...v, company_id: company, identifiers: id_key ? [{ key: id_key, value: id_value, legal_basis }] : [] } });
        close();
        go(`/entities/${e.id}`);
      } catch (x) {
        if ((x as ApiError).code === "DUPLICATE") setTwins((x as ApiError).detail!.candidates);
        throw x;
      }
    }}>
    {twins.length > 0 && <div className="note"><b>موارد مشابه</b><ul>{twins.map((c) => <li key={c.id}><EntityLink id={c.id} name={c.display_name} /> <span className="muted">{c.reason}</span></li>)}</ul></div>}
  </Form>;
}
