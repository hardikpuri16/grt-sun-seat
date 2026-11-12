import "@fontsource-variable/public-sans";
import "@fontsource-variable/lexend";
import "./style.css";
import generic40 from "./bus/generic40.json";
import { loadBus } from "./bus/validate";
import { computeExposure, type ExposureResult } from "./engine/exposure";
import { recommend } from "./engine/recommend";
import { localYmd } from "./engine/time";
import { buildRide, DEFAULT_MAX_MINUTES, type Ride } from "./engine/trip";
import type { Calendar, RouteDoc } from "./engine/types";
import { BusList, type BusCard } from "./ui/BusList";
import { cardTip, findLegs, legKey, placeKey, reachablePlaces, resolvePlace, routesAt, searchPlaces, type Leg, type StopIndex } from "./ui/find";
import { renderHeatMap, seatDescription } from "./ui/HeatMap";
import {
  atToMs,
  BUCKET_COLOR,
  decodeState,
  encodeState,
  formatClock,
  joinAt,
  LOW_MAX,
  MED_MAX,
  msToAt,
  rampColor,
  splitAt,
  summarize,
  summaryText,
  ymdToIso,
  type UiState,
} from "./ui/model";
import { renderTimeStrip, type StripStop } from "./ui/TimeStrip";
import { TripForm, type TripFormEvent } from "./ui/TripForm";

interface IndexRoute {
  route_id: string;
  short_name: string;
  long_name: string;
  file: string;
}
interface IndexDoc {
  feed: { downloaded_at: string };
  service_start: string;
  service_end: string;
  routes: IndexRoute[];
}

const BASE = import.meta.env.BASE_URL;
const bus = loadBus(generic40);
/** How far ahead to look for buses, and how many cards to show per step. */
const LOOKAHEAD_H = 6;
const PAGE = 6;

// ------------------------------------------------------------------ layout

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <header class="hero">
    <div class="hero-inner brand">
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <g stroke="#f59e0b" stroke-width="2.4" stroke-linecap="round">
          <line x1="32" y1="2.5" x2="32" y2="5.5"/><line x1="41.5" y1="12" x2="38.5" y2="12"/>
          <line x1="38.7" y1="5.3" x2="36.6" y2="7.4"/><line x1="25.3" y1="5.3" x2="27.4" y2="7.4"/>
        </g>
        <circle cx="32" cy="12" r="5" fill="#f59e0b"/>
        <rect x="3" y="15" width="28" height="20" rx="5" fill="#fff"/>
        <rect x="6.5" y="18.5" width="9" height="7" rx="1.5" fill="#0047ab"/>
        <rect x="18.5" y="18.5" width="9" height="7" rx="1.5" fill="#0047ab"/>
        <circle cx="10" cy="36" r="3.2" fill="#fff" stroke="#0047ab" stroke-width="2"/>
        <circle cx="24" cy="36" r="3.2" fill="#fff" stroke="#0047ab" stroke-width="2"/>
      </svg>
      <div>
        <h1>GRT Sun Seat</h1>
        <p class="tag">Find the shadiest seat on your Grand River Transit bus.</p>
      </div>
    </div>
  </header>
  <main class="page">
    <div class="pick-col"></div>
    <section class="detail card" aria-labelledby="headline" hidden>
      <div class="headline">
        <p class="eyebrow" id="eyebrow"></p>
        <h2 id="headline"></h2>
        <p id="summary"></p>
      </div>
      <div class="layout">
        <div class="map-col" id="map"></div>
        <div class="side-col">
          <p class="seat-detail" id="detail"></p>
          <div class="legend" id="legend"></div>
          <h3>When each side gets sun</h3>
          <div id="strip" class="strip"></div>
          <p class="hint">Shade = share of that side's seats in direct sun. Dark = sun down. Tap a stop tick to get off there.</p>
          <p class="hint precision">Left vs right is reliable. Differences between rows and window/aisle depend on
            estimated bus measurements, so treat them as a guide.</p>
        </div>
      </div>
    </section>
  </main>
  <footer class="foot" id="foot"></footer>`;

const $ = (id: string) => document.getElementById(id)!;
const form = new TripForm(onFormEvent, (field, q) =>
  stopIdx ? searchPlaces(stopIdx, field === "from" ? allPlaces : toPlaces, q, routeLabel) : [],
);
const list = new BusList(
  (key) => {
    state = { ...state, bus: key };
    void refresh().then(() => {
      // single-column (phone) layout: the seat map sits below the list, so bring it into view
      const detail = document.querySelector<HTMLElement>(".detail");
      if (detail && !detail.hidden && !matchMedia("(min-width: 900px)").matches) {
        const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
        detail.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
      }
    });
  },
  () => {
    shown += PAGE;
    void refresh();
  },
);
app.querySelector(".pick-col")!.append(form.el, list.el);

// ------------------------------------------------------------------ data

let index: IndexDoc;
let calendar: Calendar;
let stopIdx: StopIndex;
let allPlaces: string[] = [];
/** Places reachable from the current From stop (suggestions for To). */
let toPlaces: string[] = [];
let shortName = new Map<string, string>();
const routeLabel = (ids: string[]) => {
  const names = ids.map((r) => shortName.get(r) ?? r).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return names.length ? `${names.length === 1 ? "Route" : "Routes"} ${names.join(" · ")}` : "";
};
const placeOf = new Map<string, string>();
const routeCache = new Map<string, Promise<RouteDoc>>();

function loadRoute(id: string): Promise<RouteDoc> {
  let p = routeCache.get(id);
  if (!p) {
    const r = index.routes.find((x) => x.route_id === id);
    if (!r) return Promise.reject(new Error(`unknown route ${id}`));
    p = fetch(BASE + "data/" + r.file).then((res) => {
      if (!res.ok) throw new Error(`route ${id}: HTTP ${res.status}`);
      return res.json() as Promise<RouteDoc>;
    });
    p.catch(() => routeCache.delete(id));
    routeCache.set(id, p);
  }
  return p;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

// ------------------------------------------------------------------ state

let state: UiState = decodeState(location.hash);
let shown = PAGE;
let selectedSeat: string | null = null;
let renderToken = 0;

function onFormEvent(e: TripFormEvent): void {
  switch (e.kind) {
    case "from": {
      const before = state.from ? resolvePlace(stopIdx, state.from)?.name : undefined;
      state = { ...state, from: e.text };
      if (resolvePlace(stopIdx, e.text)?.name !== before) state = { ...state, routes: undefined, bus: undefined };
      shown = PAGE;
      break;
    }
    case "to":
      state = { ...state, to: e.text, bus: undefined };
      break;
    case "when": {
      const at = e.mode === "now" ? "now" : e.date && e.time ? joinAt(e.date, e.time) : msToAt(Date.now());
      state = { ...state, at, bus: undefined };
      shown = PAGE;
      break;
    }
    case "routes":
      state = { ...state, routes: e.selected, bus: undefined };
      break;
    case "occ":
      state = { ...state, occ: e.value };
      break;
    case "scale":
      state = { ...state, scale: e.value };
      break;
  }
  void refresh();
}

window.addEventListener("hashchange", () => {
  if (location.hash.replace(/^#/, "") !== encodeState(state)) {
    state = decodeState(location.hash);
    void refresh();
  }
});

// ------------------------------------------------------------------ rides (cached)

const rideCache = new Map<string, Ride>();
const expCache = new Map<string, ExposureResult>();

function cached<T>(m: Map<string, T>, key: string, make: () => T): T {
  let v = m.get(key);
  if (v === undefined) {
    v = make();
    if (m.size > 80) m.clear();
    m.set(key, v);
  }
  return v;
}

const rideKey = (leg: Leg) => `${legKey(leg)}>${leg.alightIndex ?? "30"}`;
const legRide = (leg: Leg) =>
  cached(rideCache, rideKey(leg), () =>
    leg.alightIndex !== null
      ? buildRide(leg.doc, leg.dep, { alightIndex: leg.alightIndex })
      : buildRide(leg.doc, leg.dep, { mode: "minutes", maxMinutes: DEFAULT_MAX_MINUTES }),
  );
const fullRide = (leg: Leg) => cached(rideCache, `${legKey(leg)}>end`, () => buildRide(leg.doc, leg.dep, { mode: "end" }));
const exposure = (key: string, ride: Ride, occ: number) =>
  cached(expCache, `${key}|${occ}`, () => computeExposure(ride.samples, bus, { occupancy: occ / 100 }));

// ------------------------------------------------------------------ main refresh

async function refresh(): Promise<void> {
  const token = ++renderToken;
  const fromPlace = state.from ? resolvePlace(stopIdx, state.from) : null;
  const toPlace = state.to ? resolvePlace(stopIdx, state.to) : null;

  let docs: RouteDoc[] = [];
  let loadError = "";
  if (fromPlace) {
    const order = index.routes.map((r) => r.route_id);
    try {
      docs = await Promise.all(routesAt(stopIdx, fromPlace.stopIds, order).map(loadRoute));
    } catch (e) {
      loadError = (e as Error).message;
    }
    if (token !== renderToken) return;
  }

  toPlaces = fromPlace ? reachablePlaces(docs, stopIdx, fromPlace.stopIds) : [];
  const toReachable = !!toPlace && toPlaces.includes(toPlace.name) && toPlace.name !== fromPlace?.name;
  const fromHint = state.from && !fromPlace ? "Choose a stop from the list, or type its number from the stop sign." : "";
  let toHint = "";
  if (state.to && !toPlace) toHint = "Choose a stop from the list.";
  else if (toPlace && fromPlace && !toReachable) toHint = `No direct bus from ${fromPlace.name} to ${toPlace.name}`.replace(/\.?$/, ".");

  const chips = docs.map((d) => ({ id: d.route_id, label: d.short_name, title: d.long_name }));
  const selectedRoutes = new Set(state.routes ? state.routes.filter((r) => chips.some((c) => c.id === r)) : chips.map((c) => c.id));

  const nowMs = Date.now();
  const startMs = state.at === "now" ? nowMs : atToMs(state.at);
  const at = state.at === "now" ? splitAt(msToAt(nowMs)) : splitAt(state.at);
  const day = localYmd(startMs);
  const inService = day >= index.service_start && day <= index.service_end;

  let legs: Leg[] = [];
  if (fromPlace && !loadError && inService && !(toPlace && !toReachable)) {
    legs = findLegs(
      docs.filter((d) => selectedRoutes.has(d.route_id)),
      calendar,
      fromPlace.stopIds,
      toReachable ? toPlace!.stopIds : null,
      startMs - 60_000,
      startMs + LOOKAHEAD_H * 3600e3,
    );
  }
  const visible = legs.slice(0, shown);
  let sel = visible.find((l) => legKey(l) === state.bus) ?? legs.find((l) => legKey(l) === state.bus);
  if (!sel && visible.length) sel = visible[0];
  state.bus = sel ? legKey(sel) : undefined;
  if (sel && !visible.includes(sel)) visible.push(sel);

  // canonical text in the URL once a place is recognised
  const urlState: UiState = { ...state };
  if (fromPlace) urlState.from = placeKey(fromPlace);
  if (toPlace) urlState.to = placeKey(toPlace);
  if (state.routes && selectedRoutes.size === chips.length) urlState.routes = undefined;
  const hash = encodeState(urlState);
  if (location.hash.replace(/^#/, "") !== hash) history.replaceState(null, "", hash ? `#${hash}` : location.pathname);

  form.update({
    fromText: state.from ?? "",
    toText: state.to ?? "",
    fromHint,
    toHint,
    mode: state.at === "now" ? "now" : "at",
    date: at.date,
    time: at.time,
    dateMin: ymdToIso(index.service_start),
    dateMax: ymdToIso(index.service_end),
    chips,
    selectedRoutes,
    occ: state.occ,
    scale: state.scale,
  });

  let status = "";
  if (!fromPlace) status = "Enter the stop where you get on.";
  else if (loadError) status = `Couldn't load the schedule: ${loadError}`;
  else if (!inService) status = "The schedule only covers " + `${ymdToIso(index.service_start)} to ${ymdToIso(index.service_end)}. Pick a time in that range.`;
  else if (toPlace && !toReachable) status = toHint;
  else if (selectedRoutes.size === 0) status = "No routes selected.";
  else if (legs.length === 0) status = `No buses in the next ${LOOKAHEAD_H} hours.`;
  else status = `Next buses from ${fromPlace.name}${toReachable ? ` to ${toPlace!.name}` : ""}`;

  const cards: BusCard[] = visible.map((l) => {
    const mins = Math.round((l.dep.departureMs - nowMs) / 60000);
    const soon = state.at === "now" ? (mins <= 0 ? " · now" : mins < 60 ? ` · in ${mins} min` : "") : "";
    return {
      key: legKey(l),
      route: l.doc.short_name,
      headsign: l.dep.headsign,
      when: formatClock(l.dep.departureMs) + soon,
      ride: l.arriveMs ? `${Math.max(1, Math.round((l.arriveMs - l.dep.departureMs) / 60000))} min ride` : "",
    };
  });
  list.render(status, cards, state.bus ?? null, legs.length > shown);

  if (sel) renderDetail(sel);
  else {
    ($("map").closest(".detail") as HTMLElement).hidden = true;
    lastStrip = null;
  }
  scheduleTips(visible, token);
}

// ------------------------------------------------------------------ seat tips on cards (progressive)

function scheduleTips(legs: Leg[], token: number): void {
  const queue = [...legs];
  const step = () => {
    if (token !== renderToken) return;
    const leg = queue.shift();
    if (!leg) return;
    const ride = legRide(leg);
    const rec = recommend(bus, exposure(rideKey(leg), ride, state.occ).seats);
    list.setTip(legKey(leg), cardTip(rec), rec.kind);
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
}

// ------------------------------------------------------------------ detail

let lastStrip: (() => void) | null = null;

function renderDetail(leg: Leg): void {
  const section = $("map").closest(".detail") as HTMLElement;
  section.hidden = false;
  const ride = legRide(leg);
  const full = fullRide(leg);
  const exp = exposure(rideKey(leg), ride, state.occ);
  const fullExp = exposure(`${legKey(leg)}>end`, full, state.occ);
  const rec = recommend(bus, exp.seats);
  const p = leg.doc.patterns.find((q) => q.id === leg.dep.patternId)!;

  $("eyebrow").innerHTML = "";
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.textContent = leg.doc.short_name;
  badge.setAttribute("aria-label", `Route ${leg.doc.short_name}`);
  $("eyebrow").append(badge, `to ${leg.dep.headsign}`);
  $("headline").textContent = rec.text;
  $("headline").className = `kind-${rec.kind}`;
  const where =
    leg.alightIndex !== null
      ? `to ${leg.doc.stops[p.stops[leg.alightIndex]!]?.name ?? ""}`
      : `first ${DEFAULT_MAX_MINUTES} min (no stop set)`;
  $("summary").textContent = `${formatClock(ride.startMs)}–${formatClock(ride.endMs)}, ${where} · ${summaryText(summarize(exp.timeline))} · bus ${state.occ}% full`;

  const highlight = new Set(rec.kind === "side" ? rec.seatIds : []);
  const drawMap = () =>
    renderHeatMap($("map"), {
      bus,
      seats: exp.seats,
      highlight,
      selected: selectedSeat,
      scale: state.scale,
      onSelect: (id) => {
        selectedSeat = id;
        drawMap();
        drawDetail();
      },
    });
  const drawDetail = () => {
    const seat = bus.seats.find((s) => s.id === selectedSeat);
    const r = exp.seats.find((s) => s.id === selectedSeat);
    if (!seat || !r) {
      $("detail").textContent = "Tap a seat for details.";
      return;
    }
    const mins = r.litSeconds / 60;
    $("detail").innerHTML = `<strong>${seatDescription(seat)}</strong>: direct sun for about ${
      mins < 1 && mins > 0 ? "&lt;1" : Math.round(mins)
    } of ${Math.round(exp.totalSeconds / 60)} min (${Math.round(r.pctLit)}%)${highlight.has(seat.id) ? " · recommended" : ""}.`;
  };
  drawMap();
  drawDetail();
  drawLegend();

  const stops: StripStop[] = [];
  const seen = new Set<string>();
  for (let i = leg.dep.stopIndex + 1; i < p.stops.length; i++) {
    const sid = p.stops[i]!;
    if (seen.has(sid)) continue;
    seen.add(sid);
    const row = p.trips[leg.dep.tripIndex]!;
    const t = p.timings[row[3]]!;
    stops.push({ stopId: sid, name: leg.doc.stops[sid]?.name ?? sid, ms: leg.dep.departureMs + (t.a[i]! - (t.d ?? t.a)[leg.dep.stopIndex]!) * 1000 });
  }
  const alightStop = leg.alightIndex !== null ? p.stops[leg.alightIndex]! : null;
  const drawStrip = () =>
    renderTimeStrip($("strip"), {
      timeline: fullExp.timeline,
      startMs: full.startMs,
      endMs: full.endMs,
      scoredEndMs: ride.endMs,
      stops,
      alightStopId: alightStop,
      onPickStop: (sid) => {
        state = { ...state, to: placeOf.get(sid) ?? `#${sid}`, bus: legKey(leg) };
        void refresh();
      },
    });
  drawStrip();
  lastStrip = drawStrip;
}

new ResizeObserver(() => lastStrip?.()).observe($("strip"));

function drawLegend(): void {
  const el = $("legend");
  if (state.scale === "buckets") {
    el.innerHTML =
      `<span class="lg-title">% of ride in direct sun</span>` +
      `<span class="key"><i style="background:${BUCKET_COLOR.low}"></i>Low &lt;${LOW_MAX}%</span>` +
      `<span class="key"><i style="background:${BUCKET_COLOR.medium}"></i>Medium ${LOW_MAX}–${MED_MAX}%</span>` +
      `<span class="key"><i style="background:${BUCKET_COLOR.high}"></i>High &gt;${MED_MAX}%</span>` +
      `<span class="key"><i class="best"></i>Recommended</span>`;
  } else {
    const stops = [0, 15, 40, 70, 100].map((p) => `${rampColor(p)} ${p}%`).join(", ");
    el.innerHTML =
      `<span class="lg-title">% of ride in direct sun</span>` +
      `<span class="ramp"><i style="background:linear-gradient(90deg, ${stops})"></i><small>0%</small><small>100%</small></span>` +
      `<span class="key"><i class="best"></i>Recommended</span>`;
  }
}

function fmtYmd(ymd: string): string {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  return d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// ------------------------------------------------------------------ boot

async function boot(): Promise<void> {
  try {
    [index, calendar, stopIdx] = await Promise.all([
      getJson<IndexDoc>("data/index.json"),
      getJson<Calendar>("data/calendar.json"),
      getJson<StopIndex>("data/stops.json"),
    ]);
  } catch (e) {
    list.render(`Couldn't load the schedule: ${(e as Error).message}`, [], null, false);
    return;
  }
  allPlaces = stopIdx.places.map(([n]) => n);
  shortName = new Map(index.routes.map((r) => [r.route_id, r.short_name]));
  for (const [name, ids] of stopIdx.places) for (const id of ids) placeOf.set(id, name);
  $("foot").innerHTML = `
    <p><strong>Assumptions:</strong> direct buses only, open sky (no buildings or trees), clear weather, a generic
      40-ft Nova LFS layout with estimated window and seat positions, and scheduled (not live) times. Results are
      expected values for a bus that is the chosen % full; other passengers can shade you from low sun.</p>
    <p>Schedule: Grand River Transit GTFS, Region of Waterloo, under the Region of Waterloo Open Data Licence.
      Service ${fmtYmd(index.service_start)} – ${fmtYmd(index.service_end)} (feed fetched ${index.feed.downloaded_at.slice(0, 10)}).
      Sun positions from SunCalc.</p>`;
  await refresh();
}

void boot();
