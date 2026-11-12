// Stop-first trip finding: places (stops grouped by name), reachable destinations and direct departures.
// Pure functions; no DOM.

import type { Recommendation } from "../engine/recommend";
import { departuresBetween, type Departure } from "../engine/trip";
import type { Calendar, RouteDoc } from "../engine/types";

export interface StopEntry {
  lat: number;
  lon: number;
  routes: string[];
  code?: string;
}

/** web/public/data/stops.json */
export interface StopIndex {
  places: [string, string[]][];
  stops: Record<string, StopEntry>;
}

export interface Place {
  name: string;
  stopIds: string[];
  /** True when the user typed one stop number rather than a name. */
  single: boolean;
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-CA");

/** Match typed text to a place: an exact stop name (case-insensitive), or a stop number. */
export function resolvePlace(idx: StopIndex, text: string): Place | null {
  const t = norm(text);
  if (!t) return null;
  const byName = idx.places.find(([n]) => norm(n) === t);
  if (byName) return { name: byName[0], stopIds: [...byName[1]], single: false };
  // "#<id>" (any stop id, as written by placeKey) or a bare stop number from the sign
  const raw = text.trim();
  const num = raw.startsWith("#") ? raw.slice(1) : /^\d+$/.test(raw) ? raw : null;
  if (num) {
    const id = idx.stops[num] ? num : Object.keys(idx.stops).find((k) => idx.stops[k]!.code === num);
    if (id) {
      const place = idx.places.find(([, ids]) => ids.includes(id));
      return { name: place?.[0] ?? id, stopIds: [id], single: true };
    }
  }
  return null;
}

/** Text that resolvePlace maps back to the same place (for the URL / input value). */
export function placeKey(p: Place): string {
  return p.single ? `#${p.stopIds[0]}` : p.name;
}

/** Routes serving any of the stops, in index order. */
export function routesAt(idx: StopIndex, stopIds: string[], order: string[]): string[] {
  const set = new Set(stopIds.flatMap((s) => idx.stops[s]?.routes ?? []));
  return order.filter((r) => set.has(r));
}

/** Place names reachable on one bus from any of `fromStops` (stops later in some pattern). */
export function reachablePlaces(docs: RouteDoc[], idx: StopIndex, fromStops: string[]): string[] {
  const from = new Set(fromStops);
  const placeOf = new Map<string, string>();
  for (const [name, ids] of idx.places) for (const id of ids) placeOf.set(id, name);
  const out = new Set<string>();
  for (const doc of docs)
    for (const p of doc.patterns) {
      const first = p.stops.findIndex((s, i) => i < p.stops.length - 1 && from.has(s));
      if (first < 0) continue;
      for (let j = first + 1; j < p.stops.length; j++) {
        const name = placeOf.get(p.stops[j]!);
        if (name) out.add(name);
      }
    }
  for (const id of fromStops) {
    const n = placeOf.get(id);
    if (n) out.delete(n);
  }
  return [...out].sort((a, b) => a.localeCompare(b, "en-CA"));
}

export interface Leg {
  doc: RouteDoc;
  dep: Departure;
  /** Pattern index of the alighting stop, or null when no destination was given. */
  alightIndex: number | null;
  /** Scheduled arrival at the destination (epoch ms), when given. */
  arriveMs: number | null;
}

export function legKey(l: Pick<Leg, "doc" | "dep">): string {
  return `${l.doc.route_id}|${l.dep.tripId}@${l.dep.serviceDate}#${l.dep.stopIndex}`;
}

/**
 * Direct departures from `fromStops` in [fromMs, toMs] on the given routes. With `toStops`, only trips that
 * reach one of them later, alighting at the first such stop; a trip passing the origin twice keeps the
 * boarding that gives the shortest ride. Without, each trip once (its first boarding in the window).
 */
export function findLegs(
  docs: RouteDoc[],
  calendar: Calendar,
  fromStops: string[],
  toStops: string[] | null,
  fromMs: number,
  toMs: number,
): Leg[] {
  const to = toStops ? new Set(toStops) : null;
  const best = new Map<string, Leg>();
  for (const doc of docs) {
    for (const sid of new Set(fromStops)) {
      for (const dep of departuresBetween(doc, calendar, sid, fromMs, toMs)) {
        const p = doc.patterns.find((q) => q.id === dep.patternId)!;
        let alightIndex: number | null = null;
        let arriveMs: number | null = null;
        if (to) {
          const j = p.stops.findIndex((s, i) => i > dep.stopIndex && to.has(s));
          if (j < 0) continue;
          alightIndex = j;
          const t = p.timings[p.trips[dep.tripIndex]![3]]!;
          arriveMs = dep.departureMs + (t.a[j]! - depOffset(p, dep)) * 1000;
        }
        const leg: Leg = { doc, dep, alightIndex, arriveMs };
        const k = `${doc.route_id}|${dep.tripId}@${dep.serviceDate}`;
        const prev = best.get(k);
        if (!prev) best.set(k, leg);
        else if (to ? (leg.arriveMs ?? 0) - leg.dep.departureMs < (prev.arriveMs ?? 0) - prev.dep.departureMs : leg.dep.departureMs < prev.dep.departureMs)
          best.set(k, leg);
      }
    }
  }
  return [...best.values()].sort(
    (a, b) => a.dep.departureMs - b.dep.departureMs || a.doc.route_id.localeCompare(b.doc.route_id, "en", { numeric: true }),
  );
}

function depOffset(p: RouteDoc["patterns"][number], dep: Departure): number {
  const row = p.trips[dep.tripIndex]!;
  const t = p.timings[row[3]]!;
  return (t.d ?? t.a)[dep.stopIndex]!;
}

/** Short seat tip for a bus card. */
export function cardTip(rec: Recommendation): string {
  if (rec.kind === "negligible") return "Sun won't matter, sit anywhere";
  if (rec.kind === "either") return "Either side, sun is about even";
  const rows = rec.rows[0] === rec.rows[1] ? `row ${rec.rows[0]}` : `rows ${rec.rows[0]}–${rec.rows[1]}`;
  return `Sit ${rec.side}, ${rec.pos}, ${rows}`;
}

// ------------------------------------------------------------------ stop search (combobox)

export interface PlaceOption {
  /** Text put in the input when chosen (resolvePlace maps it back). */
  value: string;
  label: string;
  /** Secondary line, e.g. "Routes 7 · 8 · 10". */
  detail: string;
}

/**
 * Rank places for typed text. Every word must appear in the name; names starting with the query come first,
 * then names where every word starts a word, then any substring match. Within a tier, places served by more
 * routes (stations, hubs) come first, then alphabetical. Digits also match stop numbers, offered as single stops.
 */
export function searchPlaces(
  idx: StopIndex,
  names: readonly string[],
  query: string,
  routeLabel: (routeIds: string[]) => string,
  limit = 8,
): PlaceOption[] {
  const q = norm(query);
  if (!q) return [];
  const words = q.split(" ");
  const ids = new Map(idx.places);
  const routesOf = (name: string) => [...new Set((ids.get(name) ?? []).flatMap((id) => idx.stops[id]?.routes ?? []))];
  const scored: [number, number, string][] = [];
  for (const name of names) {
    const n = norm(name);
    if (!words.every((w) => n.includes(w))) continue;
    const starts = n.startsWith(q) ? 0 : words.every((w) => new RegExp(`(^|[^a-z0-9])${escapeRe(w)}`).test(n)) ? 1 : 2;
    scored.push([starts, routesOf(name).length, name]);
  }
  scored.sort((a, b) => a[0] - b[0] || b[1] - a[1] || a[2].localeCompare(b[2], "en-CA"));
  const out: PlaceOption[] = [];
  if (/^#?\d+$/.test(q)) {
    const num = q.replace("#", "");
    for (const [id, s] of Object.entries(idx.stops)) {
      if (out.length >= Math.min(3, limit)) break;
      if (id.startsWith(num) || s.code?.startsWith(num)) {
        const place = idx.places.find(([, g]) => g.includes(id))?.[0] ?? id;
        out.push({ value: `#${id}`, label: `Stop ${s.code ?? id}`, detail: `${place} · ${routeLabel(s.routes)}` });
      }
    }
  }
  for (const [, , name] of scored) {
    if (out.length >= limit) break;
    out.push({ value: name, label: name, detail: routeLabel(routesOf(name)) });
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
