// Sun position. SunCalc v2 already returns degrees, compass azimuth (0 = N, clockwise) and apparent
// (refraction-corrected) altitude, so no conversion is needed. NOTE: CLAUDE.md's
// `(deg(az) + 180) mod 360` was for SunCalc v1 (radians, south-based) and must NOT be applied here.

import { getPosition } from "suncalc";
import type { SunPos } from "./types";

export function sunPosition(utcMs: number, lat: number, lon: number): SunPos {
  const p = getPosition(new Date(utcMs), lat, lon);
  return { azimuth: p.azimuth, elevation: p.altitude };
}

export type SunFn = (utcMs: number, lat: number, lon: number) => SunPos;
