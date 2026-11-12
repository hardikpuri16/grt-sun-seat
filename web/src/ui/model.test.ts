import { describe, expect, it } from "vitest";
import type { TimelineStep } from "../engine/exposure";
import {
  atToMs,
  binTimeline,
  bucketOf,
  decodeState,
  DEFAULT_STATE,
  encodeState,
  formatClock,
  joinAt,
  localDayRange,
  msToAt,
  rampColor,
  splitAt,
  summarize,
  summaryText,
  textOn,
} from "./model";

describe("colour scales", () => {
  it("buckets at the thresholds", () => {
    expect(bucketOf(0)).toBe("low");
    expect(bucketOf(14.9)).toBe("low");
    expect(bucketOf(15)).toBe("medium");
    expect(bucketOf(40)).toBe("medium");
    expect(bucketOf(40.1)).toBe("high");
  });
  it("ramp hits its end stops and clamps", () => {
    expect(rampColor(0)).toBe("#d9e5f7");
    expect(rampColor(-5)).toBe("#d9e5f7");
    expect(rampColor(100)).toBe("#c2410c");
    expect(rampColor(250)).toBe("#c2410c");
    expect(rampColor(40)).toBe("#f59e0b");
  });
  it("text contrast flips on dark fills", () => {
    expect(textOn("#d9e5f7")).toBe("#1b1b1b");
    expect(textOn("#c2410c")).toBe("#ffffff");
  });
});

const step = (t: number, dt: number, side: TimelineStep["side"], left: number, right: number): TimelineStep => ({
  t,
  dt,
  azimuth: 0,
  elevation: side ? 20 : -5,
  rel: 0,
  side,
  litFrac: { left, right },
});

describe("timeline", () => {
  it("bins dt-weighted", () => {
    const steps = [step(5_000, 10, "left", 1, 0), step(15_000, 10, "left", 0, 0), step(25_000, 10, null, 0, 0)];
    const bins = binTimeline(steps, 0, 30_000, 3);
    expect(bins.map((b) => b.left)).toEqual([1, 0, 0]);
    expect(bins.map((b) => b.sunUp)).toEqual([1, 1, 0]);
    const two = binTimeline(steps, 0, 30_000, 1);
    expect(two[0]!.left).toBeCloseTo(1 / 3);
  });
  it("summarizes side and sun-up share", () => {
    const steps = [step(0, 60, "left", 1, 0), step(0, 60, "left", 1, 0), step(0, 60, "right", 0, 1), step(0, 60, null, 0, 0)];
    const s = summarize(steps);
    expect(s.minutes).toBe(4);
    expect(s.sunUpFrac).toBe(0.75);
    expect(s.leftFrac).toBeCloseTo(2 / 3);
    expect(summaryText(s)).toBe("4 min ride · sun up 75% of it · sun on your left 67% of the time");
    expect(summaryText(summarize([step(0, 600, null, 0, 0)]))).toBe("10 min ride · sun is down the whole ride");
  });
});

describe("time helpers", () => {
  it("local day range is 24 h normally and 25 h on fall-back day", () => {
    const [a, b] = localDayRange("20261118");
    expect(b - a).toBe(24 * 3600e3);
    const [c, d] = localDayRange("20261101");
    expect(d - c).toBe(25 * 3600e3);
    expect(formatClock(a)).toBe("12:00 am");
    expect(formatClock(a + 15.5 * 3600e3)).toBe("3:30 pm");
  });
});

describe("URL state", () => {
  it("round-trips", () => {
    const s = {
      ...DEFAULT_STATE,
      from: "Fairway Station",
      to: "#2585",
      at: "20261118T1530",
      routes: ["7", "201"],
      bus: "7|4223589@20261118#3",
      occ: 20,
      scale: "continuous" as const,
    };
    expect(decodeState("#" + encodeState(s))).toEqual(s);
  });
  it("defaults are omitted and garbage ignored", () => {
    expect(encodeState(DEFAULT_STATE)).toBe("");
    expect(decodeState("#o=abc&at=2026&from=%20")).toEqual(DEFAULT_STATE);
  });
  it("converts date-times", () => {
    expect(splitAt("20261118T0905")).toEqual({ date: "2026-11-18", time: "09:05" });
    expect(joinAt("2026-11-18", "09:05")).toBe("20261118T0905");
    expect(msToAt(atToMs("20261118T1530"))).toBe("20261118T1530");
    expect(formatClock(atToMs("20261118T1530"))).toBe("3:30 pm");
  });
});
