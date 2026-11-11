// Departures and timestamped ride paths.
//
// Between consecutive stops the bus moves linearly in distance from departure(i) to arrival(i+1). While
// dwelling (arrival < departure at the same stop) it is stationary; that time still counts as exposure.

import { headingAt, pointAt } from "./geo";
import { addDays, gtfsToMs, localYmd, serviceDayStartMs } from "./time";
import type { Calendar, PatternDoc, RouteDoc, Sample } from "./types";

/** Max time per sample (s). */
export const STEP_S = 10;
/** Max distance per sample (m). Matches the heading smoothing window so corners are resolved. */
export const STEP_M = 10;
/** Ride length when no alighting stop is chosen and mode is "minutes". */
export const DEFAULT_MAX_MINUTES = 30;

export interface Departure {
  patternId: number;
  tripIndex: number;
  tripId: string;
  serviceDate: string;
  stopIndex: number;
  departureMs: number;
  headsign: string;
  directionId: number | null;
}

function activeServices(doc: RouteDoc, calendar: Calendar, serviceDate: string): Set<number> {
  const out = new Set<number>();
  doc.services.forEach((sid, i) => {
    if (calendar[sid]?.includes(serviceDate)) out.add(i);
  });
  return out;
}

function arr(p: PatternDoc, tripIndex: number, i: number): number {
  const row = p.trips[tripIndex]!;
  return row[2] + p.timings[row[3]]!.a[i]!;
}
function dep(p: PatternDoc, tripIndex: number, i: number): number {
  const row = p.trips[tripIndex]!;
  const t = p.timings[row[3]]!;
  return row[2] + (t.d ?? t.a)[i]!;
}

/**
 * All departures from stopId in [fromMs, toMs], across service days (includes the previous service day's
 * after-midnight trips). The last stop of a pattern is not a boarding point. Sorted by time.
 */
export function departuresBetween(
  doc: RouteDoc,
  calendar: Calendar,
  stopId: string,
  fromMs: number,
  toMs: number,
): Departure[] {
  const out: Departure[] = [];
  const firstDate = addDays(localYmd(fromMs), -1);
  const lastDate = localYmd(toMs);
  for (let sd = firstDate; sd <= lastDate; sd = addDays(sd, 1)) {
    const active = activeServices(doc, calendar, sd);
    if (active.size === 0) continue;
    const base = serviceDayStartMs(sd);
    for (const p of doc.patterns) {
      for (let i = 0; i < p.stops.length - 1; i++) {
        if (p.stops[i] !== stopId) continue;
        p.trips.forEach((row, ti) => {
          if (!active.has(row[1])) return;
          const ms = base + dep(p, ti, i) * 1000;
          if (ms < fromMs || ms > toMs) return;
          out.push({
            patternId: p.id,
            tripIndex: ti,
            tripId: row[0],
            serviceDate: sd,
            stopIndex: i,
            departureMs: ms,
            headsign: p.headsigns[row[4]] ?? "",
            directionId: p.direction_id,
          });
        });
      }
    }
  }
  return out.sort((a, b) => a.departureMs - b.departureMs || a.tripId.localeCompare(b.tripId));
}

export interface RideOptions {
  /** Alighting stop index in the pattern; null/undefined = see `mode`. */
  alightIndex?: number | null;
  /** Without an alighting stop: ride to the end of the line, or for `maxMinutes`. */
  mode?: "end" | "minutes";
  maxMinutes?: number;
  stepS?: number;
  stepM?: number;
}

export interface Ride {
  routeId: string;
  pattern: PatternDoc;
  tripId: string;
  serviceDate: string;
  boardIndex: number;
  alightIndex: number;
  startMs: number;
  endMs: number;
  samples: Sample[];
}

interface Knot {
  t: number; // ms
  s: number; // m
}

export function buildRide(
  doc: RouteDoc,
  departure: Pick<Departure, "patternId" | "tripIndex" | "serviceDate" | "stopIndex">,
  opts: RideOptions = {},
): Ride {
  const p = doc.patterns.find((q) => q.id === departure.patternId);
  if (!p) throw new Error(`pattern ${departure.patternId} not in route ${doc.route_id}`);
  const shape = doc.shapes[p.shape_id];
  if (!shape) throw new Error(`shape ${p.shape_id} missing`);
  const row = p.trips[departure.tripIndex];
  if (!row) throw new Error(`trip index ${departure.tripIndex} out of range`);

  const b = departure.stopIndex;
  const last = p.stops.length - 1;
  const A = opts.alightIndex ?? last;
  if (!(b >= 0 && b < A && A <= last)) throw new Error(`bad stop range ${b}..${A}`);

  const base = serviceDayStartMs(departure.serviceDate);
  const ms = (sec: number) => base + sec * 1000;
  const ti = departure.tripIndex;

  let knots: Knot[] = [{ t: ms(dep(p, ti, b)), s: p.dist[b]! }];
  for (let i = b + 1; i <= A; i++) {
    knots.push({ t: ms(arr(p, ti, i)), s: p.dist[i]! });
    if (i < A && dep(p, ti, i) > arr(p, ti, i)) knots.push({ t: ms(dep(p, ti, i)), s: p.dist[i]! });
  }

  if (opts.alightIndex == null && opts.mode === "minutes") {
    const endT = knots[0]!.t + (opts.maxMinutes ?? DEFAULT_MAX_MINUTES) * 60_000;
    const clipped: Knot[] = [knots[0]!];
    for (let k = 1; k < knots.length; k++) {
      const k0 = knots[k - 1]!;
      const k1 = knots[k]!;
      if (k1.t <= endT) {
        clipped.push(k1);
        continue;
      }
      if (k0.t < endT) {
        const f = (endT - k0.t) / (k1.t - k0.t);
        clipped.push({ t: endT, s: k0.s + (k1.s - k0.s) * f });
      }
      break;
    }
    knots = clipped;
  }

  const stepS = opts.stepS ?? STEP_S;
  const stepM = opts.stepM ?? STEP_M;
  const samples: Sample[] = [];
  for (let k = 1; k < knots.length; k++) {
    const k0 = knots[k - 1]!;
    const k1 = knots[k]!;
    const dtS = (k1.t - k0.t) / 1000;
    if (dtS <= 0) continue; // same-minute stops: no time passes, nothing to accumulate
    const ds = k1.s - k0.s;
    const n = Math.max(1, Math.ceil(dtS / stepS), Math.ceil(Math.abs(ds) / stepM));
    for (let j = 0; j < n; j++) {
      const f = (j + 0.5) / n;
      const s = k0.s + ds * f;
      const pt = pointAt(shape, s);
      samples.push({
        t: k0.t + (k1.t - k0.t) * f,
        dt: dtS / n,
        s,
        lat: pt.lat,
        lon: pt.lon,
        heading: headingAt(shape, s),
        dwell: ds === 0,
      });
    }
  }

  return {
    routeId: doc.route_id,
    pattern: p,
    tripId: row[0],
    serviceDate: departure.serviceDate,
    boardIndex: b,
    alightIndex: A,
    startMs: knots[0]!.t,
    endMs: knots[knots.length - 1]!.t,
    samples,
  };
}

/** Convenience: instant of a GTFS time on a service date (re-exported for UI/tests). */
export { gtfsToMs };
