"""Write pvlib reference sun positions for Waterloo to web/src/engine/__fixtures__/sun_pvlib.json.

Vitest compares SunCalc against these. SunCalc v2 returns *apparent* (refraction-corrected) altitude,
so the reference is pvlib's apparent_elevation (NREL SPA, standard pressure/temperature).

Usage: python -m pipeline.tools.sun_fixture
"""

import json
from pathlib import Path

import pandas as pd
import pvlib

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "web" / "src" / "engine" / "__fixtures__" / "sun_pvlib.json"
LAT, LON, ALT_M = 43.4643, -80.5204, 330  # Waterloo (uptown)
DATES = ["2026-03-20", "2026-06-21", "2026-09-22", "2026-11-11", "2026-12-21"]
HOURS = [7, 8, 10, 12, 14, 16, 18, 20]
MIN_ELEVATION = 3.0  # refraction models diverge near the horizon; keep the comparison meaningful


def main() -> None:
    local = pd.DatetimeIndex(
        [pd.Timestamp(f"{d} {h:02d}:00", tz="America/Toronto") for d in DATES for h in HOURS]
    )
    sp = pvlib.solarposition.get_solarposition(local, LAT, LON, altitude=ALT_M)
    rows = []
    for ts, r in sp.iterrows():
        if r.apparent_elevation < MIN_ELEVATION:
            continue
        rows.append(
            {
                "utc": ts.tz_convert("UTC").isoformat().replace("+00:00", "Z"),
                "local": ts.isoformat(),
                "azimuth": round(float(r.azimuth), 4),
                "apparent_elevation": round(float(r.apparent_elevation), 4),
            }
        )
    doc = {"lat": LAT, "lon": LON, "pvlib": pvlib.__version__, "method": "nrel_numpy", "points": rows}
    OUT.write_text(json.dumps(doc, indent=1) + "\n")
    print(f"wrote {len(rows)} points -> {OUT}")


if __name__ == "__main__":
    main()
