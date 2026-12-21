import { isValidJalaaliDate, toGregorian } from "jalaali-js";

const TZ = "Asia/Tehran";

/** Persian and Arabic digits to Latin, for anything that is sent or parsed. */
export const latin = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

const dateFmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-arabext", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("fa-IR-u-nu-arabext", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const part = (parts: Intl.DateTimeFormatPart[], t: string) => parts.find((p) => p.type === t)!.value;

export function jdate(iso?: string | null): string {
  if (!iso) return "—";
  const p = dateFmt.formatToParts(new Date(iso));
  return `${part(p, "year")}/${part(p, "month")}/${part(p, "day")}`;
}
export const jdatetime = (iso?: string | null) => (iso ? `${jdate(iso)}، ${timeFmt.format(new Date(iso))}` : "—");

/** Tehran wall clock minus UTC at an instant. Iran kept daylight saving time until 2022, so it is not a constant. */
function offset(utc: number): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(utc));
  const n = (t: string) => Number(part(p, t));
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - utc;
}

/** «۱۴۰۵/۰۹/۳۰» or «۱۴۰۵/۰۹/۳۰ ۱۴:۳۰», Tehran time, to ISO. Null when it is not a real date. */
export function parseJalali(input: string, endOfDay = false): string | null {
  const m = latin(input.trim()).match(/^(1[2-5]\d\d)[/\-.](\d{1,2})[/\-.](\d{1,2})(?:[\s،,]+(\d{1,2}):(\d{2}))?$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!isValidJalaaliDate(y, mo, d)) return null;
  let [h, min, s] = m[4] ? [Number(m[4]), Number(m[5]), 0] : endOfDay ? [23, 59, 59] : [0, 0, 0];
  if (h > 23 || min > 59) return null;
  const g = toGregorian(y, mo, d);
  const wall = Date.UTC(g.gy, g.gm - 1, g.gd, h, min, s);
  return new Date(wall - offset(wall - offset(wall))).toISOString();
}

export function num(v: unknown, digits = 4): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  return Number.isFinite(n) ? new Intl.NumberFormat("fa-IR", { maximumFractionDigits: digits }).format(n) : String(v);
}
/** Whole Rials, straight from the digits, so amounts beyond 2^53 keep every digit. */
export function rial(v: unknown): string {
  if (v === null || v === undefined) return "نامعلوم";
  const text = typeof v === "number" ? (Number.isSafeInteger(v) ? String(v) : BigInt(Math.round(v)).toString()) : String(v).split(".")[0];
  return `${new Intl.NumberFormat("fa-IR").format(BigInt(text))} ریال`;
}
export const percent = (v: unknown) =>
  v === null || v === undefined ? "—" : new Intl.NumberFormat("fa-IR", { style: "percent", maximumFractionDigits: 1 }).format(Number(v));

/** A number typed with Persian digits, thousands separators or «٫». Null when it is not a number. */
export function parseNumber(input: string): string | null {
  const s = latin(input.trim()).replace(/[٬,\s]/g, "").replace("٫", ".");
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null;
}
export function show(v: unknown): string {
  if (v === null || v === undefined) return "نامعلوم";
  if (typeof v === "number") return num(v);
  if (typeof v === "boolean") return v ? "بله" : "خیر";
  return typeof v === "string" ? v : JSON.stringify(v);
}
