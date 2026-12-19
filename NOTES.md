# NOTES

Decision log and open questions. Newest first within each section.

## Decisions
- **2026-12-19 · Phase 5 validation + paper (`paper/paper.pdf`).** User chose "paper with Phase 5".
  - **Batch:** `web/scripts/phase5.ts` (run with `node --import ./scripts/ts-resolve.mjs`, plain Node 26, no new
    dependency) scores every weekday trip end to end, with 4,155 trips on 51 routes. **Assumptions that change results:**
    the 2026-11-18 timetable is replayed on 2026-12-21, 2027-03-20 and 2027-06-21 (the feed only covers Nov–Dec);
    whole trips, not stop pairs; occupancy 0 and 0.5. About 2.5 min.
  - **Analysis:** `analysis/analyze.py` writes `paper/figures`, `paper/tables` and `paper/numbers.tex` (every
    number in the text is a macro). Sensitivity: `analysis/make_variants.py` (window tops ±0.15 m, h_p ±0.10 m).
  - **Findings:** the sunny vs shady side medians are 48/27% (Dec), 33/11% (Mar) and 24/6% (Jun); recommended seats 9.8/0.8/0.1%.
    The naive "opposite the sun" rule agrees on side 97%. Aisle is best in Mar/Jun (77–82%), window in Dec (57%).
    The side flips between Dec and Jun for the same trip in 21% of cases. Side call is stable to occupancy (99.9%)
    and geometry (99.2–99.6%); window/aisle is less stable (89–90%).
  - Paper builds with core LaTeX packages only: the local TinyTeX is 2025 and `tlmgr` won't install from the
    2026 repository without a self-update.
  - The `.venv` had lost its Python symlink and was recreated; `matplotlib` and `pymupdf` were added for the
    analysis (not in `pipeline/requirements.txt`).
- **2026-11-12 · Phase 4 UI, stop-first (replaces the route-first pickers built earlier the same day).**
  User feedback: people think "from here to there", not "route, then direction"; the boarding stop already is
  the departure point and the direction follows from the two stops. Plain TypeScript, no framework:
  `web/src/main.ts`, `ui/TripForm.ts` (form), `ui/BusList.ts` (bus cards), `ui/HeatMap.ts`, `ui/TimeStrip.ts`,
  pure helpers in `ui/find.ts` and `ui/model.ts` (tested). Run with `npm --prefix web run dev`.
  - **Flow:** From (stop name from a `<datalist>` of 1,479 names, or the stop number on the sign) → optional To
    (only places one bus reaches) → When (Leave now / Pick a time) → route chips (all routes at the stop, on by
    default, so the route number stays visible and filterable) → bus cards for the next departures (6 per page,
    6 h look-ahead), each with its own seat tip → tap a card for the headline, heat map and time strip.
  - **Places:** stops sharing a name (both sides of a street, station platforms) are one "place". Choosing From
    and To picks patterns that visit a From stop before a To stop, which fixes the direction. A trip passing the
    origin twice keeps the boarding with the shortest ride; without To, its first boarding.
  - **Direct buses only** (user OK'd). No transfers; "No direct bus from X to Y" is shown instead.
  - **No To:** the ride is scored for the first 30 min (`DEFAULT_MAX_MINUTES`). Tapping a stop tick on the time
    strip sets To to that stop's place.
  - **Pipeline:** new `web/public/data/stops.json` (places + per-stop lat/lon/routes, 189 KB, 43 KB gzipped) so
    the browser can search stops without loading all 52 route files; it then loads only routes at the From stop.
  - **Heat map:** front at the top (bus left = screen left). Seats coloured by % of ride in direct sun (expected,
    occupancy-weighted). Buckets low < 15%, medium 15–40%, high > 40% (`LOW_MAX`, `MED_MAX`, provisional for
    Phase 5); optional continuous ramp. Recommended seats outlined; the weighted score only ranks.
  - **Time strip:** boarding → end of line, part after your stop dimmed; lanes show the share of each side's seats
    lit. Stop-tick tap areas run halfway to the neighbouring ticks (max 24 px) so they never overlap.
  - **Design rules followed (modern-web-guidance):** form inside `<search>`; datalist for the large stop list;
    radios for the 2-way When choice; bus cards are `<label>` + radio choice cards styled with `:has(:checked)`;
    route chips are checkboxes; `color-scheme: light dark` + `light-dark()` tokens + `<meta name=color-scheme>`
    so native pickers theme too; tap targets ≥ 36 px (44 px on coarse pointers). Results update live as the
    form changes (no submit button): nothing navigates, and the bus list has a `role=status` line.
  - **URL hash** holds from, to, at, routes, bus, occupancy, colour scale.
- **2026-11-12 · Stop search box + cobalt theme.**
  - The native `<datalist>` popup opened offset to the left (its position is up to the browser and can't be
    styled), so From/To use a small ARIA 1.2 combobox (`ui/Combobox.ts`): a listbox inside a
    `position: relative` wrapper, always directly under its input. Arrow keys / Enter / Escape, pointer
    selection, matched words highlighted, each option shows its routes. Typing a stop number offers that stop.
  - Ranking (`searchPlaces`): all typed words must appear; names starting with the text first, then
    word-start matches, then substrings; within a tier, places with more routes first (so "fairway" lists
    Fairway Station first), then alphabetical. Max 8.
  - Suggestions re-check when data finishes loading (To depends on the routes at From), without resetting a
    highlighted option.
  - Look: ui-ux-pro-max "Public Transit Guide" palette (cobalt #2563EB, cyan #0891B2, sun orange #EA580C, slate
    neutrals), flat style (borders, no shadows/gradients). The skill has no pack literally named "cobalt";
    this is its cobalt-blue transit palette. Cobalt header band with the form and detail cards overlapping it.
    Heat colours re-tuned to match: low #dbe6fb (cool cobalt tint), medium #fbbf24, high #ea580c.
  - **Superseded the same day by a true cobalt theme (user asked for the ui-styling skill + cobalt):** the
    ui-styling skill's theming is the shadcn/ui CSS-variable system (background/foreground, card, popover,
    primary, secondary, muted, accent, destructive, border, input, ring, radius) with the "New York" look
    (hairline borders, small shadows, 3px focus rings). Applied in plain CSS: shadcn components need React +
    Tailwind and this site is deliberately framework-free. Neither skill has a preset named "cobalt", so the
    primary is true cobalt **#0047AB** (dark mode fill #1A56C4, text #8DB4FF) on Slate neutrals; header band
    cobalt. Every text/background pair checked ≥ 4.5:1 (white on #0047AB is 8.4:1). Low-sun seat colour #d9e5f7.
  - Fonts: Lexend (headings) + Public Sans (body), self-hosted via `@fontsource-variable/*` 5.3.0 (pinned)
    rather than Google Fonts. The skill suggested Lexend Mega for headings; it's a very wide display face, so
    regular Lexend is used instead.
- **2026-11-11 · Phase 3 geometry: `generic40` = Nova Bus LFS 40 ft, 2 doors.** The LFS is the GRT majority:
  a roster snapshot lists 148 LFS + 12 LFS HEV + 62 New Flyer XD40 + older types, and 30 LFS HEVs
  (22312–22341) were delivered in 2024. The XD40 is the Phase 7 "vehicle selection" candidate.
  **Sourced:** length 12.19 m, width 2.59 m, wheelbase 6.20 m (244 in), interior height 2.36 m (93 in) and 1.88 m
  (74 in) over the rear axle, door options 35/47 in, seating up to 41.
  **Estimated (pending user measurements):** side window sill 0.85 m and top 1.90 m above the main floor,
  ~1.35 m panes with 0.10 m pillars, door glass 0.25–1.95 m, windshield 0.60–2.25 m, rear window 1.30–1.90 m
  (may be absent on newer units: rear-window-delete option), raised rear floor +0.48 m (93 − 74 in),
  door positions, and the 41-seat layout. Each value is tagged in `generic40.json → provenance`.
  - Sources: https://en.wikipedia.org/wiki/Nova_Bus_LFS ; Nova LFS Diesel/CNG brochures
    (https://novabus.com/?p=18, https://us.novabus.com/?p=22, read via search snippets because the site returns 403);
    https://www.cptdb.ca/wiki/index.php/Grand_River_Transit_22312-22341 ; roster mirror of the Wikipedia
    "Grand River Transit bus fleet" article. cptdb.ca pages return 403 to automated fetches.
  - Layout: inward seat over each front wheel well (row 1, the windshield-lit row); rows 2–5 forward doubles
    on both sides; row 6 left double only (standing area ahead of the rear door); rows 7–10 on the raised
    section; row 11 a 5-seat rear bench (the rear-window-lit row). Seat ids: L/R + row + w/a, bench B1–B5.
  - `web/src/bus/validate.ts` checks bounds, glazing order and overlap, seat overlap, no window seat in front of
    a door, d ≤ width/2, and that the lit rows exist.
- **2026-11-11 · Occupancy occlusion (user chose option B).** Each other seat holds a seated-passenger box
  (0.40 × 0.30 m, top 1.30 m above its floor). Every box a sun ray crosses before reaching the glass multiplies
  that seat's exposure by (1 − occupancy), giving expected exposure. Default occupancy is 50%, adjustable;
  0% is the empty bus. High sun clears heads. At 10° a cross-aisle ray already rises above 1.3 m by the far
  side, so only the neighbouring passenger blocks it; at about 5° all of them do. litSeconds, pctLit, score and
  the timeline litFrac are expected values.
  - Route 7 to Conestoga, 2026-11-18, 3:30 pm (sun left 48 of 50 min): empty bus, left/right mean lit
    85% / 65%; 50% occupancy, 66% / 37% → "Best: right side, window, rows 7–10". The earlier
    "either side" came from the synthetic test bus (2.4 m ceiling, 2.0 m window tops, no raised section),
    not the real layout.
  - Cost: up to about 36 ms per 50-min ride with occupancy on (about 5 ms without). Fine for v1.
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
- **2026-11-11 · Web toolchain.** Vite 8.3.8, TypeScript 7.0.2, Vitest 5.1.0, suncalc 2.1.4 (@types/suncalc later removed).
  Exact versions are enforced by `web/.npmrc` (`save-exact=true`). Node 26.12.1 locally.
  The `fsevents` install script is left blocked; it's optional (faster file watching only).
- **2026-11-11 · Conventions (from CLAUDE.md, recorded here so changes are visible):**
  - Degrees internally. Azimuth is a compass bearing, 0° = N, clockwise. SunCalc v2 already returns this
    (see the SunCalc v2 entry; CLAUDE.md corrected 2026-11-12).
  - `rel = normalize(sunAz - heading)` into (-180, 180]; rel > 0 → right side, rel < 0 → left side.
  - Bus frame: x along the bus from the front (m); y inward from the relevant side wall; z above the floor.
  - Time zone America/Toronto. GTFS times may exceed 24:00:00.
- **2026-11-11 · Generated data is committed.** `web/public/data/*.json` is committed (the static site needs it).
  The raw GTFS zip in `data/raw/` is not.

- **2026-11-12 · Hosting.** GitHub Pages at `hardikpuri16.github.io/grt-sun-seat/`, deployed by
  `.github/workflows/deploy.yml` (push to main, Mondays 09:17 UTC, manual). Each run downloads the latest GTFS
  and rebuilds `web/public/data` before testing and building; if the download fails it deploys the committed
  data with a warning. The committed data is therefore only the local-dev/fallback copy. Built with
  `--base=/<repo name>/`. Caveat: GitHub pauses scheduled workflows after 60 days without repo activity.

## Open questions
- ~~**Low sun + empty-bus model gives "either side" too often.**~~ Addressed by occupancy occlusion (see Decisions).
  Original note: Smoke test, route 7 to Conestoga on
  2026-11-18 (synthetic bus): 3:30 pm departure has the sun on the left for 48 of 50 min, but at about 15°
  elevation it crosses the aisle and lights right-side seats almost as much, so the headline says
  "either side". In reality passengers on the sunny side would shade the far side. Options for Phase 3/5:
  discount cross-aisle light, add a seated-passenger occlusion option, or base the side call on direct
  (same-side) light. Revisit with real geometry.
- ~~CLAUDE.md's Conventions section still shows the SunCalc v1 conversion.~~ Corrected 2026-11-12.
- ~~Feed expires 2026-12-20: scheduled refresh?~~ Resolved 2026-11-12: the Pages workflow re-downloads the feed on every deploy and weekly.
- Distance along the shape uses haversine segment lengths, but the projection fraction comes from a local
  flat frame. The mismatch is far below stop-placement error; revisit only if a test needs sub-metre accuracy.
- GTFS-RT CORS behaviour (Phase 6). The browser can't call the endpoints directly; a proxy is expected.
- **User measurements wanted** on a GRT LFS (note the fleet number): window sill and top height above the
  floor, seat cushion height, raised-section step height, pillar spacing, and whether a rear window exists.
  These replace the `est` values in `generic40.json`.
