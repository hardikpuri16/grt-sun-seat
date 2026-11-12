"""Pipeline tests: a tiny synthetic feed for exact checks, plus invariants on the real feed if present."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from pipeline.build import Shape, bearings, build, expand_calendar, parse_gtfs_time, project_stops

ROOT = Path(__file__).resolve().parents[2]
REAL_RAW = ROOT / "data" / "raw" / "bus"

LAT0, LON0 = 43.45, -80.50
D = 0.004  # ~445 m north-south, ~323 m east-west at this latitude


def _write(dirpath: Path, name: str, header: str, rows: list[str]) -> None:
    # CRLF on purpose: the real GRT feed uses it
    (dirpath / name).write_text("\r\n".join([header, *rows]) + "\r\n", encoding="utf-8")


@pytest.fixture
def loop_feed(tmp_path: Path) -> Path:
    """One loop route: N, E, S, W back to the start. First and last stop are the same place."""
    raw = tmp_path / "raw"
    raw.mkdir()
    corners = [(LAT0, LON0), (LAT0 + D, LON0), (LAT0 + D, LON0 + D), (LAT0, LON0 + D), (LAT0, LON0)]
    pts = []
    for (a1, o1), (a2, o2) in zip(corners, corners[1:]):
        for f in np.linspace(0, 1, 5, endpoint=False):
            pts.append((a1 + (a2 - a1) * f, o1 + (o2 - o1) * f))
    pts.append(corners[-1])
    pts.insert(3, pts[2])  # a duplicate point that must be dropped
    _write(raw, "shapes.txt", "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence",
           [f"L1,{la:.6f},{lo:.6f},{i + 1}" for i, (la, lo) in enumerate(pts)])
    _write(raw, "stops.txt", "stop_id,stop_name,stop_lat,stop_lon", [
        f"A,Start,{LAT0 + 0.00005:.6f},{LON0 - 0.00005:.6f}",
        f"B,North mid,{LAT0 + D / 2:.6f},{LON0 - 0.0001:.6f}",
        f"C,NE corner,{LAT0 + D:.6f},{LON0 + D:.6f}",
        f"E,South mid,{LAT0 - 0.0001:.6f},{LON0 + D / 2:.6f}",
    ])
    _write(raw, "routes.txt", "route_id,route_short_name,route_long_name,route_type", ["99,99,Test Loop,3"])
    _write(raw, "trips.txt", "route_id,service_id,trip_id,trip_headsign,direction_id,shape_id", [
        "99,WK,t1,Loop,0,L1",
        "99,WK,t2,Loop,0,L1",
        "99,SA,t3,Loop via dwell,0,L1",
    ])
    st = []
    seq = ["A", "B", "C", "E", "A"]
    for trip, start, dwell in [("t1", "23:58", 0), ("t2", "08:00", 0), ("t3", "09:00", 1)]:
        h, m = map(int, start.split(":"))
        for i, s in enumerate(seq):
            tm = h * 60 + m + 3 * i
            arr = f"{tm // 60:02d}:{tm % 60:02d}:00"
            dep_m = tm + (dwell if i == 2 else 0)
            dep = f"{dep_m // 60:02d}:{dep_m % 60:02d}:00"
            st.append(f"{trip},{arr},{dep},{s},{i + 1}")
    _write(raw, "stop_times.txt", "trip_id,arrival_time,departure_time,stop_id,stop_sequence", st)
    _write(raw, "calendar_dates.txt", "service_id,date,exception_type",
           ["WK,20261110,1", "WK,20261111,1", "SA,20261114,1"])
    return raw


# ------------------------------------------------------------ unit tests


def test_parse_gtfs_time_handles_rollover():
    assert parse_gtfs_time("00:00:00") == 0
    assert parse_gtfs_time("23:59:59") == 86399
    assert parse_gtfs_time("25:10:30") == 25 * 3600 + 630
    assert parse_gtfs_time(" 7:05:00") == 7 * 3600 + 300


def test_bearings_compass_convention():
    lat = np.array([LAT0, LAT0 + 0.01, LAT0 + 0.01, LAT0 + 0.01, LAT0])
    lon = np.array([LON0, LON0, LON0 + 0.01, LON0, LON0])
    b = bearings(lat, lon)
    assert b[0] == pytest.approx(0.0, abs=0.01)  # north
    assert b[1] == pytest.approx(90.0, abs=0.01)  # east
    assert b[2] == pytest.approx(270.0, abs=0.01)  # west
    assert b[3] == pytest.approx(180.0, abs=0.01)  # south
    assert np.all((b >= 0) & (b < 360))


def test_shape_drops_duplicates_and_lengths_add_up():
    s = Shape(np.array([LAT0, LAT0, LAT0 + 0.001]), np.array([LON0, LON0, LON0]))
    assert len(s.lat) == 2
    assert s.cum[-1] == pytest.approx(111.2, abs=0.5)  # 0.001 deg latitude


def test_projection_on_loop_is_monotonic_and_ends_at_end():
    corners = [(LAT0, LON0), (LAT0 + D, LON0), (LAT0 + D, LON0 + D), (LAT0, LON0 + D), (LAT0, LON0)]
    shape = Shape(np.array([c[0] for c in corners]), np.array([c[1] for c in corners]))
    pos, perp = project_stops(shape, [corners[0], (LAT0 + D / 2, LON0), corners[0]])
    assert pos[0] == pytest.approx(0, abs=1)
    assert pos[1] == pytest.approx(shape.cum[1] / 2, abs=1)
    assert pos[2] == pytest.approx(shape.cum[-1], abs=1)  # not snapped back to 0
    assert max(perp) < 1


def test_expand_calendar_weekly_and_exceptions(tmp_path: Path):
    _write(tmp_path, "calendar.txt",
           "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
           ["WK,1,1,1,1,1,0,0,20261109,20261115"])
    _write(tmp_path, "calendar_dates.txt", "service_id,date,exception_type",
           ["WK,20261111,2", "WK,20261114,1"])
    cal = expand_calendar(tmp_path)
    assert cal["WK"] == ["20261109", "20261110", "20261112", "20261113", "20261114"]


# ------------------------------------------------------------ build on synthetic feed


def test_build_loop_feed(loop_feed: Path, tmp_path: Path):
    out = tmp_path / "out"
    stats = build(loop_feed, out, log=lambda *_: None)
    assert stats["routes"] == 1 and stats["trips"] == 3 and stats["proj_warnings"] == 0

    index = json.loads((out / "index.json").read_text())
    assert index["service_start"] == "20261110" and index["service_end"] == "20261114"
    assert index["routes"][0]["file"] == "routes/99.json"

    doc = json.loads((out / "routes" / "99.json").read_text())
    shape = doc["shapes"]["L1"]
    assert len(shape["hdg"]) == len(shape["lat"]) - 1
    assert all(0 <= h < 360 for h in shape["hdg"])
    assert shape["hdg"][0] == pytest.approx(0, abs=0.1)

    (p,) = doc["patterns"]
    assert p["stops"] == ["A", "B", "C", "E", "A"]
    assert p["dist"] == sorted(p["dist"])
    assert p["dist"][0] == pytest.approx(0, abs=10)
    assert p["dist"][-1] == pytest.approx(shape["cum"][-1], abs=10)
    assert p["proj_max_m"] < 20

    # t1 and t2 share a timing; t3 has a dwell so gets its own with a "d" array
    assert len(p["timings"]) == 2
    rows = {r[0]: r for r in p["trips"]}
    t1 = rows["t1"]
    assert t1[2] == parse_gtfs_time("23:58:00")
    timing = p["timings"][t1[3]]
    assert timing["a"][0] == 0 and "d" not in timing
    assert t1[2] + timing["a"][-1] == parse_gtfs_time("24:10:00")  # crosses midnight, stays monotonic
    t3 = p["timings"][rows["t3"][3]]
    assert t3["d"][2] - t3["a"][2] == 60
    assert doc["services"][rows["t3"][1]] == "SA"
    assert p["headsigns"][rows["t3"][4]] == "Loop via dwell"


def test_build_writes_stop_index(loop_feed: Path, tmp_path: Path):
    out = tmp_path / "out"
    build(loop_feed, out, log=lambda *_: None)
    idx = json.loads((out / "stops.json").read_text())
    served = {sid for _, ids in idx["places"] for sid in ids}
    assert served == set(idx["stops"]) == {"A", "B", "C", "E"}
    assert all(e["routes"] == ["99"] for e in idx["stops"].values())
    names = [n for n, _ in idx["places"]]
    assert names == sorted(names, key=str.casefold)


def test_build_rejects_missing_shape(loop_feed: Path, tmp_path: Path):
    trips = (loop_feed / "trips.txt").read_text().replace("t3,Loop via dwell,0,L1", "t3,Loop via dwell,0,NOPE")
    (loop_feed / "trips.txt").write_text(trips)
    with pytest.raises(ValueError, match="missing shapes"):
        build(loop_feed, tmp_path / "out", log=lambda *_: None)


# ------------------------------------------------------------ invariants on the real feed


@pytest.fixture(scope="module")
def real_build(tmp_path_factory):
    if not (REAL_RAW / "shapes.txt").exists():
        pytest.skip("real GTFS not downloaded (run python -m pipeline.download)")
    out = tmp_path_factory.mktemp("real")
    warnings: list[str] = []
    build(REAL_RAW, out, log=warnings.append)
    return out, warnings


def test_real_every_trip_present_with_existing_shape(real_build):
    out, _ = real_build
    trips = pd.read_csv(REAL_RAW / "trips.txt", dtype=str)
    seen = {}
    for f in (out / "routes").glob("*.json"):
        doc = json.loads(f.read_text())
        for p in doc["patterns"]:
            assert p["shape_id"] in doc["shapes"]
            for row in p["trips"]:
                seen[row[0]] = doc["route_id"]
    assert set(seen) == set(trips.trip_id)


def test_real_headings_and_distances(real_build):
    out, _ = real_build
    for f in (out / "routes").glob("*.json"):
        doc = json.loads(f.read_text())
        for s in doc["shapes"].values():
            assert all(0 <= h < 360 for h in s["hdg"]), f.name
            assert s["cum"] == sorted(s["cum"]), f.name
        for p in doc["patterns"]:
            assert p["dist"] == sorted(p["dist"]), (f.name, p["id"])
            assert p["dist"][-1] <= doc["shapes"][p["shape_id"]]["cum"][-1] + 1
            for t in p["timings"]:
                assert t["a"][0] == 0 and t["a"] == sorted(t["a"])


def test_real_times_match_stop_times(real_build):
    out, _ = real_build
    st = pd.read_csv(REAL_RAW / "stop_times.txt", dtype=str).sort_values(["trip_id", "stop_sequence"],
                                                                        key=lambda c: c.astype(int) if c.name == "stop_sequence" else c)
    first = st.groupby("trip_id").first()
    last = st.groupby("trip_id").last()
    checked = 0
    for f in sorted((out / "routes").glob("*.json"))[:10]:
        doc = json.loads(f.read_text())
        for p in doc["patterns"]:
            for tid, _, t0, ti, _ in p["trips"][:5]:
                a = p["timings"][ti]["a"]
                assert t0 == parse_gtfs_time(first.loc[tid, "arrival_time"])
                assert t0 + a[-1] == parse_gtfs_time(last.loc[tid, "arrival_time"])
                checked += 1
    assert checked > 0


def test_real_stop_index(real_build):
    out, _ = real_build
    idx = json.loads((out / "stops.json").read_text())
    index = json.loads((out / "index.json").read_text())
    route_ids = {r["route_id"] for r in index["routes"]}
    assert len(idx["stops"]) > 2000
    for sid, e in idx["stops"].items():
        assert e["routes"] and set(e["routes"]) <= route_ids
        assert 43 < e["lat"] < 44 and -81 < e["lon"] < -80
    # each stop belongs to exactly one place
    ids = [sid for _, group in idx["places"] for sid in group]
    assert len(ids) == len(set(ids)) == len(idx["stops"])


def test_real_projection_quality(real_build):
    out, warnings = real_build
    worst = 0.0
    for f in (out / "routes").glob("*.json"):
        for p in json.loads(f.read_text())["patterns"]:
            worst = max(worst, p["proj_max_m"])
    # Bus stops sit beside the road centreline; anything far off means a bad snap or bad data.
    assert worst < 150, f"worst stop-to-shape distance {worst:.0f} m; warnings: {warnings[:5]}"
