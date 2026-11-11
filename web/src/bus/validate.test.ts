import { describe, expect, it } from "vitest";
import { testBus } from "../engine/__fixtures__/testBus";
import type { BusGeometry } from "../engine/types";
import generic40 from "./generic40.json";
import { loadBus, validateBus } from "./validate";

describe("generic40.json", () => {
  const bus = generic40 as unknown as BusGeometry;
  it("passes validation", () => {
    expect(validateBus(bus)).toEqual([]);
  });
  it("has 41 seats on both sides with a raised rear section", () => {
    expect(bus.seats).toHaveLength(41);
    expect(bus.seats.some((s) => s.side === "left")).toBe(true);
    expect(bus.seats.some((s) => s.side === "right")).toBe(true);
    expect(bus.seats.filter((s) => (s.floor_z ?? 0) > 0).length).toBeGreaterThan(10);
  });
  it("has door glass on the right side only", () => {
    expect(bus.side_glazing.right.filter((g) => g.kind === "door")).toHaveLength(2);
    expect(bus.side_glazing.left.filter((g) => g.kind === "door")).toHaveLength(0);
  });
  it("records provenance", () => {
    expect((generic40 as { provenance?: unknown }).provenance).toBeTruthy();
  });
});

describe("validateBus catches mistakes", () => {
  const mutate = (fn: (b: BusGeometry) => void) => {
    const b = structuredClone(testBus());
    fn(b);
    return validateBus(b);
  };
  it("accepts the test bus", () => {
    expect(mutate(() => {})).toEqual([]);
  });
  it("overlapping glazing", () => {
    expect(mutate((b) => (b.side_glazing.left[1]!.x_start = 5.0)).join()).toMatch(/overlaps/);
  });
  it("seat outside the bus", () => {
    expect(mutate((b) => (b.seats[0]!.x = 12)).join()).toMatch(/outside bus length/);
  });
  it("seat depth beyond the centreline", () => {
    expect(mutate((b) => (b.seats[0]!.d = 2)).join()).toMatch(/d must be/);
  });
  it("overlapping seats", () => {
    expect(mutate((b) => (b.seats[2]!.x = b.seats[0]!.x)).join()).toMatch(/overlap/);
  });
  it("lit rows that don't exist", () => {
    expect(mutate((b) => (b.front_lit_rows = [99])).join()).toMatch(/front_lit_rows/);
  });
  it("window seat in front of a door", () => {
    expect(
      mutate((b) => (b.side_glazing.right[0] = { x_start: 1.0, x_end: 5.9, sill_z: 0.3, top_z: 1.9, kind: "door" })).join(),
    ).toMatch(/in front of a door/);
  });
  it("loadBus throws with all problems", () => {
    const b = structuredClone(testBus());
    b.width = -1;
    expect(() => loadBus(b)).toThrow(/invalid bus geometry/);
  });
});
