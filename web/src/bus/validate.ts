// Sanity checks for bus geometry JSON. Returns a list of problems (empty = OK).

import type { BusGeometry, EndGlazing, GlazingSegment, Seat, Side } from "../engine/types";

export const DEFAULT_SEAT_W = 0.43;
export const DEFAULT_SEAT_L = 0.45;

export function seatFootprint(seat: Seat, bus: BusGeometry): { x0: number; x1: number; y0: number; y1: number } {
  const w = seat.w ?? DEFAULT_SEAT_W;
  const l = seat.l ?? DEFAULT_SEAT_L;
  const y = seat.side === "left" ? seat.d : bus.width - seat.d;
  return { x0: seat.x - l / 2, x1: seat.x + l / 2, y0: y - w / 2, y1: y + w / 2 };
}

const EPS = 1e-9;

export function validateBus(bus: BusGeometry): string[] {
  const errs: string[] = [];
  const { length: L, width: W, interior_height: H } = bus;
  if (!(L > 0 && W > 0 && H > 0)) errs.push("length/width/interior_height must be positive");

  for (const side of ["left", "right"] as Side[]) {
    const segs: GlazingSegment[] = bus.side_glazing[side] ?? [];
    segs.forEach((g, i) => {
      const tag = `${side} glazing #${i}`;
      if (!(g.x_start < g.x_end)) errs.push(`${tag}: x_start must be < x_end`);
      if (g.x_start < 0 || g.x_end > L) errs.push(`${tag}: outside bus length`);
      if (!(g.sill_z < g.top_z)) errs.push(`${tag}: sill_z must be < top_z`);
      if (g.sill_z < 0 || g.top_z > H) errs.push(`${tag}: outside 0..interior_height`);
      const prev = segs[i - 1];
      if (prev && g.x_start < prev.x_end - EPS) errs.push(`${tag}: overlaps or out of order with #${i - 1}`);
    });
  }

  const end = (name: string, g: EndGlazing | null) => {
    if (!g) return;
    if (!(g.sill_z < g.top_z) || g.sill_z < 0 || g.top_z > H) errs.push(`${name}: bad sill/top`);
    const y0 = g.y_start ?? 0;
    const y1 = g.y_end ?? W;
    if (!(y0 < y1) || y0 < 0 || y1 > W) errs.push(`${name}: bad lateral extent`);
  };
  end("windshield", bus.windshield);
  end("rear_window", bus.rear_window);

  const ids = new Set<string>();
  const rows = new Set<number>();
  for (const s of bus.seats) {
    const tag = `seat ${s.id}`;
    if (ids.has(s.id)) errs.push(`${tag}: duplicate id`);
    ids.add(s.id);
    rows.add(s.row);
    if (!Number.isInteger(s.row) || s.row < 1) errs.push(`${tag}: row must be a positive integer`);
    if (!(s.d > 0 && s.d <= W / 2 + EPS)) errs.push(`${tag}: d must be in (0, width/2]`);
    const f = seatFootprint(s, bus);
    if (f.x0 < 0 || f.x1 > L) errs.push(`${tag}: footprint outside bus length`);
    if (f.y0 < -EPS || f.y1 > W + EPS) errs.push(`${tag}: footprint outside bus width`);
    const fz = s.floor_z ?? 0;
    if (!(s.h_p > fz && s.h_p < H)) errs.push(`${tag}: h_p must be above its floor and below the ceiling`);
    // no seat in front of a door on its own side
    for (const g of bus.side_glazing[s.side]) {
      if (g.kind === "door" && f.x1 > g.x_start + EPS && f.x0 < g.x_end - EPS && s.pos === "window") {
        errs.push(`${tag}: sits in front of a door (${g.x_start}-${g.x_end})`);
      }
    }
  }
  // seat footprints must not overlap
  for (let i = 0; i < bus.seats.length; i++) {
    for (let j = i + 1; j < bus.seats.length; j++) {
      const a = seatFootprint(bus.seats[i]!, bus);
      const b = seatFootprint(bus.seats[j]!, bus);
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ox > 1e-6 && oy > 1e-6) errs.push(`seats ${bus.seats[i]!.id} and ${bus.seats[j]!.id} overlap`);
    }
  }
  for (const r of bus.front_lit_rows) if (!rows.has(r)) errs.push(`front_lit_rows: row ${r} has no seats`);
  for (const r of bus.rear_lit_rows) if (!rows.has(r)) errs.push(`rear_lit_rows: row ${r} has no seats`);
  return errs;
}

/** Throw with all problems listed, or return the bus typed. */
export function loadBus(json: unknown): BusGeometry {
  const bus = json as BusGeometry;
  const errs = validateBus(bus);
  if (errs.length) throw new Error(`invalid bus geometry:\n  ${errs.join("\n  ")}`);
  return bus;
}
