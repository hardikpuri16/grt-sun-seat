// Top-down seat heat map. Front of the bus at the top, so the bus's left side is on the screen's left.
// Drawn in metres via the SVG viewBox: screen x = bus y (from the left wall), screen y = bus x (from the front).

import { seatFootprint } from "../bus/validate";
import type { SeatExposure } from "../engine/exposure";
import type { BusGeometry, EndGlazing, Seat } from "../engine/types";
import { seatColor, textOn, type ScaleMode } from "./model";

export interface HeatMapProps {
  bus: BusGeometry;
  /** null = no ride yet: draw the empty bus. */
  seats: SeatExposure[] | null;
  highlight: Set<string>;
  selected: string | null;
  scale: ScaleMode;
  onSelect: (seatId: string | null) => void;
}

const PAD_L = 0.55; // room for row numbers
const PAD_R = 0.2;
const PAD_T = 0.55; // "FRONT"
const PAD_B = 0.35;
const f = (n: number) => +n.toFixed(3);

export function seatDescription(seat: Seat): string {
  const side = seat.side === "left" ? "Left" : "Right";
  if (seat.facing === "inward") return `${side} sideways seat, row ${seat.row}`;
  return `${side} ${seat.pos} seat, row ${seat.row}`;
}

function endGlass(g: EndGlazing, W: number, yLine: number, cls: string): string {
  const y0 = g.y_start ?? 0;
  const y1 = g.y_end ?? W;
  return `<line class="${cls}" x1="${f(y0 + 0.1)}" y1="${f(yLine)}" x2="${f(y1 - 0.1)}" y2="${f(yLine)}"/>`;
}

export function renderHeatMap(el: HTMLElement, p: HeatMapProps): void {
  const { bus } = p;
  const W = bus.width;
  const L = bus.length;
  const byId = new Map((p.seats ?? []).map((s) => [s.id, s]));
  const parts: string[] = [];

  // body
  parts.push(`<rect class="hm-body" x="0" y="0" width="${W}" height="${L}" rx="0.28"/>`);
  // raised rear section
  const raised = bus.seats.filter((s) => (s.floor_z ?? 0) > 0);
  if (raised.length) {
    const x0 = Math.min(...raised.map((s) => seatFootprint(s, bus).x0)) - 0.1;
    parts.push(`<rect class="hm-raised" x="0.04" y="${f(x0)}" width="${f(W - 0.08)}" height="${f(L - x0 - 0.04)}" rx="0.22"/>`);
    parts.push(`<text class="hm-note" x="${f(W / 2)}" y="${f(x0 + 0.17)}">step up</text>`);
  }
  // driver
  parts.push(`<rect class="hm-driver" x="0.18" y="0.75" width="0.7" height="0.75" rx="0.1"/>`);
  parts.push(`<text class="hm-note" x="0.53" y="1.17">driver</text>`);

  // glazing on the side walls
  for (const side of ["left", "right"] as const) {
    const y = side === "left" ? 0 : W;
    for (const g of bus.side_glazing[side]) {
      const cls = g.kind === "door" ? "hm-door" : "hm-glass";
      parts.push(`<line class="${cls}" x1="${y}" y1="${f(g.x_start)}" x2="${y}" y2="${f(g.x_end)}"/>`);
    }
  }
  parts.push(endGlass(bus.windshield, W, 0, "hm-glass"));
  if (bus.rear_window) parts.push(endGlass(bus.rear_window, W, L, "hm-glass"));

  // row numbers
  const rows = new Map<number, number[]>();
  for (const s of bus.seats) rows.set(s.row, [...(rows.get(s.row) ?? []), s.x]);
  for (const [row, xs] of rows) {
    const x = xs.reduce((a, b) => a + b, 0) / xs.length;
    parts.push(`<text class="hm-row" x="${-0.28}" y="${f(x + 0.06)}">${row}</text>`);
  }

  // seats
  for (const seat of bus.seats) {
    const fp = seatFootprint(seat, bus);
    const r = byId.get(seat.id);
    const fill = r ? seatColor(r.pctLit, p.scale) : "var(--seat-empty)";
    const cls = ["hm-seat"];
    if (p.highlight.has(seat.id)) cls.push("is-best");
    if (p.selected === seat.id) cls.push("is-selected");
    const pct = r ? Math.round(r.pctLit) : null;
    const label = `${seatDescription(seat)}${pct !== null ? `: in direct sun ${pct}% of the ride` : ""}${
      p.highlight.has(seat.id) ? " (recommended)" : ""
    }`;
    parts.push(
      `<g class="${cls.join(" ")}" data-seat="${seat.id}" tabindex="0" role="button" aria-label="${label}">` +
        `<rect x="${f(fp.y0 + 0.02)}" y="${f(fp.x0 + 0.02)}" width="${f(fp.y1 - fp.y0 - 0.04)}" height="${f(fp.x1 - fp.x0 - 0.04)}" rx="0.07" style="fill:${fill}"/>` +
        (pct !== null
          ? `<text x="${f((fp.y0 + fp.y1) / 2)}" y="${f((fp.x0 + fp.x1) / 2 + 0.055)}" style="fill:${r ? textOn(seatColor(r.pctLit, p.scale)) : "inherit"}">${pct}</text>`
          : "") +
        `<title>${label}</title></g>`,
    );
  }

  parts.push(`<text class="hm-label" x="${f(W / 2)}" y="-0.25">▲ FRONT</text>`);
  parts.push(`<text class="hm-side" x="0.05" y="${f(L + 0.27)}">left</text>`);
  parts.push(`<text class="hm-side end" x="${f(W - 0.05)}" y="${f(L + 0.27)}">right</text>`);

  const vb = `${-PAD_L} ${-PAD_T} ${f(W + PAD_L + PAD_R)} ${f(L + PAD_T + PAD_B)}`;
  el.innerHTML = `<svg class="heatmap" viewBox="${vb}" role="group" aria-label="Seat map, front of bus at top">${parts.join("")}</svg>`;

  const svg = el.firstElementChild as SVGSVGElement;
  const pick = (target: EventTarget | null) => {
    const g = (target as Element | null)?.closest?.("[data-seat]");
    const id = g?.getAttribute("data-seat") ?? null;
    p.onSelect(id && id !== p.selected ? id : null);
  };
  svg.addEventListener("click", (e) => pick(e.target));
  svg.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(e.target);
    }
  });
}
