# NOTES

Decision log and open questions. Newest first within each section.

## Decisions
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
- Which GTFS feed date or service period to target first. Record it when Phase 1 downloads it.
- GTFS-RT CORS behaviour (Phase 6). The browser can't call the endpoints directly; a proxy is expected.
- Bus geometry numbers (Phase 3): all placeholders until sourced.
