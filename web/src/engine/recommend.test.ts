import { describe, expect, it } from "vitest";
import { testBus } from "./__fixtures__/testBus";
import type { SeatExposure } from "./exposure";
import { recommend } from "./recommend";

const bus = testBus();
function results(fn: (id: string, side: string, row: number, pos: string) => number): SeatExposure[] {
  return bus.seats.map((s) => {
    const score = fn(s.id, s.side, s.row, s.pos);
    return { id: s.id, litSeconds: score, pctLit: score, score };
  });
}

describe("recommend", () => {
  it("negligible sun -> sit anywhere", () => {
    expect(recommend(bus, results(() => 2)).kind).toBe("negligible");
  });
  it("even sides -> either", () => {
    expect(recommend(bus, results((_, __, row) => 20 + row)).kind).toBe("either");
  });
  it("picks the shady side, aisle, and the longest run of best rows", () => {
    const r = recommend(
      bus,
      results((_, side, row, pos) => {
        if (side === "right") return pos === "window" ? 80 : 50;
        if (pos === "window") return 30;
        return row >= 3 && row <= 6 ? 5 : 25; // left aisle, rows 3-6 nearly shade
      }),
    );
    expect(r.kind).toBe("side");
    if (r.kind !== "side") return;
    expect(r.side).toBe("left");
    expect(r.pos).toBe("aisle");
    expect(r.rows).toEqual([3, 6]);
    expect(r.text).toBe("Best: left side, aisle, rows 3–6");
    expect(r.seatIds).toEqual(["L3a", "L4a", "L5a", "L6a"]);
  });
});
