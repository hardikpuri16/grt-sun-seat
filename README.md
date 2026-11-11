# GRT Sun Seat

Tells a Grand River Transit (Waterloo Region) rider which seat gets the **least direct sunlight** on a
given ride, shown as a top-down seat heat map with a one-line recommendation.

v1 assumes open, clear sky (no buildings, trees or clouds), one generic 40-ft low-floor bus, and
scheduled (not realtime) times.

## Layout
- `pipeline/` (Python): downloads GTFS and builds compact JSON into `web/public/data/`.
- `web/` (TypeScript + Vite): static site and exposure engine (SunCalc).
- `NOTES.md`: decision log and open questions. `CLAUDE.md`: full spec.

## Setup
Python (3.13, via [uv](https://docs.astral.sh/uv/)):
```bash
uv venv --python 3.13 --managed-python .venv
VIRTUAL_ENV=.venv uv pip install -r pipeline/requirements.txt
.venv/bin/pytest pipeline
```

Web:
```bash
cd web
npm ci
npm test
npm run dev
```

## Rebuilding the data
```bash
.venv/bin/python -m pipeline.download   # or: --zip path/to/GTFS.zip
.venv/bin/python -m pipeline.build      # writes web/public/data/
.venv/bin/pytest
```
The current GRT bus feed only covers about six weeks, so rebuild when it rolls over (see `index.json` → `service_end`).

## Data & licence
Transit data: Grand River Transit GTFS from the Region of Waterloo Open Data portal
(https://grt.ca/about-grt/open-data/), via the [Mobility Database](https://mobilitydatabase.org) mirror when the Region's server is unreachable, used under the **Region of Waterloo Open Data Licence**.
Sun positions are computed with [SunCalc](https://github.com/mourner/suncalc) (pvlib used as a test reference).
