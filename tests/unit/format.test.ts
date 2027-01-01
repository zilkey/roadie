import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
const expect = <T,>(a: T) => ({ toBe: (b: T) => assert.equal(a, b) });
import { date, dateRange, dateYear, duration, durationParts, longDate, longDateYear, money, monthLabel } from "@/lib/format";

// Dates here are written out, and the app adds the year once it has passed: the clock stays in 2026.
mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-10T18:00:00Z") });

describe("date", () => {
  it("writes a day without shifting it, whatever the machine's zone", () => {
    const was = process.env.TZ;
    for (const tz of ["UTC", "America/Denver", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
      process.env.TZ = tz;
      expect(date("2026-12-30")).toBe("Dec 30");
      expect(date("2026-01-01", { year: true })).toBe("Jan 1, 2026");
      expect(longDate("2026-12-30")).toBe("Wed, Dec 30");
      expect(longDateYear("2027-01-01")).toBe("Fri, Jan 1, 2027");
    }
    process.env.TZ = was;
  });
  it("variants", () => {
    expect(dateYear("2026-12-30")).toBe("Dec 30, 2026");
    expect(date("2026-12-30", { year: "2-digit" })).toBe("Dec 30, 26");
    expect(date("2026-12-30", { month: "long", weekday: "long" })).toBe("Wednesday, December 30");
  });
  it("reads an instant in the given zone", () => {
    expect(date("2026-12-31T03:00:00Z", { zone: "America/Denver" })).toBe("Dec 30");
    expect(date("2026-12-31T03:00:00Z", { zone: "UTC" })).toBe("Dec 31");
    expect(date("2026-12-31T15:30:00Z", { zone: "UTC", time: true })).toBe("Dec 31, 3:30 PM");
  });
  it("is empty for nothing or junk", () => {
    expect(date("")).toBe("");
    expect(date(undefined)).toBe("");
    expect(date("nope")).toBe("");
  });
});

describe("dateRange", () => {
  it("collapses what the two ends share", () => {
    expect(dateRange("2027-03-09", "2027-03-14")).toBe("Mar 9–14, 2027");
    expect(dateRange("2027-03-30", "2027-04-02")).toBe("Mar 30 – Apr 2, 2027");
    expect(dateRange("2026-12-30", "2027-01-02")).toBe("Dec 30, 2026 – Jan 2, 2027");
    expect(dateRange("2027-03-09", "2027-03-09")).toBe("Mar 9, 2027");
  });
  it("one end or none", () => {
    expect(dateRange("2027-03-09")).toBe("From Mar 9, 2027");
    expect(dateRange(undefined, "2027-03-14")).toBe("Until Mar 14, 2027");
    expect(dateRange()).toBe("No dates yet");
  });
});

describe("monthLabel", () => {
  it("names a month key", () => {
    expect(monthLabel("2026-12")).toBe("Dec 2026");
    expect(monthLabel("2026-12", { long: true })).toBe("December 2026");
    expect(monthLabel("2026-12", { noYear: true })).toBe("Dec");
  });
});

describe("money", () => {
  it("always shows cents by default", () => {
    expect(money(0)).toBe("$0.00");
    expect(money(123450)).toBe("$1,234.50");
    expect(money(-1200)).toBe("-$12.00");
  });
  it("auto drops whole-dollar cents", () => {
    expect(money(1200, { cents: "auto" })).toBe("$12");
    expect(money(1250, { cents: "auto" })).toBe("$12.50");
    expect(money(123400, { cents: "auto", group: false })).toBe("$1234");
  });
  it("never rounds to whole dollars; blankZero", () => {
    expect(money(123450, { cents: "never" })).toBe("$1,235");
    expect(money(-5000, { cents: "never" })).toBe("-$50");
    expect(money(0, { cents: "never", blankZero: true })).toBe("");
  });
});

it("duration: minutes under 2 hours, then whole or half hours", () => {
  assert.equal(duration(0), "0 min");
  assert.equal(duration(45 * 60), "45 min");
  assert.equal(duration(0.8 * 3600), "48 min");
  assert.equal(duration(119 * 60), "119 min");
  assert.equal(duration(2 * 3600), "2 hours");
  assert.equal(duration(3.4 * 3600), "3.5 hours");
  assert.equal(duration(3.2 * 3600), "3 hours");
  assert.equal(duration(312.4 * 3600), "312 hours");
  assert.equal(duration(1204 * 3600), "1,204 hours");
  assert.deepEqual(durationParts(45 * 60), { value: 45, text: "45", unit: "min" });
  assert.deepEqual(durationParts(3.5 * 3600), { value: 3.5, text: "3.5", unit: "hours" });
});
