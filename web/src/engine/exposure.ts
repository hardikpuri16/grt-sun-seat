// Per-seat direct-sun test and accumulation over a ride.
//
// Model: the bus interior is a box [0, L] x [0, W] x [0, H] (x from the front, y from the left wall,
// z from the floor). From each seat's target point we trace a ray toward the sun and find the face it
// leaves through first. The seat is lit if that exit point is on glass:
//   - side wall: inside a glazed segment's [x_start, x_end] and [sill_z, top_z]
//   - front: windshield [sill_z, top_z] and lateral extent, AND the seat's row is in front_lit_rows
//   - rear:  rear window likewise, AND the seat's row is in rear_lit_rows
//   - roof: never (opaque)
// Depth is effectively measured from whichever wall faces the sun, so low sun can cross the aisle and
// light seats on the shady side.
//
// Occupancy: other seated passengers are boxes (OCC_W x OCC_L x OCC_TOP above their seat's floor). Each
// occupant box the ray passes through before leaving the bus dims it by (1 - occupancy), so the result is
// the EXPECTED lit fraction when each seat is independently occupied with that probability. High sun passes
// over heads; low sun is shaded by the passengers it crosses (across the aisle, or the window-seat passenger
// beside an aisle seat). occupancy = 0 is the empty bus. Seat backs, partitions and standees are not modelled
// (the front/rear row rule stands in for the driver/partition).
//
// Weight = cosine of incidence on the glazing face the ray passes through (side: cos e |sin rel|,
// windshield: cos e cos rel, rear: cos e |cos rel|). Score += lit * w * dt.

import { relAngle, sunSide, sunVectorBus, type SunSide } from "./frame";
import { sunPosition, type SunFn } from "./sun";
import type { BusGeometry, EndGlazing, Sample, Seat } from "./types";

export type Face = "left" | "right" | "front" | "rear" | "roof";

export interface LitResult {
  lit: boolean;
  /** Incidence weight on the exit face (0 if unlit). */
  w: number;
  face: Face | null;
  /** Expected visibility given occupancy: (1 - occupancy) ^ occupants crossed. 0 if unlit. */
  vis: number;
  /** Exit point in the bus frame (for debugging/visualising). */
  exit?: { x: number; y: number; z: number };
}

const UNLIT: LitResult = { lit: false, w: 0, face: null, vis: 0 };

/** Default probability that any given seat is occupied (UI slider default). */
export const DEFAULT_OCCUPANCY = 0.5;
/** Seated occupant box: lateral width, longitudinal depth, top above their seat's floor (m). */
export const OCC_W = 0.4;
export const OCC_L = 0.3;
export const OCC_TOP = 1.3;

interface Box {
  id: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

const boxCache = new WeakMap<BusGeometry, Box[]>();
function occupantBoxes(bus: BusGeometry): Box[] {
  let boxes = boxCache.get(bus);
  if (!boxes) {
    boxes = bus.seats.map((s) => {
      const inward = s.facing === "inward";
      const hy = (inward ? OCC_L : OCC_W) / 2;
      const hx = (inward ? OCC_W : OCC_L) / 2;
      const y = seatY(s, bus);
      const fz = s.floor_z ?? 0;
      return { id: s.id, x0: s.x - hx, x1: s.x + hx, y0: y - hy, y1: y + hy, z0: fz, z1: fz + OCC_TOP };
    });
    boxCache.set(bus, boxes);
  }
  return boxes;
}

/** Number of occupant boxes (other than the seat's own) the ray P + v t, 0 < t < tMax, passes through. */
export function occludersCrossed(
  seat: Seat,
  bus: BusGeometry,
  p: { x: number; y: number; z: number },
  v: { x: number; y: number; z: number },
  tMax: number,
): string[] {
  const hits: string[] = [];
  const E = 1e-12;
  for (const b of occupantBoxes(bus)) {
    if (b.id === seat.id) continue;
    let t0 = 1e-9;
    let t1 = tMax;
    let miss = false;
    for (const [pa, va, lo, hi] of [
      [p.x, v.x, b.x0, b.x1],
      [p.y, v.y, b.y0, b.y1],
      [p.z, v.z, b.z0, b.z1],
    ] as const) {
      if (Math.abs(va) < E) {
        if (pa < lo || pa > hi) {
          miss = true;
          break;
        }
        continue;
      }
      let a = (lo - pa) / va;
      let c = (hi - pa) / va;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, c);
      if (t0 >= t1) {
        miss = true;
        break;
      }
    }
    if (!miss) hits.push(b.id);
  }
  return hits;
}

/** Lateral coordinate of a seat measured from the LEFT wall. */
export function seatY(seat: Seat, bus: BusGeometry): number {
  return seat.side === "left" ? seat.d : bus.width - seat.d;
}

function onEndGlass(g: EndGlazing, y: number, z: number, width: number): boolean {
  const y0 = g.y_start ?? 0;
  const y1 = g.y_end ?? width;
  return z >= g.sill_z && z <= g.top_z && y >= y0 && y <= y1;
}

export function litTest(seat: Seat, bus: BusGeometry, elevation: number, rel: number, occupancy = 0): LitResult {
  if (elevation <= 0) return UNLIT;
  const v = sunVectorBus(elevation, rel);
  const px = seat.x;
  const py = seatY(seat, bus);
  const pz = seat.h_p;
  const E = 1e-12;

  const tx = v.x < -E ? (0 - px) / v.x : v.x > E ? (bus.length - px) / v.x : Infinity;
  const ty = v.y > E ? (bus.width - py) / v.y : v.y < -E ? (0 - py) / v.y : Infinity;
  const tz = v.z > E ? (bus.interior_height - pz) / v.z : Infinity;
  const t = Math.min(tx, ty, tz);
  if (!Number.isFinite(t)) return UNLIT;
  const exit = { x: px + v.x * t, y: py + v.y * t, z: pz + v.z * t };

  if (t === tz) return { lit: false, w: 0, face: "roof", vis: 0, exit };

  let face: Face;
  let lit: boolean;
  let w: number;
  if (t === ty) {
    face = v.y > 0 ? "right" : "left";
    lit = bus.side_glazing[face].some(
      (g) => exit.x >= g.x_start && exit.x <= g.x_end && exit.z >= g.sill_z && exit.z <= g.top_z,
    );
    w = Math.abs(v.y);
  } else if (v.x < 0) {
    face = "front";
    lit = bus.front_lit_rows.includes(seat.row) && onEndGlass(bus.windshield, exit.y, exit.z, bus.width);
    w = Math.abs(v.x);
  } else {
    face = "rear";
    const rw = bus.rear_window;
    lit = rw !== null && bus.rear_lit_rows.includes(seat.row) && onEndGlass(rw, exit.y, exit.z, bus.width);
    w = Math.abs(v.x);
  }
  if (!lit) return { lit: false, w: 0, face, vis: 0, exit };
  let vis = 1;
  if (occupancy > 0) {
    const n = occludersCrossed(seat, bus, { x: px, y: py, z: pz }, v, t).length;
    vis = Math.pow(1 - occupancy, n);
  }
  return { lit: true, w, face, vis, exit };
}

export interface SeatExposure {
  id: string;
  /** Expected seconds in direct sun (occupancy-weighted). */
  litSeconds: number;
  /** % of total ride time in direct sun (primary user-facing number). */
  pctLit: number;
  /** Sum of lit * w * dt (for ranking and the continuous heat-map scale). */
  score: number;
}

export interface TimelineStep {
  t: number;
  dt: number;
  azimuth: number;
  elevation: number;
  rel: number;
  /** null while the sun is down. */
  side: SunSide | null;
  /** Expected fraction of seats on each side that are lit at this step. */
  litFrac: { left: number; right: number };
}

export interface ExposureResult {
  totalSeconds: number;
  sunUpSeconds: number;
  seats: SeatExposure[];
  timeline: TimelineStep[];
}

export interface ExposureOptions {
  /** Probability each other seat is occupied, 0..1. Default DEFAULT_OCCUPANCY. */
  occupancy?: number;
  sunFn?: SunFn;
}

export function computeExposure(samples: Sample[], bus: BusGeometry, opts: ExposureOptions = {}): ExposureResult {
  const occupancy = Math.min(1, Math.max(0, opts.occupancy ?? DEFAULT_OCCUPANCY));
  const sunFn = opts.sunFn ?? sunPosition;
  const acc = new Map<string, { lit: number; score: number }>();
  for (const s of bus.seats) acc.set(s.id, { lit: 0, score: 0 });
  const nSide = { left: 0, right: 0 };
  for (const s of bus.seats) nSide[s.side]++;

  let total = 0;
  let sunUp = 0;
  const timeline: TimelineStep[] = [];

  for (const smp of samples) {
    total += smp.dt;
    const sun = sunFn(smp.t, smp.lat, smp.lon);
    const rel = relAngle(sun.azimuth, smp.heading);
    const litCount = { left: 0, right: 0 };
    if (sun.elevation > 0) {
      sunUp += smp.dt;
      for (const seat of bus.seats) {
        const r = litTest(seat, bus, sun.elevation, rel, occupancy);
        if (r.lit && r.vis > 0) {
          const a = acc.get(seat.id)!;
          a.lit += r.vis * smp.dt;
          a.score += r.w * r.vis * smp.dt;
          litCount[seat.side] += r.vis;
        }
      }
    }
    timeline.push({
      t: smp.t,
      dt: smp.dt,
      azimuth: sun.azimuth,
      elevation: sun.elevation,
      rel,
      side: sun.elevation > 0 ? sunSide(rel) : null,
      litFrac: {
        left: nSide.left ? litCount.left / nSide.left : 0,
        right: nSide.right ? litCount.right / nSide.right : 0,
      },
    });
  }

  const seats = bus.seats.map((s) => {
    const a = acc.get(s.id)!;
    return { id: s.id, litSeconds: a.lit, pctLit: total > 0 ? (100 * a.lit) / total : 0, score: a.score };
  });
  return { totalSeconds: total, sunUpSeconds: sunUp, seats, timeline };
}
