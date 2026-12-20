import { describe, expect, it } from "vitest";
import calendarJson from "../../public/data/calendar.json";
import route7Json from "../../public/data/routes/7.json";
import stopsJson from "../../public/data/stops.json";
import { firstWednesday } from "../engine/__fixtures__/feedDate";
import { localToUtcMs } from "../engine/time";
import type { Calendar, PatternDoc, RouteDoc } from "../engine/types";
import { cardTip, findLegs, placeKey, reachablePlaces, resolvePlace, routesAt, searchPlaces, type StopIndex } from "./find";

const idx = stopsJson as unknown as StopIndex;
const route7 = route7Json as unknown as RouteDoc;
const calendar = calendarJson as Calendar;

// Synthetic route: A -> B -> C -> B -> D (passes B twice) on service "S", plus pattern C -> B.
const pat = (id: number, stops: string[], t0s: number[], dir = 0): PatternDoc => ({
  id,
  direction_id: dir,
  shape_id: "s",
  headsigns: [`H${id}`],
  stops,
  dist: stops.map((_, i) => i * 100),
  proj_max_m: 0,
  timings: [{ a: stops.map((_, i) => i * 300) }],
  trips: t0s.map((t0, i) => [`p${id}t${i}`, 0, t0, 0, 0] as [string, number, number, number, number]),
});
const doc: RouteDoc = {
  route_id: "X",
  short_name: "X",
  long_name: "Test",
  shapes: {},
  stops: {},
  services: ["S"],
  patterns: [pat(0, ["A", "B", "C", "B", "D"], [8 * 3600, 9 * 3600]), pat(1, ["C", "B"], [8 * 3600 + 600], 1)],
};
const cal: Calendar = { S: ["20261118"] };
const day = localToUtcMs(2026, 11, 18, 0, 0, 0);
const miniIdx: StopIndex = {
  places: [
    ["Alpha", ["A"]],
    ["Bravo", ["B"]],
    ["Charlie", ["C"]],
    ["Delta", ["D"]],
  ],
  stops: {
    A: { lat: 0, lon: 0, routes: ["X"] },
    B: { lat: 0, lon: 0, routes: ["X"] },
    C: { lat: 0, lon: 0, routes: ["X"], code: "4242" },
    D: { lat: 0, lon: 0, routes: ["X"] },
  },
};

describe("places", () => {
  it("resolves names case-insensitively and stop numbers", () => {
    expect(resolvePlace(miniIdx, "  bravo ")).toEqual({ name: "Bravo", stopIds: ["B"], single: false });
    expect(resolvePlace(miniIdx, "4242")).toEqual({ name: "Charlie", stopIds: ["C"], single: true });
    expect(resolvePlace(miniIdx, "#4242")?.stopIds).toEqual(["C"]);
    expect(resolvePlace(miniIdx, "Brav")).toBeNull();
  });
  it("placeKey round-trips", () => {
    for (const t of ["Bravo", "4242"]) {
      const p = resolvePlace(miniIdx, t)!;
      expect(resolvePlace(miniIdx, placeKey(p))).toEqual(p);
    }
  });
  it("real index: a station groups its platforms", () => {
    const p = resolvePlace(idx, "fairway station")!;
    expect(p.stopIds.length).toBeGreaterThan(3);
    expect(routesAt(idx, p.stopIds, ["7", "8", "999"])).toContain("7");
  });
});

describe("reachable destinations", () => {
  it("lists later stops on any pattern, minus the origin", () => {
    expect(reachablePlaces([doc], miniIdx, ["C"])).toEqual(["Bravo", "Delta"]);
    expect(reachablePlaces([doc], miniIdx, ["B"])).toEqual(["Charlie", "Delta"]);
  });
});

describe("findLegs", () => {
  it("infers direction from origin and destination", () => {
    const legs = findLegs([doc], cal, ["C"], ["B"], day, day + 86400e3);
    // pattern 0 (C at 2 -> B at 3) and pattern 1 (C -> B), sorted by time
    expect(legs.map((l) => [l.dep.patternId, l.alightIndex])).toEqual([
      [0, 3],
      [1, 1],
      [0, 3],
    ]);
    expect(legs[1]!.arriveMs! - legs[1]!.dep.departureMs).toBe(300e3);
  });
  it("loop: keeps the boarding with the shortest ride", () => {
    const legs = findLegs([doc], cal, ["B"], ["D"], day, day + 86400e3);
    // B is visited at index 1 and 3; boarding at 3 reaches D in 5 min instead of 15
    expect(legs.every((l) => l.dep.stopIndex === 3 && l.alightIndex === 4)).toBe(true);
    expect(legs).toHaveLength(2);
  });
  it("no destination: each trip once, all directions", () => {
    const legs = findLegs([doc], cal, ["B"], null, day, day + 86400e3);
    expect(legs.map((l) => [l.dep.tripId, l.dep.stopIndex])).toEqual([
      ["p0t0", 1],
      ["p0t1", 1],
    ]); // pattern 1 ends at B; each trip once, at its first pass
    expect(legs.every((l) => l.alightIndex === null)).toBe(true);
  });
  it("real route 7: Fairway -> Conestoga on a Wednesday afternoon", () => {
    const from = resolvePlace(idx, "Fairway Station")!;
    const to = resolvePlace(idx, "Conestoga Station")!;
    const t0 = localToUtcMs(...firstWednesday(calendar), 15, 0, 0);
    const legs = findLegs([route7], calendar, from.stopIds, to.stopIds, t0, t0 + 3600e3);
    expect(legs.length).toBeGreaterThan(2);
    for (const l of legs) {
      expect(l.dep.directionId).toBe(0);
      expect(l.arriveMs!).toBeGreaterThan(l.dep.departureMs);
    }
    const back = findLegs([route7], calendar, to.stopIds, from.stopIds, t0, t0 + 3600e3);
    expect(back.every((l) => l.dep.directionId === 1)).toBe(true);
  });
});

describe("cardTip", () => {
  it("formats each kind", () => {
    expect(cardTip({ kind: "negligible", text: "" })).toMatch(/won't matter/);
    expect(
      cardTip({ kind: "side", text: "", side: "right", pos: "window", rows: [7, 10], seatIds: [], sideMeans: { left: 1, right: 0 } }),
    ).toBe("Sit right, window, rows 7–10");
  });
});

describe("searchPlaces", () => {
  const names = idx.places.map(([n]) => n);
  const label = (r: string[]) => `Routes ${r.join(" · ")}`;
  it("puts prefix matches first and requires every word", () => {
    const res = searchPlaces(idx, names, "fairway st", label);
    expect(res[0]!.value).toBe("Fairway Station");
    expect(res[0]!.detail).toMatch(/^Routes .*7/);
    expect(res.every((r) => /fairway/i.test(r.label) && /st/i.test(r.label))).toBe(true);
    expect(searchPlaces(idx, names, "  ", label)).toEqual([]);
    // busier places first within a tier: the station beats small "Fairway / …" stops
    expect(searchPlaces(idx, names, "fairway", label)[0]!.value).toBe("Fairway Station");
  });
  it("matches words in any order", () => {
    const a = searchPlaces(idx, names, "king fairway", label).map((r) => r.value);
    const b = searchPlaces(idx, names, "fairway king", label).map((r) => r.value);
    expect(a.length).toBeGreaterThan(0);
    expect(new Set(a)).toEqual(new Set(b));
  });
  it("offers stop numbers as single stops that resolve back", () => {
    const res = searchPlaces(idx, names, "1000", label);
    expect(res[0]!.value).toBe("#1000");
    expect(resolvePlace(idx, res[0]!.value)?.stopIds).toEqual(["1000"]);
  });
  it("respects the limit", () => {
    expect(searchPlaces(idx, names, "a", label, 5)).toHaveLength(5);
  });
});
