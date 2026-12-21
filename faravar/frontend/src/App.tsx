import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router";
import { ApiError, call } from "./api";
import { jdate, parseJalali } from "./format";
import Login from "./pages/Login";
import { SessionProvider, useSession, type Me } from "./session";
import { Empty } from "./ui";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Entities = lazy(() => import("./pages/Entities"));
const Entity = lazy(() => import("./pages/Entity"));
const Taxonomy = lazy(() => import("./pages/Taxonomy"));
const Processes = lazy(() => import("./pages/Processes"));
const Runs = lazy(() => import("./pages/Runs"));
const RunPage = lazy(() => import("./pages/Runs").then((m) => ({ default: m.RunPage })));
const Workflow = lazy(() => import("./pages/Workflow"));
const Arrangements = lazy(() => import("./pages/Arrangements"));
const Case = lazy(() => import("./pages/Case"));
const Value = lazy(() => import("./pages/Value"));
const Interventions = lazy(() => import("./pages/Interventions"));
const Analysis = lazy(() => import("./pages/Analysis"));
const Evolution = lazy(() => import("./pages/Evolution"));
const Changes = lazy(() => import("./pages/Changes"));
const Audit = lazy(() => import("./pages/Audit"));
const Admin = lazy(() => import("./pages/Admin"));
const Import = lazy(() => import("./pages/Import"));

const NAV: [string, [string, string][]][] = [
  ["کار روزانه", [["/", "میز کار"], ["/workflow", "گردش کار آورده"], ["/runs", "اجراها"], ["/changes", "درخواست‌های تغییر"]]],
  ["شناسنامه", [["/entities", "موجودیت‌ها"], ["/taxonomy", "طبقه‌بندی سرمایه"], ["/processes", "درخت فرآیند"], ["/import", "ورود از فایل"]]],
  ["ارزش و کنترل", [["/arrangements", "آرایش‌ها"], ["/value", "ارزش و اثر"], ["/interventions", "مداخلات"]]],
  ["تحلیل", [["/analysis", "محیط و قابلیت"], ["/evolution", "گراف فرگشت"]]],
  ["سامانه", [["/audit", "ممیزی"], ["/admin", "مدیریت"]]],
];

export default function App() {
  const client = useQueryClient();
  const me = useQuery<Me, ApiError>({ queryKey: ["me"], queryFn: () => call<Me>("GET", "/auth/me"), staleTime: Infinity });
  useEffect(() => {
    const out = () => client.resetQueries({ queryKey: ["me"] });
    window.addEventListener("faravar:signed-out", out);
    return () => window.removeEventListener("faravar:signed-out", out);
  }, [client]);
  if (me.isPending) return <p className="empty">در حال خواندن…</p>;
  if (me.error?.status === 401) return <Login />;
  if (me.error) return <div className="problem" role="alert">{me.error.message} <button onClick={() => me.refetch()}>تلاش دوباره</button></div>;
  return <SessionProvider me={me.data}><Shell /></SessionProvider>;
}

function Shell() {
  const { me, company, setCompany, past, toast } = useSession();
  const client = useQueryClient();
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { setMenu(false); window.scrollTo(0, 0); }, [pathname]);
  const admin = me.is_holding_admin || me.companies.some((c) => c.permissions.includes("admin"));
  async function leave() {
    await call("POST", "/auth/logout");
    client.clear();
    location.assign("/");
  }
  return (
    <div className={`shell ${past ? "past" : ""}`}>
      <a className="skip" href="#main">رفتن به محتوا</a>
      <aside className={menu ? "open" : ""}>
        <div className="brand"><img src="/favicon.svg" alt="" width="30" height="30" />فرآور</div>
        <nav aria-label="بخش‌ها">{NAV.map(([group, items]) => {
          const shown = items.filter(([to]) => (to === "/audit" ? admin : to === "/admin" ? me.is_holding_admin || admin : true));
          return shown.length > 0 && <div key={group}><h2>{group}</h2>{shown.map(([to, label]) => <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>)}</div>;
        })}</nav>
        <div className="who"><b>{me.full_name}</b><button className="text" onClick={leave}>خروج</button></div>
      </aside>
      <div className="stage">
        <div className="bar">
          <button className="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>فهرست</button>
          <label className="company">ثبت برای
            <select value={company ?? ""} onChange={(e) => setCompany(e.target.value || null)}>
              {me.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {me.is_holding && <option value="">کل هلدینگ</option>}
            </select>
          </label>
          <TimeRail />
        </div>
        <main id="main" tabIndex={-1}>
          <Suspense fallback={<p className="empty">در حال خواندن…</p>}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/entities" element={<Entities />} />
              <Route path="/entities/:id" element={<Entity />} />
              <Route path="/taxonomy" element={<Taxonomy />} />
              <Route path="/processes" element={<Processes />} />
              <Route path="/runs" element={<Runs />} />
              <Route path="/runs/:id" element={<RunPage />} />
              <Route path="/workflow" element={<Workflow />} />
              <Route path="/arrangements" element={<Arrangements />} />
              <Route path="/cases/:id" element={<Case />} />
              <Route path="/value" element={<Value />} />
              <Route path="/interventions" element={<Interventions />} />
              <Route path="/analysis" element={<Analysis />} />
              <Route path="/evolution" element={<Evolution />} />
              <Route path="/changes" element={<Changes />} />
              <Route path="/audit" element={<Audit />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="/import" element={<Import />} />
              <Route path="*" element={<Empty>این نشانی صفحه‌ای ندارد. از فهرست کنار صفحه بخشی را انتخاب کنید.</Empty>} />
            </Routes>
          </Suspense>
        </main>
      </div>
      <div className="toast" role="status" aria-live="polite">{toast}</div>
    </div>
  );
}

/** Two clocks: what was true in the world, and what the system knew. Setting either makes the whole app read-only. */
function TimeRail() {
  const { time, setTime, past } = useSession();
  const [valid, setValid] = useState("");
  const [known, setKnown] = useState("");
  const [bad, setBad] = useState(false);
  function go(e: React.FormEvent) {
    e.preventDefault();
    const v = valid ? parseJalali(valid, true) : null, k = known ? parseJalali(known, true) : null;
    const wrong = (!!valid && !v) || (!!known && !k);
    setBad(wrong);
    if (!wrong) setTime({ valid: v, known: k });
  }
  function now() { setValid(""); setKnown(""); setBad(false); setTime({ known: null, valid: null }); }
  return (
    <form className="rail" onSubmit={go} aria-label="سفر در زمان">
      <label>وضعیت در تاریخ<input value={valid} onChange={(e) => setValid(e.target.value)} placeholder="اکنون" size={11} aria-invalid={bad || undefined} /></label>
      <label>با دانسته‌های<input value={known} onChange={(e) => setKnown(e.target.value)} placeholder="اکنون" size={11} aria-invalid={bad || undefined} /></label>
      <button>نمایش</button>
      {past && <button type="button" className="primary" onClick={now}>بازگشت به اکنون</button>}
      {bad && <small className="wrong" role="alert">تاریخ شمسی بنویسید، مانند ۱۴۰۵/۰۹/۳۰</small>}
      {past && !bad && <small>نمای گذشته، فقط خواندنی{time.valid && `؛ وضعیت ${jdate(time.valid)}`}{time.known && `؛ دانسته‌های ${jdate(time.known)}`}</small>}
    </form>
  );
}
