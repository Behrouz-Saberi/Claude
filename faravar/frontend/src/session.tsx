import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Row } from "./api";

export interface Time { known: string | null; valid: string | null }
export interface Me extends Row {
  id: string; full_name: string; entity_id: string | null; clearance: number; is_holding: boolean; is_holding_admin: boolean;
  companies: { id: string; name: string; permissions: string[] }[];
}
interface Session {
  me: Me; company: string | null; setCompany: (id: string | null) => void; time: Time; setTime: (t: Time) => void; past: boolean;
  can: (permission: string, company?: string | null) => boolean; companyName: (id: string | null) => string;
  toast: string | null; notify: (text: string) => void;
}
const Ctx = createContext<Session | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ me, children }: { me: Me; children: ReactNode }) {
  const [company, setCompany] = useState<string | null>(me.companies[0]?.id ?? null);
  const [time, setTime] = useState<Time>({ known: null, valid: null });
  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((t) => (t === text ? null : t)), 4000);
  }, []);
  const past = !!(time.known || time.valid);
  const value = useMemo<Session>(() => ({
    me, company, setCompany, time, setTime, past, toast, notify,
    // The past is read-only: a form filled in from old data must not be sent as if it were current.
    can: (p, c = company) => !past && (me.is_holding_admin || !!me.companies.find((x) => x.id === c)?.permissions.includes(p)),
    companyName: (id) => (id ? me.companies.find((c) => c.id === id)?.name ?? "شرکت دیگر" : "کل هلدینگ"),
  }), [me, company, time, past, toast, notify]);
  return <Ctx value={value}>{children}</Ctx>;
}
