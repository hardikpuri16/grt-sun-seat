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
// light seats on the shady side. Interior obstructions (people, seat backs, partitions) are ignored
// except via the front/rear row rule.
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
  /** Exit point in the bus frame (for debugging/visualising). */
  exit?: { x: number; y: number; z: number };
}

const UNLIT: LitResult = { lit: false, w: 0, face: null };

/** Lateral coordinate of a seat measured from the LEFT wall. */
export function seatY(seat: Seat, bus: BusGeometry): number {
  return seat.side === "left" ? seat.d : bus.width - seat.d;
}

function onEndGlass(g: EndGlazing, y: number, z: number, width: number): boolean {
  const y0 = g.y_start ?? 0;
  const y1 = g.y_end ?? width;
  return z >= g.sill_z && z <= g.top_z && y >= y0 && y <= y1;
}

export function litTest(seat: Seat, bus: BusGeometry, elevation: number, rel: number): LitResult {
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

  if (t === tz) return { lit: false, w: 0, face: "roof", exit };

  if (t === ty) {
    const face: Face = v.y > 0 ? "right" : "left";
    const segs = bus.side_glazing[face];
    const lit = segs.some((g) => exit.x >= g.x_start && exit.x <= g.x_end && exit.z >= g.sill_z && exit.z <= g.top_z);
    return { lit, w: lit ? Math.abs(v.y) : 0, face, exit };
  }

  // t === tx: front or rear end
  if (v.x < 0) {
    const lit = bus.front_lit_rows.includes(seat.row) && onEndGlass(bus.windshield, exit.y, exit.z, bus.width);
    return { lit, w: lit ? Math.abs(v.x) : 0, face: "front", exit };
  }
  const rw = bus.rear_window;
  const lit = rw !== null && bus.rear_lit_rows.includes(seat.row) && onEndGlass(rw, exit.y, exit.z, bus.width);
  return { lit, w: lit ? Math.abs(v.x) : 0, face: "rear", exit };
}

export interface SeatExposure {
  id: string;
  /** Seconds in direct sun. */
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
  /** Fraction of seats on each side that are lit at this step. */
  litFrac: { left: number; right: number };
}

export interface ExposureResult {
  totalSeconds: number;
  sunUpSeconds: number;
  seats: SeatExposure[];
  timeline: TimelineStep[];
}

export function computeExposure(samples: Sample[], bus: BusGeometry, sunFn: SunFn = sunPosition): ExposureResult {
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
        const r = litTest(seat, bus, sun.elevation, rel);
        if (r.lit) {
          const a = acc.get(seat.id)!;
          a.lit += smp.dt;
          a.score += r.w * smp.dt;
          litCount[seat.side]++;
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
