// Time strip: left and right lanes along a clock axis, shaded by the share of that side's seats in sun.
// Spans boarding -> end of line; the part after your stop is dimmed. Stop ticks are tappable to end the
// ride there.

import type { TimelineStep } from "../engine/exposure";
import { binTimeline, formatClock, rampColor } from "./model";

export interface StripStop {
  stopId: string;
  name: string;
  ms: number;
}

export interface TimeStripProps {
  timeline: TimelineStep[];
  startMs: number;
  endMs: number;
  /** End of the scored ride (your stop, or the 30-min cut). */
  scoredEndMs: number;
  stops: StripStop[];
  alightStopId: string | null;
  onPickStop: (stopId: string) => void;
}

const LABEL_W = 42;
const TICKS_H = 16;
const LANE_H = 22;
const GAP = 3;
const AXIS_H = 18;
const BIN_PX = 4;
const NIGHT = "var(--night)";

function minuteStep(spanMin: number): number {
  if (spanMin <= 20) return 5;
  if (spanMin <= 60) return 10;
  if (spanMin <= 150) return 30;
  return 60;
}

export function renderTimeStrip(el: HTMLElement, p: TimeStripProps): void {
  const width = Math.max(260, el.clientWidth || 600);
  const plotW = width - LABEL_W - 8;
  const span = Math.max(1, p.endMs - p.startMs);
  const X = (ms: number) => LABEL_W + ((ms - p.startMs) / span) * plotW;
  const n = Math.max(10, Math.floor(plotW / BIN_PX));
  const bins = binTimeline(p.timeline, p.startMs, p.endMs, n);
  const laneY = { left: TICKS_H, right: TICKS_H + LANE_H + GAP };
  const height = TICKS_H + 2 * LANE_H + GAP + AXIS_H;
  const parts: string[] = [];

  parts.push(`<text class="ts-lane" x="${LABEL_W - 6}" y="${laneY.left + 15}">Left</text>`);
  parts.push(`<text class="ts-lane" x="${LABEL_W - 6}" y="${laneY.right + 15}">Right</text>`);

  for (const b of bins) {
    const x0 = X(b.t0);
    const w = X(b.t1) - x0 + 0.5;
    for (const side of ["left", "right"] as const) {
      const fill = b.sunUp < 0.5 ? NIGHT : rampColor(b[side] * 100);
      parts.push(`<rect x="${x0.toFixed(1)}" y="${laneY[side]}" width="${w.toFixed(1)}" height="${LANE_H}" style="fill:${fill}"/>`);
    }
  }

  // dim the part after the scored ride
  if (p.scoredEndMs < p.endMs - 1000) {
    const x = X(p.scoredEndMs);
    parts.push(`<rect class="ts-dim" x="${x.toFixed(1)}" y="${TICKS_H}" width="${(LABEL_W + plotW - x).toFixed(1)}" height="${2 * LANE_H + GAP}"/>`);
    parts.push(`<line class="ts-end" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="2" y2="${TICKS_H + 2 * LANE_H + GAP}"/>`);
  }

  // stop ticks (tap to get off there)
  // Each tick's tap area runs halfway to its neighbours (max 24 px), so targets never overlap.
  const xs = p.stops.map((s) => X(s.ms));
  p.stops.forEach((s, i) => {
    const x = xs[i]!;
    const left = Math.min(12, i > 0 ? (x - xs[i - 1]!) / 2 : 12);
    const right = Math.min(12, i < xs.length - 1 ? (xs[i + 1]! - x) / 2 : 12);
    const on = s.stopId === p.alightStopId;
    const label = esc(`${s.name} · ${formatClock(s.ms)}`);
    parts.push(
      `<g class="ts-stop${on ? " is-on" : ""}" data-stop="${esc(s.stopId)}" tabindex="0" role="button" aria-label="Get off at ${label}">` +
        `<rect class="ts-hit" x="${(x - left).toFixed(1)}" y="0" width="${Math.max(1, left + right).toFixed(1)}" height="${TICKS_H + 2 * LANE_H + GAP}"/>` +
        `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${on ? 1 : 6}" y2="${TICKS_H - 1}"/>` +
        `<title>Get off at ${label}</title></g>`,
    );
  });

  // axis
  const ay = TICKS_H + 2 * LANE_H + GAP;
  const stepMin = minuteStep(span / 60000);
  const first = Math.ceil(p.startMs / (stepMin * 60000)) * stepMin * 60000;
  const labels: [number, string][] = [[p.startMs, formatClock(p.startMs)]];
  for (let t = first; t < p.endMs; t += stepMin * 60000) {
    if (X(t) - X(p.startMs) > 80 && X(p.endMs) - X(t) > 80) labels.push([t, formatClock(t)]);
  }
  labels.push([p.endMs, formatClock(p.endMs)]);
  labels.forEach(([t, txt], i) => {
    const x = X(t);
    const anchor = i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle";
    parts.push(`<line class="ts-tick" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${ay}" y2="${ay + 4}"/>`);
    parts.push(`<text class="ts-axis" x="${x.toFixed(1)}" y="${ay + 15}" text-anchor="${anchor}">${txt}</text>`);
  });

  el.innerHTML = `<svg class="timestrip" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Sun on each side over the ride">${parts.join("")}</svg>`;
  const svg = el.firstElementChild as SVGSVGElement;
  const pick = (t: EventTarget | null) => {
    const id = (t as Element | null)?.closest?.("[data-stop]")?.getAttribute("data-stop");
    if (id) p.onPickStop(id);
  };
  svg.addEventListener("click", (e) => pick(e.target));
  svg.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(e.target);
    }
  });
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
