// Headline recommendation from per-seat exposure. Thresholds are provisional (tune in Phase 5).

import type { SeatExposure } from "./exposure";
import type { BusGeometry, Seat, Side } from "./types";

/** If no seat is in sun for more than this % of the ride, sun "won't matter". */
export const NEGLIGIBLE_PCT = 5;
/** Sides whose mean scores differ by no more than this fraction of the larger are "either side". */
export const EITHER_SIDE_FRAC = 0.1;
/** Seats within this fraction of the score range from the best seat count as "best". */
export const ROW_TOL_FRAC = 0.1;

export type Recommendation =
  | { kind: "negligible"; text: string }
  | { kind: "either"; text: string; sideMeans: Record<Side, number> }
  | {
      kind: "side";
      text: string;
      side: Side;
      pos: Seat["pos"];
      rows: [number, number];
      seatIds: string[];
      sideMeans: Record<Side, number>;
    };

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function recommend(bus: BusGeometry, results: SeatExposure[]): Recommendation {
  const byId = new Map(results.map((r) => [r.id, r]));
  const rows = bus.seats
    .map((seat) => ({ seat, r: byId.get(seat.id) }))
    .filter((x): x is { seat: Seat; r: SeatExposure } => x.r !== undefined);

  if (rows.length === 0 || Math.max(...rows.map((x) => x.r.pctLit)) < NEGLIGIBLE_PCT) {
    return { kind: "negligible", text: "Sun won't matter much on this ride — sit anywhere." };
  }

  const sideMeans: Record<Side, number> = {
    left: mean(rows.filter((x) => x.seat.side === "left").map((x) => x.r.score)),
    right: mean(rows.filter((x) => x.seat.side === "right").map((x) => x.r.score)),
  };
  const hi = Math.max(sideMeans.left, sideMeans.right);
  if (Math.abs(sideMeans.left - sideMeans.right) <= EITHER_SIDE_FRAC * hi) {
    return { kind: "either", text: "Either side — sun is about even on both.", sideMeans };
  }
  const side: Side = sideMeans.left < sideMeans.right ? "left" : "right";

  const onSide = rows.filter((x) => x.seat.side === side);
  const posMeans = {
    window: mean(onSide.filter((x) => x.seat.pos === "window").map((x) => x.r.score)),
    aisle: mean(onSide.filter((x) => x.seat.pos === "aisle").map((x) => x.r.score)),
  };
  const hasAisle = onSide.some((x) => x.seat.pos === "aisle");
  const pos: Seat["pos"] = hasAisle && posMeans.aisle <= posMeans.window ? "aisle" : "window";

  const group = onSide.filter((x) => x.seat.pos === pos);
  const scores = rows.map((x) => x.r.score);
  const range = Math.max(...scores) - Math.min(...scores);
  const best = Math.min(...group.map((x) => x.r.score));
  const tol = best + ROW_TOL_FRAC * range;

  // Longest run of adjacent rows (adjacent in this group's own row order) that are all within tolerance.
  const rowScores = new Map<number, number[]>();
  for (const x of group) rowScores.set(x.seat.row, [...(rowScores.get(x.seat.row) ?? []), x.r.score]);
  const orderedRows = [...rowScores.keys()].sort((a, b) => a - b);
  let bestRun: number[] = [];
  let run: number[] = [];
  for (const row of orderedRows) {
    if (Math.max(...rowScores.get(row)!) <= tol) {
      run.push(row);
      if (run.length > bestRun.length) bestRun = [...run];
    } else run = [];
  }
  const r0 = bestRun[0]!;
  const r1 = bestRun[bestRun.length - 1]!;
  const seatIds = group.filter((x) => x.seat.row >= r0 && x.seat.row <= r1).map((x) => x.seat.id);
  const rowText = r0 === r1 ? `row ${r0}` : `rows ${r0}–${r1}`;
  return {
    kind: "side",
    text: `Best: ${side} side, ${pos}, ${rowText}`,
    side,
    pos,
    rows: [r0, r1],
    seatIds,
    sideMeans,
  };
}
