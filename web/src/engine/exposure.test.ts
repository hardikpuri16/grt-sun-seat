import { describe, expect, it } from "vitest";
import { seat, testBus } from "./__fixtures__/testBus";
import { computeExposure, litTest, occludersCrossed } from "./exposure";
import { sunVectorBus } from "./frame";
import type { Sample } from "./types";

const bus = testBus();
const S = (id: string) => bus.seats.find((s) => s.id === id)!;
const lit = (id: string, e: number, rel: number) => litTest(S(id), bus, e, rel).lit;

describe("litTest", () => {
  it("elevation <= 0 lights nothing", () => {
    for (const s of bus.seats) {
      expect(litTest(s, bus, 0, 90).lit).toBe(false);
      expect(litTest(s, bus, -5, 90).lit).toBe(false);
    }
  });

  it("high sun (65°) lights sun-side window seats but not aisle seats", () => {
    for (let r = 1; r <= 10; r++) {
      expect(lit(`R${r}w`, 65, 90)).toBe(true);
      expect(lit(`R${r}a`, 65, 90)).toBe(false);
      expect(lit(`L${r}w`, 65, 90)).toBe(false);
      expect(lit(`L${r}a`, 65, 90)).toBe(false);
    }
    expect(litTest(S("R3a"), bus, 65, 90).face).toBe("roof");
  });

  it("low sun (10°) reaches the sun-side aisle and crosses to the shady side", () => {
    expect(lit("R4a", 10, 90)).toBe(true);
    expect(lit("L4a", 10, 90)).toBe(true);
    expect(lit("L4w", 10, 90)).toBe(true);
    const r = litTest(S("L4w"), bus, 10, 90);
    expect(r.face).toBe("right"); // entered through the right-hand windows
  });

  it("mirrors for sun on the left", () => {
    expect(lit("L4w", 65, -90)).toBe(true);
    expect(lit("R4w", 65, -90)).toBe(false);
  });

  it("pillars block: a ray exiting between glazed segments is unlit", () => {
    const onPillar = seat("right", 99, "window", 6.0);
    expect(litTest(onPillar, testBus([onPillar]), 30, 90).lit).toBe(false);
    // oblique sun shifts the entry point: from x = 6.35 with sun 45° ahead-right, entry x = 6.35 - 0.35 = 6.0
    const shifted = seat("right", 98, "window", 6.35);
    expect(litTest(shifted, testBus([shifted]), 20, 45).exit!.x).toBeCloseTo(6.0, 6);
    expect(litTest(shifted, testBus([shifted]), 20, 45).lit).toBe(false);
  });

  it("windshield lights only the first row", () => {
    expect(lit("L1w", 10, 0)).toBe(true);
    expect(lit("R1a", 10, 0)).toBe(true);
    expect(litTest(S("L1w"), bus, 10, 0).face).toBe("front");
    expect(lit("L2w", 10, 0)).toBe(false);
    expect(litTest(S("L2w"), bus, 10, 0).face).toBe("front");
  });

  it("rear window lights only the last row, within its lateral extent", () => {
    expect(lit("L10a", 10, 180)).toBe(true); // y = 0.85 inside [0.5, 2.1]
    expect(lit("L10w", 10, 180)).toBe(false); // y = 0.35 outside
    expect(lit("L9a", 10, 180)).toBe(false); // wrong row
  });

  it("weights are the cosine of incidence on the glass", () => {
    const side = litTest(S("R4w"), bus, 10, 90);
    expect(side.w).toBeCloseTo(Math.cos((10 * Math.PI) / 180) * 1, 6);
    const oblique = litTest(S("R4w"), bus, 10, 60);
    expect(oblique.w).toBeCloseTo(Math.cos((10 * Math.PI) / 180) * Math.sin((60 * Math.PI) / 180), 6);
    const front = litTest(S("L1w"), bus, 10, 0);
    expect(front.w).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 6);
  });
});

describe("computeExposure", () => {
  const samples: Sample[] = Array.from({ length: 6 }, (_, i) => ({
    t: i * 10_000,
    dt: 10,
    s: i * 100,
    lat: 43.45,
    lon: -80.5,
    heading: 0,
    dwell: false,
  }));

  it("heading N with sun E: right window seats lit the whole ride, left side never", () => {
    const res = computeExposure(samples, bus, { sunFn: () => ({ azimuth: 90, elevation: 65 }) });
    const byId = new Map(res.seats.map((s) => [s.id, s]));
    expect(res.totalSeconds).toBe(60);
    expect(res.sunUpSeconds).toBe(60);
    expect(byId.get("R5w")!.pctLit).toBeCloseTo(100);
    expect(byId.get("R5a")!.pctLit).toBe(0);
    expect(byId.get("L5w")!.pctLit).toBe(0);
    expect(byId.get("R5w")!.score).toBeCloseTo(60 * Math.cos((65 * Math.PI) / 180), 6);
    expect(res.timeline.every((t) => t.side === "right")).toBe(true);
    expect(res.timeline[0]!.litFrac.right).toBeCloseTo(0.5);
  });

  it("sun below horizon: zero exposure, side null", () => {
    const res = computeExposure(samples, bus, { sunFn: () => ({ azimuth: 90, elevation: -3 }) });
    expect(res.sunUpSeconds).toBe(0);
    expect(res.seats.every((s) => s.litSeconds === 0)).toBe(true);
    expect(res.timeline.every((t) => t.side === null)).toBe(true);
  });
});

describe("occupancy occlusion", () => {
  const vis = (id: string, e: number, rel: number, occ: number) => litTest(S(id), bus, e, rel, occ).vis;

  it("occupancy 0 is the empty bus", () => {
    expect(vis("L4w", 10, 90, 0)).toBe(1);
    expect(vis("R4a", 10, 90, 0)).toBe(1);
  });
  it("high sun passes over heads: sun-side window seat is unaffected", () => {
    expect(vis("R4w", 65, 90, 0.5)).toBe(1);
    expect(vis("R4w", 10, 90, 0.5)).toBe(1); // nothing between it and its own window
  });
  it("low sun to an aisle seat is shaded by the window-seat passenger beside it", () => {
    const seatA = S("R4a");
    const v = sunVectorBus(10, 90);
    const r = litTest(seatA, bus, 10, 90);
    const hits = occludersCrossed(seatA, bus, { x: seatA.x, y: bus.width - seatA.d, z: seatA.h_p }, v, Infinity);
    expect(r.lit).toBe(true);
    expect(hits).toEqual(["R4w"]);
    expect(vis("R4a", 10, 90, 0.5)).toBeCloseTo(0.5);
  });
  it("cross-aisle light: rises over far heads at 10°, crosses all three passengers at 5°", () => {
    // at 10° the ray clears 1.3 m before the far side of the aisle: only the neighbouring aisle passenger
    expect(vis("L4w", 10, 90, 0.5)).toBeCloseTo(0.5);
    expect(vis("L4w", 5, 90, 0.5)).toBeCloseTo(0.125);
    expect(vis("L4w", 5, 90, 1)).toBe(0);
  });
  it("computeExposure scales lit time and score by visibility", () => {
    const low = () => ({ azimuth: 90, elevation: 5 });
    const samples: Sample[] = [{ t: 0, dt: 60, s: 0, lat: 43.45, lon: -80.5, heading: 0, dwell: false }];
    const empty = computeExposure(samples, bus, { sunFn: low, occupancy: 0 });
    const half = computeExposure(samples, bus, { sunFn: low, occupancy: 0.5 });
    const get = (r: typeof empty, id: string) => r.seats.find((s) => s.id === id)!;
    expect(get(empty, "L4w").pctLit).toBeCloseTo(100);
    expect(get(half, "L4w").pctLit).toBeCloseTo(12.5);
    expect(get(half, "R4w").pctLit).toBeCloseTo(100);
    expect(get(half, "L4w").score).toBeCloseTo(get(empty, "L4w").score * 0.125, 6);
  });
});
