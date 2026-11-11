// World -> bus frame.
//
// Bus frame: x along the bus from the front (increasing to the rear), y lateral from the LEFT wall
// (increasing to the right), z above the floor. All metres.

import { normalizeSigned } from "./angles";

const RAD = Math.PI / 180;

/** Sun bearing relative to the direction of travel, in (-180, 180]. > 0 = right side, < 0 = left. */
export function relAngle(sunAzimuth: number, heading: number): number {
  return normalizeSigned(sunAzimuth - heading);
}

export type SunSide = "left" | "right" | "ahead" | "behind";

/** Which wall faces the sun. Exactly ahead/behind only when rel is 0 or 180. */
export function sunSide(rel: number): SunSide {
  if (rel === 0) return "ahead";
  if (rel === 180 || rel === -180) return "behind";
  return rel > 0 ? "right" : "left";
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Unit vector pointing from a point in the bus TOWARD the sun, in the bus frame. */
export function sunVectorBus(elevation: number, rel: number): Vec3 {
  const ce = Math.cos(elevation * RAD);
  return {
    x: -ce * Math.cos(rel * RAD), // sun ahead (cos > 0) means toward the front, i.e. decreasing x
    y: ce * Math.sin(rel * RAD), // sun on the right means increasing y
    z: Math.sin(elevation * RAD),
  };
}
