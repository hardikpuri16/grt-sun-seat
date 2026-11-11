# NOTES

Decision log and open questions. Newest first within each section.

## Decisions
- **2026-11-11 · SunCalc v2 conventions (overrides CLAUDE.md).** suncalc 2.1.4 returns **degrees**, azimuth
  already **compass (0 = N, clockwise)**, and **apparent (refraction-corrected)** altitude. CLAUDE.md's
  `(deg(az) + 180) mod 360` is for v1 and would flip N/S; `sun.ts` uses v2 values as-is. Verified against
  pvlib SPA `apparent_elevation` at 29 Waterloo timestamps across seasons: max error 0.013° azimuth,
  0.012° elevation (fixture: `pipeline/tools/sun_fixture.py`). `@types/suncalc` (v1 types) removed.
- **2026-11-11 · Refraction:** not modelled separately (user: ignore). It comes built into SunCalc v2's altitude,
  so the `e <= 0` cutoff is on apparent elevation.
- **2026-11-11 · Exposure model = one ray per seat through an interior box** (L x W x H). The face the
  ray toward the sun leaves through decides the glass: side segments, windshield, rear window, or opaque
  roof. Depth is effectively from the sunny wall, so **low sun crosses the aisle** to the shady side.
  - **Front/rear rule (user):** windshield light reaches only `front_lit_rows`, rear window only
    `rear_lit_rows` (configured per bus; stands in for driver/partition/farebox blocking).
  - **No interior obstruction otherwise:** passengers, seat backs, partitions ignored ("empty bus").
  - One target point per seat at `h_p`; facing doesn't affect the lit test in v1.
  - Weight = cos of incidence on the glazing face hit (side: cos e·|sin rel|; front: cos e·cos rel;
    rear: cos e·|cos rel|). User-facing metric is % of total ride time lit (night counts as unlit time).
- **2026-11-11 · Ride timing.** GTFS times are relative to **local noon − 12 h** on the service date
  (correct on DST days). Departure lists for a calendar date include the previous service day's trips past
  24:00. A ride runs from departure at the boarding stop to arrival at the alighting stop; intermediate
  dwell counts (stationary samples). No alighting stop: end of line by default, or `minutes` mode
  (default 30).
- **2026-11-11 · Sampling.** Steps of at most **10 s and 10 m** (`STEP_S`, `STEP_M` in `trip.ts`), each
  weighted by its duration, so accumulation is per unit time, not per metre. Heading = bearing of the chord
  from s − 10 m to s + 10 m (`HEADING_HALF_WINDOW_M`), which smooths the sub-metre shape segments. A 45-min
  route 7 ride is about 1,300 samples and takes 4–11 ms with 40 seats.
- **2026-11-11 · Headline rules (provisional, `recommend.ts`).** No seat ≥ 5% lit → "sit anywhere". Side mean
  scores within 10% → "either side". Otherwise the shadier side, then window or aisle by mean score, then the
  longest run of adjacent rows within 10% of the score range from the best seat.
- **2026-11-11 · Phase 1 feed.** GRT bus GTFS, sha256 `434ebc4a25c6…`, service **2026-11-09 → 2026-12-20**
  (only six weeks, so regenerate before it ends). Source: Mobility Database mirror `mdb-3150`
  (https://files.mobilitydatabase.org/mdb-3150/latest.zip), which re-publishes the Region's official
  `https://webapps.regionofwaterloo.ca/api/grt-routes/api/staticfeeds/1`. The Region host times out from this
  machine (TCP connect), so `download.py` tries it first and falls back to the mirror, recording which one in
  `data/raw/bus/feed_meta.json`. grt.ca no longer links a direct `GRT_GTFS.zip`.
- **2026-11-11 · Buses only in v1.** ION LRT (route 301) is a separate feed (`staticfeeds/2`, `mdb-3151`) with
  different vehicle geometry; excluded. Route 302 "ION bus" is a regular bus and is included.
- **2026-11-11 · Feed quirks found.**
  - No `shape_dist_traveled` anywhere in the bus feed, so stops are **projected** onto shapes with a
    monotonic best-fit (a DP over local-minimum candidates), which keeps loops (e.g. 26, 55, 91) from snapping
    the last stop back to the start. Result: median 15.7 m stop-to-shape, worst 45.5 m (route 34). Build warns
    above 60 m; a test fails above 150 m.
  - No `calendar.txt` or `feed_info.txt`; every service is a list of added dates in `calendar_dates.txt`. The
    builder still handles `calendar.txt` + removals for future feeds.
  - All scheduled times are on whole minutes, so interpolated positions carry up to ±1 min of schedule
    uncertainty. Times go up to 26:xx; stored as service-day seconds (> 86400 allowed).
  - Arrival ≠ departure on 2,194 rows (dwell); both kept.
  - CRLF line endings; files read with `utf-8-sig` and whitespace stripped.
- **2026-11-11 · Shape headings.** Great-circle initial bearing per segment, compass degrees. Shapes are **not
  simplified**: all 52 routes total 2.1 MB raw (largest route 51: 152 KB raw / 33 KB gzipped), so no need.
  70 of 39,518 segments are under 1 m long; their headings are noisy. **Engine should look up heading by
  distance along the shape and ignore or smooth sub-metre segments** (Phase 2 decision).
- **2026-11-11 · Output format** (see `pipeline/build.py` docstring). Trips are grouped into patterns
  (direction + shape + stop sequence). Each trip stores `[trip_id, service_idx, t0, timing_idx, headsign_idx]`;
  identical relative timings are shared.
- **2026-11-11 · Python toolchain.** Python 3.13 via a uv-managed interpreter (`.venv`). The Homebrew
  python@3.13 build on this machine is broken (its `pyexpat` links an old system libexpat, which breaks pip),
  and the system Python 3.9 is too old for pandas 3.x. Pins: `pipeline/requirements.txt`.
- **2026-11-11 · Web toolchain.** Vite 8.3.8, TypeScript 7.0.2, Vitest 5.1.0, suncalc 2.1.4 (+ @types/suncalc 1.9.2).
  Exact versions are enforced by `web/.npmrc` (`save-exact=true`). Node 26.12.1 locally.
  The `fsevents` install script is left blocked; it's optional (faster file watching only).
- **2026-11-11 · Conventions (from CLAUDE.md, recorded here so changes are visible):**
  - Degrees internally. Azimuth is a compass bearing, 0° = N, clockwise. SunCalc → compass:
    `(deg(az) + 180) mod 360`.
  - `rel = normalize(sunAz - heading)` into (-180, 180]; rel > 0 → right side, rel < 0 → left side.
  - Bus frame: x along the bus from the front (m); y inward from the relevant side wall; z above the floor.
  - Time zone America/Toronto. GTFS times may exceed 24:00:00.
- **2026-11-11 · Generated data is committed.** `web/public/data/*.json` is committed (the static site needs it).
  The raw GTFS zip in `data/raw/` is not.

## Open questions
- **Low sun + empty-bus model gives "either side" too often.** Smoke test, route 7 to Conestoga on
  2026-11-18 (synthetic bus): 3:30 pm departure has the sun on the left for 48 of 50 min, but at about 15°
  elevation it crosses the aisle and lights right-side seats almost as much, so the headline says
  "either side". In reality passengers on the sunny side would shade the far side. Options for Phase 3/5:
  discount cross-aisle light, add a seated-passenger occlusion option, or base the side call on direct
  (same-side) light. Revisit with real geometry.
- CLAUDE.md's Conventions section still shows the SunCalc v1 conversion; update it?
- Feed expires 2026-12-20: do we want a scheduled refresh (e.g. weekly GitHub Action) before deploying?
- Distance along the shape uses haversine segment lengths, but the projection fraction comes from a local
  flat frame. The mismatch is far below stop-placement error; revisit only if a test needs sub-metre accuracy.
- GTFS-RT CORS behaviour (Phase 6). The browser can't call the endpoints directly; a proxy is expected.
- Bus geometry numbers (Phase 3): all placeholders until sourced.
