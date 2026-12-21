import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { call, type ApiError } from "../api";
import { Problem } from "../ui";

export default function Login() {
  const client = useQueryClient();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await call("POST", "/auth/login", { username: f.get("username"), password: f.get("password") });
      await client.resetQueries();
    } catch (x) { setError(x as ApiError); } finally { setBusy(false); }
  }
  return (
    <main className="login">
      <div className="login-art" aria-hidden="true">
        <span className="box processing">گرانول</span><i /><span className="box processing">تزریق</span><i /><span className="box link">حمل</span><i /><span className="box processing">مونتاژ</span>
      </div>
      <form onSubmit={send}>
        <h1>فرآور</h1>
        <p>نظام ثبت سرمایه، فرآیند و ارزش هلدینگ</p>
        <div className="field"><label htmlFor="u">نام کاربری</label><input id="u" name="username" autoComplete="username" dir="ltr" required autoFocus /></div>
        <div className="field"><label htmlFor="p">رمز عبور</label><input id="p" name="password" type="password" autoComplete="current-password" dir="ltr" required /></div>
        {error && <Problem error={error} />}
        <button className="primary" disabled={busy}>{busy ? "در حال ورود…" : "ورود"}</button>
      </form>
    </main>
  );
}
