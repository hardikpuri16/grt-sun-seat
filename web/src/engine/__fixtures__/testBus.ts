// Simple synthetic bus for engine tests. Not real geometry (that's Phase 3).
import type { BusGeometry, Seat, Side } from "../types";

export const ROWS = 10;
export const rowX = (row: number) => 1.5 + (row - 1) * 1.0; // 1.5 .. 10.5 m, never on the 5.9-6.1 pillar

export function seat(side: Side, row: number, pos: "window" | "aisle", x = rowX(row)): Seat {
  return {
    id: `${side === "left" ? "L" : "R"}${row}${pos === "window" ? "w" : "a"}`,
    side,
    row,
    x,
    d: pos === "window" ? 0.35 : 0.85,
    h_p: 1.1,
    facing: "forward",
    pos,
  };
}

const glazing = [
  { x_start: 1.0, x_end: 5.9, sill_z: 0.9, top_z: 2.0 },
  { x_start: 6.1, x_end: 11.0, sill_z: 0.9, top_z: 2.0 },
];

export function testBus(extraSeats: Seat[] = []): BusGeometry {
  const seats: Seat[] = [];
  for (const side of ["left", "right"] as const)
    for (let r = 1; r <= ROWS; r++) for (const pos of ["window", "aisle"] as const) seats.push(seat(side, r, pos));
  return {
    name: "test-bus",
    length: 12,
    width: 2.6,
    interior_height: 2.4,
    side_glazing: { left: glazing, right: glazing },
    windshield: { sill_z: 0.7, top_z: 2.3 },
    rear_window: { sill_z: 1.3, top_z: 1.9, y_start: 0.5, y_end: 2.1 },
    front_lit_rows: [1],
    rear_lit_rows: [ROWS],
    seats: [...seats, ...extraSeats],
  };
}
