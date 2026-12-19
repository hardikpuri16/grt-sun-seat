// Phase 5 batch run: every scheduled weekday trip, end to end, scored on several dates and occupancies.
// Run from web/: node --import ./scripts/ts-resolve.mjs scripts/phase5.ts [--limit N] [--bus file.json --tag name --occ 0.5]
// Writes ../analysis/out/trips[_tag].csv and seats[_tag].csv. --bus swaps the geometry (sensitivity runs).
//
// shortcut: the feed only covers Nov–Dec 2026, so the weekday timetable of SCHEDULE_DATE is replayed on each
// study date at the same local clock times. Assumes GRT's timetable is roughly stable through the year.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadBus } from "../src/bus/validate.ts";
import { computeExposure } from "../src/engine/exposure.ts";
import { recommend } from "../src/engine/recommend.ts";
import { buildRide } from "../src/engine/trip.ts";
import type { Calendar, RouteDoc } from "../src/engine/types.ts";

const SCHEDULE_DATE = "20261118"; // a Wednesday inside the feed's service window
const DATES: Record<string, string> = {
  winter: "20261221", // December solstice
  equinox: "20270320", // March equinox
  summer: "20270621", // June solstice
};
const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const OCCUPANCIES = arg("--occ") ? [Number(arg("--occ"))] : [0, 0.5];
const tag = arg("--tag") ? `_${arg("--tag")}` : "";
const limit = Number(arg("--limit")) || Infinity;
const data = new URL("../public/data/", import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, data), "utf8"));
const bus = loadBus(JSON.parse(readFileSync(arg("--bus") ?? new URL("../src/bus/generic40.json", import.meta.url), "utf8")));
const calendar: Calendar = read("calendar.json");
const index = read("index.json");

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sideOf = new Map(bus.seats.map((s) => [s.id, s.side]));

const tripCols = [
  "route", "pattern", "direction", "trip_id", "dep_min", "dur_min", "date", "occ", "sun_up_frac", "elev_mean",
  "left_pct", "right_pct", "left_score", "right_score", "mean_pct", "min_pct", "max_pct",
  "rec_kind", "rec_side", "rec_pos", "rec_pct", "heur_side", "heur_strength",
];
const tripRows: string[] = [tripCols.join(",")];
// seat sums per date|occ, for the average heat map
const seatSum = new Map<string, Map<string, number>>();
let n = 0;
const t0 = Date.now();

outer: for (const r of index.routes) {
  const doc: RouteDoc = read(r.file);
  const active = new Set(doc.services.map((sid, i) => (calendar[sid]?.includes(SCHEDULE_DATE) ? i : -1)));
  for (const p of doc.patterns) {
    p.trips.forEach((row, ti) => {
      if (!active.has(row[1]) || n >= limit) return;
      n++;
      for (const [label, date] of Object.entries(DATES)) {
        const ride = buildRide(doc, { patternId: p.id, tripIndex: ti, serviceDate: date, stopIndex: 0 });
        for (const occ of OCCUPANCIES) {
          const ex = computeExposure(ride.samples, bus, { occupancy: occ });
          const rec = recommend(bus, ex.seats);
          const pct = (side: string, k: "pctLit" | "score") => mean(ex.seats.filter((s) => sideOf.get(s.id) === side).map((s) => s[k]));
          const up = ex.timeline.filter((s) => s.elevation > 0);
          // Naive baseline: sit opposite the side the sun is on, weighted by time and cos(elevation).
          const h = up.reduce((a, s) => a + Math.sin((s.rel * Math.PI) / 180) * Math.cos((s.elevation * Math.PI) / 180) * s.dt, 0);
          const hNorm = up.reduce((a, s) => a + Math.cos((s.elevation * Math.PI) / 180) * s.dt, 0);
          const recIds = rec.kind === "side" ? new Set(rec.seatIds) : null;
          const pcts = ex.seats.map((s) => s.pctLit);
          tripRows.push([
            doc.route_id, p.id, p.direction_id ?? "", row[0], Math.round(row[2] / 60),
            ((ride.endMs - ride.startMs) / 60000).toFixed(1), label, occ,
            (ex.sunUpSeconds / ex.totalSeconds).toFixed(4),
            up.length ? mean(up.map((s) => s.elevation)).toFixed(2) : "",
            pct("left", "pctLit").toFixed(3), pct("right", "pctLit").toFixed(3),
            pct("left", "score").toFixed(1), pct("right", "score").toFixed(1),
            mean(pcts).toFixed(3), Math.min(...pcts).toFixed(3), Math.max(...pcts).toFixed(3),
            rec.kind, rec.kind === "side" ? rec.side : "", rec.kind === "side" ? rec.pos : "",
            recIds ? mean(ex.seats.filter((s) => recIds.has(s.id)).map((s) => s.pctLit)).toFixed(3) : "",
            up.length ? (h > 0 ? "left" : "right") : "", hNorm ? (Math.abs(h) / hNorm).toFixed(4) : "",
          ].join(","));
          const key = `${label}|${occ}`;
          const m = seatSum.get(key) ?? new Map<string, number>();
          for (const s of ex.seats) m.set(s.id, (m.get(s.id) ?? 0) + s.pctLit);
          seatSum.set(key, m);
        }
      }
    });
    if (n >= limit) break outer;
  }
  console.error(`route ${doc.route_id}: ${n} trips, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

const seatRows = ["date,occ,seat,side,row,pos,x,mean_pct"];
for (const [key, m] of seatSum) {
  const [label, occ] = key.split("|");
  for (const s of bus.seats) seatRows.push([label, occ, s.id, s.side, s.row, s.pos, s.x, (m.get(s.id)! / n).toFixed(3)].join(","));
}

const out = new URL("../../analysis/out/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL(`trips${tag}.csv`, out), tripRows.join("\n") + "\n");
writeFileSync(new URL(`seats${tag}.csv`, out), seatRows.join("\n") + "\n");
console.error(`done: ${n} trips x ${Object.keys(DATES).length} dates x ${OCCUPANCIES.length} occupancies`);
