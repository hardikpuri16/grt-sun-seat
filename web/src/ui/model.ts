// Pure helpers for the UI: colour scales, stop lists, timeline binning, URL state, formatting.
// No DOM access here so it can be unit-tested.

import type { TimelineStep } from "../engine/exposure";
import { addDays, localParts, localToUtcMs, parseYmd, TIMEZONE } from "../engine/time";

// ------------------------------------------------------------------ colour

/** % of ride in direct sun: below LOW_MAX is "low", above MED_MAX is "high". Provisional (tune in Phase 5). */
export const LOW_MAX = 15;
export const MED_MAX = 40;

export type Bucket = "low" | "medium" | "high";

export function bucketOf(pct: number): Bucket {
  if (pct < LOW_MAX) return "low";
  if (pct <= MED_MAX) return "medium";
  return "high";
}

export const BUCKET_COLOR: Record<Bucket, string> = {
  low: "#d9e5f7",
  medium: "#fbbf24",
  high: "#ea580c",
};

/** Continuous scale stops: [pct, hex]. Cool cobalt tint #d9e5f7 (shade) -> pale amber -> amber -> burnt orange. */
const RAMP: [number, string][] = [
  [0, "#d9e5f7"],
  [15, "#fde68a"],
  [40, "#f59e0b"],
  [100, "#c2410c"],
];

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

export function rampColor(pct: number): string {
  const p = Math.min(100, Math.max(0, pct));
  for (let i = 1; i < RAMP.length; i++) {
    const [p1, c1] = RAMP[i]!;
    if (p <= p1) {
      const [p0, c0] = RAMP[i - 1]!;
      const f = p1 === p0 ? 0 : (p - p0) / (p1 - p0);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      return rgbToHex([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
    }
  }
  return RAMP[RAMP.length - 1]![1];
}

export type ScaleMode = "buckets" | "continuous";

export function seatColor(pct: number, mode: ScaleMode): string {
  return mode === "buckets" ? BUCKET_COLOR[bucketOf(pct)] : rampColor(pct);
}

/** Dark or light text for legibility on a fill. */
export function textOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.3 ? "#1b1b1b" : "#ffffff";
}

// ------------------------------------------------------------------ timeline binning

export interface StripBin {
  t0: number;
  t1: number;
  /** Share of seconds in this bin with the sun up (0..1). */
  sunUp: number;
  /** dt-weighted mean of litFrac per side (0..1), over all seconds in the bin. */
  left: number;
  right: number;
}

/** Bin timeline steps into n equal time bins over [startMs, endMs]; each step goes to the bin of its midpoint. */
export function binTimeline(steps: TimelineStep[], startMs: number, endMs: number, n: number): StripBin[] {
  const span = Math.max(1, endMs - startMs);
  const bins = Array.from({ length: n }, (_, i) => ({
    t0: startMs + (span * i) / n,
    t1: startMs + (span * (i + 1)) / n,
    w: 0,
    up: 0,
    left: 0,
    right: 0,
  }));
  for (const s of steps) {
    const i = Math.min(n - 1, Math.max(0, Math.floor(((s.t - startMs) / span) * n)));
    const b = bins[i]!;
    b.w += s.dt;
    if (s.side !== null) b.up += s.dt;
    b.left += s.litFrac.left * s.dt;
    b.right += s.litFrac.right * s.dt;
  }
  return bins.map((b) => ({
    t0: b.t0,
    t1: b.t1,
    sunUp: b.w ? b.up / b.w : 0,
    left: b.w ? b.left / b.w : 0,
    right: b.w ? b.right / b.w : 0,
  }));
}

export interface RideSummary {
  minutes: number;
  sunUpFrac: number;
  /** Share of sun-up time the sun is on each wall (ahead/behind fold into neither). */
  leftFrac: number;
  rightFrac: number;
}

export function summarize(steps: TimelineStep[]): RideSummary {
  let total = 0;
  let up = 0;
  let left = 0;
  let right = 0;
  for (const s of steps) {
    total += s.dt;
    if (s.side === null) continue;
    up += s.dt;
    if (s.side === "left") left += s.dt;
    if (s.side === "right") right += s.dt;
  }
  return {
    minutes: total / 60,
    sunUpFrac: total ? up / total : 0,
    leftFrac: up ? left / up : 0,
    rightFrac: up ? right / up : 0,
  };
}

export function summaryText(s: RideSummary): string {
  const mins = `${Math.max(1, Math.round(s.minutes))} min ride`;
  if (s.sunUpFrac === 0) return `${mins} · sun is down the whole ride`;
  const parts = [mins];
  if (s.sunUpFrac < 0.99) parts.push(`sun up ${Math.round(100 * s.sunUpFrac)}% of it`);
  const side = s.leftFrac >= s.rightFrac ? "left" : "right";
  const frac = Math.max(s.leftFrac, s.rightFrac);
  parts.push(frac > 0.9 ? `sun on your ${side} throughout` : `sun on your ${side} ${Math.round(100 * frac)}% of the time`);
  return parts.join(" · ");
}

// ------------------------------------------------------------------ time formatting

export function formatClock(ms: number): string {
  const { h, mi } = localParts(ms);
  const ap = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mi).padStart(2, "0")} ${ap}`;
}

/** YYYYMMDD <-> YYYY-MM-DD (for <input type=date>). */
export const ymdToIso = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
export const isoToYmd = (iso: string) => iso.replaceAll("-", "");

/** [start, end) of a local calendar day, epoch ms. */
export function localDayRange(ymd: string): [number, number] {
  const [y, m, d] = parseYmd(ymd);
  const [y2, m2, d2] = parseYmd(addDays(ymd, 1));
  return [localToUtcMs(y, m, d, 0, 0, 0, TIMEZONE), localToUtcMs(y2, m2, d2, 0, 0, 0, TIMEZONE)];
}

// ------------------------------------------------------------------ URL state

export interface UiState {
  /** From / To as typed: a stop name, or "#<stop id>" for a single stop. */
  from?: string;
  to?: string;
  /** "now", or a local date-time "YYYYMMDDTHHMM". */
  at: "now" | string;
  /** Route ids to show; undefined = all routes at the stop. */
  routes?: string[];
  /** Chosen bus (legKey). */
  bus?: string;
  occ: number; // 0..100
  scale: ScaleMode;
}

export const DEFAULT_STATE: UiState = { at: "now", occ: 50, scale: "buckets" };

export function encodeState(s: UiState): string {
  const q = new URLSearchParams();
  if (s.from) q.set("from", s.from);
  if (s.to) q.set("to", s.to);
  if (s.at !== "now") q.set("at", s.at);
  if (s.routes) q.set("routes", s.routes.join(","));
  if (s.bus) q.set("bus", s.bus);
  if (s.occ !== DEFAULT_STATE.occ) q.set("o", String(s.occ));
  if (s.scale !== DEFAULT_STATE.scale) q.set("c", s.scale === "continuous" ? "c" : "b");
  return q.toString();
}

export function decodeState(hash: string): UiState {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const s: UiState = { ...DEFAULT_STATE };
  const from = q.get("from")?.trim();
  if (from) s.from = from;
  const to = q.get("to")?.trim();
  if (to) s.to = to;
  const at = q.get("at");
  if (at && /^\d{8}T\d{4}$/.test(at)) s.at = at;
  const routes = q.get("routes");
  if (routes !== null) s.routes = routes.split(",").filter(Boolean);
  const bus = q.get("bus");
  if (bus) s.bus = bus;
  const o = Number(q.get("o"));
  if (q.get("o") !== null && Number.isFinite(o)) s.occ = Math.min(100, Math.max(0, Math.round(o)));
  if (q.get("c") === "c") s.scale = "continuous";
  return s;
}

/** "YYYYMMDDTHHMM" <-> date "YYYY-MM-DD" + time "HH:MM" (for the date/time inputs). */
export function splitAt(at: string): { date: string; time: string } {
  return { date: ymdToIso(at.slice(0, 8)), time: `${at.slice(9, 11)}:${at.slice(11, 13)}` };
}
export function joinAt(dateIso: string, time: string): string {
  return `${isoToYmd(dateIso)}T${time.replace(":", "").slice(0, 4)}`;
}
export function atToMs(at: string): number {
  return localToUtcMs(+at.slice(0, 4), +at.slice(4, 6), +at.slice(6, 8), +at.slice(9, 11), +at.slice(11, 13), 0, TIMEZONE);
}
/** Local "YYYYMMDDTHHMM" for an instant. */
export function msToAt(ms: number): string {
  const l = localParts(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${l.y}${p(l.mo)}${p(l.d)}T${p(l.h)}${p(l.mi)}`;
}
