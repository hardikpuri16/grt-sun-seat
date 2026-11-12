"""Turn GRT GTFS (data/raw/bus/) into compact JSON for the static site (web/public/data/).

Outputs
-------
index.json            feed metadata, service date range, route list with directions
calendar.json         {service_id: [YYYYMMDD, ...]}  (fully expanded active dates)
stops.json            {places: [[name, [stop_id, ...]], ...] (sorted by name),
                       stops: {stop_id: {lat, lon, routes: [route_id, ...], code?}}}
                      Only stops some trip serves. A "place" groups stops sharing a name (two sides of a
                      street, station platforms) for the stop search; code is given only when stop_code != stop_id.
routes/<route_id>.json
    shapes:   {shape_id: {lat[], lon[], cum[] (m from start), hdg[] (compass deg per segment)}}
    stops:    {stop_id: {name, lat, lon}}
    services: [service_id, ...]                 (trips reference these by index)
    patterns: [{id, direction_id, shape_id, headsigns[], stops[], dist[] (m along shape),
                proj_max_m, timings: [{a: [s], d?: [s]}], trips: [[trip_id, svc_idx, t0, timing_idx, hs_idx]]}]

Times are seconds after midnight of the *service day* and may exceed 86400 (GTFS 24:00:00+ rollover);
converting to wall-clock America/Toronto is the engine's job. A trip's absolute arrival at stop i is
t0 + a[i]; departure is t0 + d[i] (d omitted when identical to a).

Stops are positioned along the shape by projection (the GRT bus feed has no shape_dist_traveled),
using a monotonic best-fit so loop routes don't snap to the wrong pass.

Usage: python -m pipeline.build [--raw DIR] [--out DIR]
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw" / "bus"
OUT_DIR = ROOT / "web" / "public" / "data"

EARTH_R = 6_371_008.8  # mean Earth radius, m
DUP_POINT_M = 0.05  # consecutive shape points closer than this are merged
CAND_SLACK_M = 60.0  # projection candidates: segments within best + this
MAX_CANDIDATES = 12
PROJ_WARN_M = 60.0  # warn if a stop sits further than this from its shape
BACKTRACK_TOL_M = 1.0  # allowed tiny backwards step between consecutive stops (numerical noise)


# ---------------------------------------------------------------- geometry


def parse_gtfs_time(s: str) -> int:
    """'25:10:30' -> 90630. GTFS service-day times may exceed 24h."""
    h, m, sec = s.strip().split(":")
    return int(h) * 3600 + int(m) * 60 + int(sec)


def bearings(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Initial great-circle bearing of each segment, compass degrees in [0, 360)."""
    p1, p2 = np.radians(lat[:-1]), np.radians(lat[1:])
    dl = np.radians(lon[1:] - lon[:-1])
    x = np.sin(dl) * np.cos(p2)
    y = np.cos(p1) * np.sin(p2) - np.sin(p1) * np.cos(p2) * np.cos(dl)
    b = np.degrees(np.arctan2(x, y)) % 360.0
    return np.where(b >= 360.0, 0.0, b)  # guard the rare -0.0 % 360 -> 360.0 float edge


def haversine(lat1, lon1, lat2, lon2) -> np.ndarray:
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dp, dl = p2 - p1, np.radians(np.asarray(lon2) - np.asarray(lon1))
    a = np.sin(dp / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * EARTH_R * np.arcsin(np.sqrt(a))


def clean_shape(lat: np.ndarray, lon: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Drop consecutive near-duplicate points (they'd give undefined headings)."""
    keep = [0]
    for i in range(1, len(lat)):
        if haversine(lat[keep[-1]], lon[keep[-1]], lat[i], lon[i]) > DUP_POINT_M:
            keep.append(i)
    return lat[keep], lon[keep]


class Shape:
    def __init__(self, lat: np.ndarray, lon: np.ndarray):
        self.lat, self.lon = clean_shape(np.asarray(lat, float), np.asarray(lon, float))
        if len(self.lat) < 2:
            raise ValueError("shape has fewer than 2 distinct points")
        self.seglen = haversine(self.lat[:-1], self.lon[:-1], self.lat[1:], self.lon[1:])
        self.cum = np.concatenate([[0.0], np.cumsum(self.seglen)])
        self.hdg = bearings(self.lat, self.lon)
        # local equirectangular frame for projection (metres)
        self.lat0 = float(self.lat.mean())
        self.lon0 = float(self.lon.mean())
        self.x, self.y = self.to_xy(self.lat, self.lon)

    def to_xy(self, lat, lon):
        x = np.radians(np.asarray(lon) - self.lon0) * EARTH_R * np.cos(np.radians(self.lat0))
        y = np.radians(np.asarray(lat) - self.lat0) * EARTH_R
        return x, y

    def candidates(self, lat: float, lon: float) -> list[tuple[float, float]]:
        """(position along shape m, perpendicular distance m) for local-minimum segments near a point."""
        px, py = self.to_xy(lat, lon)
        ax, ay, bx, by = self.x[:-1], self.y[:-1], self.x[1:], self.y[1:]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = np.clip(((px - ax) * dx + (py - ay) * dy) / np.where(L2 > 0, L2, 1), 0, 1)
        d = np.hypot(ax + t * dx - px, ay + t * dy - py)
        n = len(d)
        best = d.min()
        prev = np.concatenate([[np.inf], d[:-1]])
        nxt = np.concatenate([d[1:], [np.inf]])
        idx = np.where((d <= prev) & (d <= nxt) & (d <= best + CAND_SLACK_M))[0]
        if len(idx) == 0:
            idx = np.array([int(d.argmin())])
        idx = idx[np.argsort(d[idx])][:MAX_CANDIDATES]
        # scale local-frame fraction onto the haversine segment length
        out = [(float(self.cum[i] + t[i] * self.seglen[i]), float(d[i])) for i in idx if i < n]
        return out

    def to_json(self) -> dict:
        return {
            "lat": [round(float(v), 6) for v in self.lat],
            "lon": [round(float(v), 6) for v in self.lon],
            "cum": [round(float(v), 1) for v in self.cum],
            "hdg": [round(float(v), 1) % 360.0 for v in self.hdg],
        }


def project_stops(shape: Shape, stop_latlon: list[tuple[float, float]]) -> tuple[list[float], list[float]]:
    """Monotonic best-fit positions of an ordered stop list along a shape.

    Each stop gets a few candidate positions (local minima of distance to the polyline); a small DP picks
    the non-decreasing sequence with the least total perpendicular distance. This keeps loops and
    out-and-back shapes from snapping a stop to the wrong pass.
    Returns (positions m, perpendicular distances m).
    """
    cands = [shape.candidates(la, lo) for la, lo in stop_latlon]
    cost = [np.array([c[1] for c in cs]) for cs in cands]
    pos = [np.array([c[0] for c in cs]) for cs in cands]
    back: list[np.ndarray] = []
    acc = cost[0].copy()
    for j in range(1, len(cands)):
        new = np.full(len(pos[j]), np.inf)
        bk = np.full(len(pos[j]), -1)
        for k, p in enumerate(pos[j]):
            ok = pos[j - 1] <= p + BACKTRACK_TOL_M
            if ok.any():
                choice = np.where(ok, acc, np.inf)
                b = int(choice.argmin())
                if np.isfinite(choice[b]):
                    new[k] = choice[b] + cost[j][k]
                    bk[k] = b
        if not np.isfinite(new).any():
            raise ValueError(f"no monotonic placement for stop #{j}")
        acc = new
        back.append(bk)
    k = int(acc.argmin())
    sel = [k]
    for bk in reversed(back):
        k = int(bk[k])
        sel.append(k)
    sel.reverse()
    positions = [float(pos[j][k]) for j, k in enumerate(sel)]
    dists = [float(cost[j][k]) for j, k in enumerate(sel)]
    # clamp tiny numerical backtracks so the output is strictly non-decreasing
    for j in range(1, len(positions)):
        positions[j] = max(positions[j], positions[j - 1])
    return positions, dists


# ---------------------------------------------------------------- calendar


def expand_calendar(raw: Path) -> dict[str, list[str]]:
    """{service_id: sorted active YYYYMMDD dates} from calendar.txt (+) calendar_dates.txt."""
    active: dict[str, set[str]] = defaultdict(set)
    cal = raw / "calendar.txt"
    if cal.exists():
        days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        for r in _read(cal).itertuples(index=False):
            d = dt.datetime.strptime(r.start_date, "%Y%m%d").date()
            end = dt.datetime.strptime(r.end_date, "%Y%m%d").date()
            while d <= end:
                if getattr(r, days[d.weekday()]) == "1":
                    active[r.service_id].add(d.strftime("%Y%m%d"))
                d += dt.timedelta(days=1)
    cd = raw / "calendar_dates.txt"
    if cd.exists():
        for r in _read(cd).itertuples(index=False):
            if r.exception_type == "1":
                active[r.service_id].add(r.date)
            elif r.exception_type == "2":
                active[r.service_id].discard(r.date)
    return {k: sorted(v) for k, v in sorted(active.items())}


# ---------------------------------------------------------------- build


def _read(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig")
    df.columns = [c.strip() for c in df.columns]
    return df.apply(lambda col: col.str.strip())


def build(raw: Path = RAW_DIR, out: Path = OUT_DIR, log=print) -> dict:
    routes = _read(raw / "routes.txt")
    trips = _read(raw / "trips.txt")
    stops = _read(raw / "stops.txt")
    st = _read(raw / "stop_times.txt")
    shp = _read(raw / "shapes.txt")

    calendar = expand_calendar(raw)

    # shapes
    shp["seq"] = shp.shape_pt_sequence.astype(int)
    shp = shp.sort_values(["shape_id", "seq"])
    shapes: dict[str, Shape] = {}
    for sid, g in shp.groupby("shape_id", sort=False):
        shapes[sid] = Shape(g.shape_pt_lat.astype(float).values, g.shape_pt_lon.astype(float).values)

    missing = sorted(set(trips.shape_id) - set(shapes))
    if missing:
        raise ValueError(f"trips reference missing shapes: {missing[:10]}")
    no_service = sorted(set(trips.service_id) - set(calendar))
    if no_service:
        log(f"warning: {len(no_service)} service_ids have no active dates (e.g. {no_service[:3]})")

    stop_info = {
        r.stop_id: {"name": r.stop_name, "lat": round(float(r.stop_lat), 6), "lon": round(float(r.stop_lon), 6)}
        for r in stops.itertuples(index=False)
    }
    stop_code = {}
    if "stop_code" in stops.columns:
        stop_code = {r.stop_id: r.stop_code for r in stops.itertuples(index=False) if r.stop_code and r.stop_code != r.stop_id}
    stop_routes: dict[str, set[str]] = defaultdict(set)

    # stop_times -> per-trip arrays
    st["seq"] = st.stop_sequence.astype(int)
    st["a"] = st.arrival_time.map(parse_gtfs_time)
    st["d"] = st.departure_time.map(parse_gtfs_time)
    st = st.sort_values(["trip_id", "seq"])
    per_trip = {
        tid: (tuple(g.stop_id), g.a.to_numpy(), g.d.to_numpy()) for tid, g in st.groupby("trip_id", sort=False)
    }

    out.mkdir(parents=True, exist_ok=True)
    (out / "routes").mkdir(exist_ok=True)
    for old in (out / "routes").glob("*.json"):
        old.unlink()

    route_index = []
    all_dates = sorted({d for ds in calendar.values() for d in ds})
    stats = {"routes": 0, "patterns": 0, "trips": 0, "proj_warnings": 0, "bytes": 0}

    for r in routes.sort_values("route_id", key=lambda s: s.map(_route_sort_key)).itertuples(index=False):
        rt = trips[trips.route_id == r.route_id]
        if rt.empty:
            continue
        services = sorted(set(rt.service_id))
        svc_idx = {s: i for i, s in enumerate(services)}

        groups: dict[tuple, list] = defaultdict(list)
        for t in rt.itertuples(index=False):
            if t.trip_id not in per_trip:
                raise ValueError(f"trip {t.trip_id} has no stop_times")
            seq, a, d = per_trip[t.trip_id]
            groups[(t.direction_id, t.shape_id, seq)].append((t, a, d))

        patterns = []
        used_shapes, used_stops = set(), set()
        for p_i, ((direction, shape_id, seq), members) in enumerate(
            sorted(groups.items(), key=lambda kv: (kv[0][0], -len(kv[1]), kv[0][1]))
        ):
            shape = shapes[shape_id]
            latlon = [(stop_info[s]["lat"], stop_info[s]["lon"]) for s in seq]
            dist, perp = project_stops(shape, latlon)
            proj_max = max(perp)
            if proj_max > PROJ_WARN_M:
                stats["proj_warnings"] += 1
                worst = seq[int(np.argmax(perp))]
                log(f"warning: route {r.route_id} pattern {p_i}: stop {worst} is {proj_max:.0f} m from shape {shape_id}")

            hs_counter = Counter(m[0].trip_headsign for m in members)
            headsigns = [h for h, _ in hs_counter.most_common()]
            hs_idx = {h: i for i, h in enumerate(headsigns)}

            timings: list[dict] = []
            timing_idx: dict[tuple, int] = {}
            trip_rows = []
            for t, a, d in members:
                t0 = int(a[0])
                ao, do = a - t0, d - t0
                if np.any(np.diff(ao) < 0) or np.any(do < ao) or np.any(ao[1:] < do[:-1]):
                    raise ValueError(f"trip {t.trip_id}: stop times not monotonic")
                key = (tuple(ao.tolist()), tuple(do.tolist()))
                if key not in timing_idx:
                    timing_idx[key] = len(timings)
                    entry = {"a": list(key[0])}
                    if key[1] != key[0]:
                        entry["d"] = list(key[1])
                    timings.append(entry)
                trip_rows.append([t.trip_id, svc_idx[t.service_id], t0, timing_idx[key], hs_idx[t.trip_headsign]])
            trip_rows.sort(key=lambda row: (row[2], row[0]))

            patterns.append(
                {
                    "id": p_i,
                    "direction_id": int(direction) if direction != "" else None,
                    "shape_id": shape_id,
                    "headsigns": headsigns,
                    "stops": list(seq),
                    "dist": [round(v, 1) for v in dist],
                    "proj_max_m": round(proj_max, 1),
                    "timings": timings,
                    "trips": trip_rows,
                }
            )
            used_shapes.add(shape_id)
            used_stops.update(seq)
            for sid in seq:
                stop_routes[sid].add(r.route_id)

        doc = {
            "route_id": r.route_id,
            "short_name": r.route_short_name,
            "long_name": r.route_long_name,
            "shapes": {s: shapes[s].to_json() for s in sorted(used_shapes)},
            "stops": {s: stop_info[s] for s in sorted(used_stops)},
            "services": services,
            "patterns": patterns,
        }
        path = out / "routes" / f"{_safe(r.route_id)}.json"
        text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False)
        path.write_text(text, encoding="utf-8")

        dirs = defaultdict(lambda: {"trips": 0, "headsigns": Counter()})
        for p in patterns:
            dd = dirs[p["direction_id"]]
            dd["trips"] += len(p["trips"])
            for row in p["trips"]:
                dd["headsigns"][p["headsigns"][row[4]]] += 1
        route_index.append(
            {
                "route_id": r.route_id,
                "short_name": r.route_short_name,
                "long_name": r.route_long_name,
                "route_type": int(r.route_type),
                "file": f"routes/{path.name}",
                "bytes": len(text.encode("utf-8")),
                "directions": [
                    {"direction_id": k, "trips": v["trips"], "headsigns": [h for h, _ in v["headsigns"].most_common(3)]}
                    for k, v in sorted(dirs.items(), key=lambda kv: (kv[0] is None, kv[0]))
                ],
            }
        )
        stats["routes"] += 1
        stats["patterns"] += len(patterns)
        stats["trips"] += len(rt)
        stats["bytes"] += len(text.encode("utf-8"))

    meta_path = raw / "feed_meta.json"
    feed_meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    index = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "feed": feed_meta,
        "service_start": all_dates[0] if all_dates else None,
        "service_end": all_dates[-1] if all_dates else None,
        "timezone": "America/Toronto",
        "routes": route_index,
    }
    (out / "index.json").write_text(json.dumps(index, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    (out / "calendar.json").write_text(json.dumps(calendar, separators=(",", ":")) + "\n", encoding="utf-8")

    places: dict[str, list[str]] = defaultdict(list)
    stop_doc = {}
    for sid in sorted(stop_routes, key=lambda x: (_route_sort_key(x), x)):
        info = stop_info[sid]
        places[info["name"]].append(sid)
        entry = {"lat": info["lat"], "lon": info["lon"], "routes": sorted(stop_routes[sid], key=_route_sort_key)}
        if sid in stop_code:
            entry["code"] = stop_code[sid]
        stop_doc[sid] = entry
    stops_json = {"places": sorted(places.items(), key=lambda kv: kv[0].casefold()), "stops": stop_doc}
    text = json.dumps(stops_json, separators=(",", ":"), ensure_ascii=False)
    (out / "stops.json").write_text(text + "\n", encoding="utf-8")
    stats["stops"] = len(stop_doc)
    stats["places"] = len(places)
    return stats


def _route_sort_key(route_id: str):
    return (0, int(route_id), "") if route_id.isdigit() else (1, 0, route_id)


def _safe(s: str) -> str:
    return "".join(c if c.isalnum() or c in "-_" else "_" for c in s)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build web JSON from GTFS")
    ap.add_argument("--raw", type=Path, default=RAW_DIR)
    ap.add_argument("--out", type=Path, default=OUT_DIR)
    args = ap.parse_args(argv)
    stats = build(args.raw, args.out)
    print(
        f"built {stats['routes']} routes, {stats['patterns']} patterns, {stats['trips']} trips, "
        f"{stats['bytes'] / 1e6:.2f} MB route JSON, {stats['proj_warnings']} projection warnings -> {args.out}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
