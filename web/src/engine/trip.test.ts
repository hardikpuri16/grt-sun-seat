import { describe, expect, it } from "vitest";
import calendarJson from "../../public/data/calendar.json";
import route7Json from "../../public/data/routes/7.json";
import { headingAt } from "./geo";
import { firstWednesday } from "./__fixtures__/feedDate";
import { gtfsToMs, localToUtcMs, localYmd } from "./time";
import { buildRide, departuresBetween } from "./trip";
import type { Calendar, RouteDoc, ShapeDoc } from "./types";

const LAT0 = 43.45;
const M_LAT = 1 / 111_195; // deg per metre north
const M_LON = 1 / (111_195 * Math.cos((LAT0 * Math.PI) / 180));

/** 1 km north then 1 km east. Stops A (start), B (corner), C (end). */
function lShapedRoute(): { doc: RouteDoc; cal: Calendar } {
  const shape: ShapeDoc = {
    lat: [LAT0, LAT0 + 1000 * M_LAT, LAT0 + 1000 * M_LAT],
    lon: [-80.5, -80.5, -80.5 + 1000 * M_LON],
    cum: [0, 1000, 2000],
    hdg: [0, 90],
  };
  const doc: RouteDoc = {
    route_id: "X",
    short_name: "X",
    long_name: "Test",
    shapes: { S: shape },
    stops: {
      A: { name: "A", lat: shape.lat[0]!, lon: shape.lon[0]! },
      B: { name: "B", lat: shape.lat[1]!, lon: shape.lon[1]! },
      C: { name: "C", lat: shape.lat[2]!, lon: shape.lon[2]! },
    },
    services: ["WK"],
    patterns: [
      {
        id: 0,
        direction_id: 0,
        shape_id: "S",
        headsigns: ["East"],
        stops: ["A", "B", "C"],
        dist: [0, 1000, 2000],
        proj_max_m: 0,
        // 23:58 departure, arrive B 24:00, dwell to 24:01, arrive C 24:03
        timings: [{ a: [0, 120, 300], d: [0, 180, 300] }],
        trips: [["t1", 0, 23 * 3600 + 58 * 60, 0, 0]],
      },
    ],
  };
  return { doc, cal: { WK: ["20261111"] } };
}

describe("buildRide (synthetic)", () => {
  const { doc } = lShapedRoute();
  const dep = { patternId: 0, tripIndex: 0, serviceDate: "20261111", stopIndex: 0 };
  const ride = buildRide(doc, dep, { alightIndex: 2 });

  it("starts at departure and ends at arrival, crossing midnight", () => {
    expect(ride.startMs).toBe(gtfsToMs("20261111", 23 * 3600 + 58 * 60));
    expect(ride.endMs).toBe(gtfsToMs("20261111", 24 * 3600 + 3 * 60));
    expect(localYmd(ride.endMs)).toBe("20261112");
  });
  it("timestamps are strictly increasing and durations add up", () => {
    for (let i = 1; i < ride.samples.length; i++) expect(ride.samples[i]!.t).toBeGreaterThan(ride.samples[i - 1]!.t);
    const total = ride.samples.reduce((a, s) => a + s.dt, 0);
    expect(total).toBeCloseTo((ride.endMs - ride.startMs) / 1000, 6);
    expect(ride.samples[0]!.t).toBeGreaterThan(ride.startMs);
    expect(ride.samples.at(-1)!.t).toBeLessThan(ride.endMs);
  });
  it("respects the 10 s / 10 m step limits", () => {
    for (const s of ride.samples) expect(s.dt).toBeLessThanOrEqual(10 + 1e-9);
    // 1000 m in 120 s -> at least 100 samples on the first leg
    expect(ride.samples.filter((s) => s.s < 1000 && !s.dwell).length).toBeGreaterThanOrEqual(100);
  });
  it("includes dwell time as stationary samples at the stop", () => {
    const dwell = ride.samples.filter((s) => s.dwell);
    expect(dwell.reduce((a, s) => a + s.dt, 0)).toBeCloseTo(60, 6);
    expect(dwell.every((s) => s.s === 1000)).toBe(true);
  });
  it("headings follow the shape: north, then east", () => {
    expect(ride.samples[5]!.heading).toBeCloseTo(0, 0);
    expect(ride.samples.at(-5)!.heading).toBeCloseTo(90, 0);
  });
  it("minutes mode truncates the ride", () => {
    const short = buildRide(doc, dep, { mode: "minutes", maxMinutes: 1 });
    expect(short.endMs - short.startMs).toBe(60_000);
    expect(short.samples.at(-1)!.s).toBeLessThan(1000);
  });
  it("rejects alighting at or before boarding", () => {
    expect(() => buildRide(doc, { ...dep, stopIndex: 1 }, { alightIndex: 1 })).toThrow();
  });
});

describe("departuresBetween (synthetic)", () => {
  const { doc, cal } = lShapedRoute();
  it("finds an after-midnight departure under the previous service day", () => {
    const from = Date.parse("2026-11-12T05:00:00Z"); // 00:00 local on the 12th
    const deps = departuresBetween(doc, cal, "B", from, from + 30 * 60_000);
    expect(deps).toHaveLength(1);
    expect(deps[0]!.serviceDate).toBe("20261111");
    expect(deps[0]!.departureMs).toBe(gtfsToMs("20261111", 24 * 3600 + 60));
  });
  it("never offers the last stop as a boarding point", () => {
    const from = Date.parse("2026-11-11T00:00:00Z");
    expect(departuresBetween(doc, cal, "C", from, from + 2 * 86400_000)).toHaveLength(0);
  });
  it("respects the service calendar", () => {
    const from = Date.parse("2026-11-13T00:00:00Z");
    expect(departuresBetween(doc, cal, "A", from, from + 86400_000)).toHaveLength(0);
  });
});

describe("headingAt smoothing", () => {
  it("ignores a sub-metre sideways jog", () => {
    const shape: ShapeDoc = {
      lat: [LAT0, LAT0 + 50 * M_LAT, LAT0 + 50.3 * M_LAT, LAT0 + 100 * M_LAT],
      lon: [-80.5, -80.5, -80.5 + 0.5 * M_LON, -80.5],
      cum: [0, 50, 50.6, 100.6],
      hdg: [0, 60, 0],
    };
    expect(Math.abs(headingAt(shape, 50.3))).toBeLessThan(3);
  });
});

describe("real data: route 7", () => {
  const doc = route7Json as unknown as RouteDoc;
  const cal = calendarJson as Calendar;
  const p = doc.patterns[0]!;
  const firstStop = p.stops[0]!;
  // a Wednesday inside the feed window, 07:00-09:00 local
  const from = localToUtcMs(...firstWednesday(cal), 7, 0, 0);
  const deps = departuresBetween(doc, cal, firstStop, from, from + 2 * 3600_000);

  it("has departures, sorted", () => {
    expect(deps.length).toBeGreaterThan(0);
    for (let i = 1; i < deps.length; i++) expect(deps[i]!.departureMs).toBeGreaterThanOrEqual(deps[i - 1]!.departureMs);
  });
  it("ride start/end match the scheduled stop times", () => {
    const d = deps.find((x) => x.patternId === p.id && x.stopIndex === 0)!;
    const ride = buildRide(doc, d);
    const row = p.trips[d.tripIndex]!;
    const t = p.timings[row[3]]!;
    expect(ride.startMs).toBe(gtfsToMs(d.serviceDate, row[2] + (t.d ?? t.a)[0]!));
    expect(ride.endMs).toBe(gtfsToMs(d.serviceDate, row[2] + t.a.at(-1)!));
    const total = ride.samples.reduce((a, s) => a + s.dt, 0);
    expect(total).toBeCloseTo((ride.endMs - ride.startMs) / 1000, 3);
    for (let i = 1; i < ride.samples.length; i++) expect(ride.samples[i]!.t).toBeGreaterThan(ride.samples[i - 1]!.t);
    for (const s of ride.samples) expect(s.heading >= 0 && s.heading < 360).toBe(true);
  });
});
