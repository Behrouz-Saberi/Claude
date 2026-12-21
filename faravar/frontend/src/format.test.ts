import { describe, expect, it } from "vitest";
import { jdate, jdatetime, num, parseJalali, parseNumber, rial } from "./format";

describe("Jalali dates", () => {
  it("round trips in Tehran time", () => {
    for (const d of ["۱۴۰۵/۰۱/۰۱", "۱۴۰۳/۱۲/۳۰", "۱۴۰۵/۰۹/۳۰", "۱۳۹۹/۰۶/۳۱"]) expect(jdate(parseJalali(d))).toBe(d);
    expect(jdatetime(parseJalali("1405/09/30 14:05"))).toBe("۱۴۰۵/۰۹/۳۰، ۱۴:۰۵");
  });
  it("starts the day at midnight in Tehran, with and without daylight saving", () => {
    expect(parseJalali("1405/01/01")).toBe("2026-03-20T20:30:00.000Z");
    expect(parseJalali("1400/04/01")).toBe("2021-06-21T19:30:00.000Z");
    expect(parseJalali("1405/01/01", true)).toBe("2026-03-21T20:29:59.000Z");
  });
  it("refuses what is not a date", () => {
    for (const d of ["1404/12/30", "1405/13/01", "2026/01/01", "1405/01/01 25:00", "سلام", ""]) expect(parseJalali(d)).toBeNull();
  });
});

describe("numbers", () => {
  it("reads what people type", () => {
    expect(parseNumber("۱٬۲۰۰٫۵")).toBe("1200.5");
    expect(parseNumber("1,200")).toBe("1200");
    expect(parseNumber("۱۲ عدد")).toBeNull();
  });
  it("never rounds money or turns unknown into zero", () => {
    expect(rial("99999999999999999999")).toBe("۹۹٬۹۹۹٬۹۹۹٬۹۹۹٬۹۹۹٬۹۹۹٬۹۹۹ ریال");
    expect(rial(null)).toBe("نامعلوم");
    expect(num(null)).toBe("—");
  });
});
