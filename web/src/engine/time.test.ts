import { describe, expect, it } from "vitest";
import { addDays, gtfsToMs, localYmd, serviceDayStartMs, tzOffsetMinutes } from "./time";

describe("America/Toronto service-day time", () => {
  it("offset is EST in November, EDT in July", () => {
    expect(tzOffsetMinutes(Date.parse("2026-11-11T12:00:00Z"))).toBe(-300);
    expect(tzOffsetMinutes(Date.parse("2026-07-01T12:00:00Z"))).toBe(-240);
  });
  it("normal day: 08:00:00 is 08:00 local", () => {
    expect(gtfsToMs("20261111", 8 * 3600)).toBe(Date.parse("2026-11-11T13:00:00Z"));
  });
  it("spring-forward day uses noon minus 12 h (08:00 EDT, not 09:00)", () => {
    // 2027-03-14: clocks jump 02:00 EST -> 03:00 EDT
    expect(serviceDayStartMs("20270314")).toBe(Date.parse("2027-03-14T04:00:00Z")); // 23:00 EST on the 13th
    expect(gtfsToMs("20270314", 8 * 3600)).toBe(Date.parse("2027-03-14T12:00:00Z"));
  });
  it("fall-back day uses noon minus 12 h (08:00 EST, not 07:00)", () => {
    // 2026-11-01: clocks fall back 02:00 EDT -> 01:00 EST
    expect(gtfsToMs("20261101", 8 * 3600)).toBe(Date.parse("2026-11-01T13:00:00Z"));
  });
  it("times past 24:00 land on the next calendar day", () => {
    const ms = gtfsToMs("20261111", 25 * 3600 + 10 * 60);
    expect(ms).toBe(Date.parse("2026-11-12T06:10:00Z"));
    expect(localYmd(ms)).toBe("20261112");
  });
  it("addDays crosses month/year boundaries", () => {
    expect(addDays("20261231", 1)).toBe("20270101");
    expect(addDays("20270301", -1)).toBe("20270228");
  });
});
