// Position and heading lookups along a shape.

import { normalize360 } from "./angles";
import type { ShapeDoc } from "./types";

const RAD = Math.PI / 180;

/** Initial great-circle bearing from point 1 to point 2, compass degrees [0, 360). */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const dl = (lon2 - lon1) * RAD;
  const x = Math.sin(dl) * Math.cos(p2);
  const y = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return normalize360(Math.atan2(x, y) / RAD);
}

/** Index i of the segment [cum[i], cum[i+1]] containing s (clamped). */
export function segmentAt(shape: ShapeDoc, s: number): number {
  const c = shape.cum;
  if (s <= 0) return 0;
  if (s >= c[c.length - 1]!) return c.length - 2;
  let lo = 0;
  let hi = c.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (c[mid]! <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Lat/lon at distance s along the shape (linear within a segment). */
export function pointAt(shape: ShapeDoc, s: number): { lat: number; lon: number } {
  const i = segmentAt(shape, s);
  const c0 = shape.cum[i]!;
  const c1 = shape.cum[i + 1]!;
  const f = c1 > c0 ? Math.min(1, Math.max(0, (s - c0) / (c1 - c0))) : 0;
  return {
    lat: shape.lat[i]! + (shape.lat[i + 1]! - shape.lat[i]!) * f,
    lon: shape.lon[i]! + (shape.lon[i + 1]! - shape.lon[i]!) * f,
  };
}

/** Half-width of the chord used to smooth headings (m). */
export const HEADING_HALF_WINDOW_M = 10;

/**
 * Heading at s as the bearing of the chord from s - w to s + w (clamped to the shape).
 * Smooths over the sub-metre segments in the GRT shapes. Falls back to the segment heading if the chord
 * is degenerate (< 1 m).
 */
export function headingAt(shape: ShapeDoc, s: number, w = HEADING_HALF_WINDOW_M): number {
  const total = shape.cum[shape.cum.length - 1]!;
  const a = pointAt(shape, Math.max(0, s - w));
  const b = pointAt(shape, Math.min(total, s + w));
  const dy = (b.lat - a.lat) * 111_195;
  const dx = (b.lon - a.lon) * 111_195 * Math.cos(a.lat * RAD);
  if (Math.hypot(dx, dy) < 1) return shape.hdg[segmentAt(shape, s)]!;
  return bearing(a.lat, a.lon, b.lat, b.lon);
}
