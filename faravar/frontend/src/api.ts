import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "./session";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export interface Page { total: number; items: Row[] }
export type Params = Record<string, string | number | boolean | null | undefined>;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public detail: Row | null) {
    super(message);
  }
}

export async function call<T = Row>(method: string, path: string, body?: unknown, params: Params = {}): Promise<T> {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
  const form = body instanceof FormData;
  let r: Response;
  try {
    r = await fetch(`/api/v1${path}${q.size ? `?${q}` : ""}`, {
      method, credentials: "same-origin",
      headers: body && !form ? { "Content-Type": "application/json" } : undefined,
      body: body ? (form ? (body as FormData) : JSON.stringify(body)) : undefined,
    });
  } catch {
    throw new ApiError(0, "NETWORK", "ارتباط با سرور برقرار نشد. اتصال شبکه را بررسی کنید و دوباره بفرستید.", null);
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith("/auth")) window.dispatchEvent(new Event("faravar:signed-out"));
    throw new ApiError(r.status, data?.code ?? "SERVER", data?.message_fa ?? "سرور پاسخ نداد. چند لحظه بعد دوباره تلاش کنید.", data?.detail ?? null);
  }
  return data as T;
}

/** A read. Follows the time rail unless `now` is set for reads that only make sense in the present. */
export function useGet<T = Row>(path: string | null, params: Params = {}, now = false) {
  const { time } = useSession();
  const all = now ? params : { ...params, known_at: time.known, valid_at: time.valid };
  return useQuery<T, ApiError>({ queryKey: [path, all], queryFn: () => call<T>("GET", path!, undefined, all), enabled: !!path });
}

/** A write. Everything on screen is refetched, because one record shows up in many views. */
export function useAct(done?: string) {
  const client = useQueryClient();
  const { notify } = useSession();
  return useMutation<Row, ApiError, { path: string; body?: unknown; method?: string }>({
    mutationFn: ({ path, body, method = "POST" }) => call(method, path, body ?? {}),
    onSuccess: () => {
      if (done) notify(done);
      return client.invalidateQueries();
    },
  });
}
