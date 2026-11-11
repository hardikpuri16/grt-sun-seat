"""Fetch the GRT bus GTFS static zip into data/raw/bus/ and record where/when it came from.

Tries the Region of Waterloo endpoint first, then the Mobility Database mirror (mdb-3150), which
re-publishes the same official feed. The ION light-rail feed (staticfeeds/2) is deliberately not used
in v1 (see NOTES.md).

Usage:
    python -m pipeline.download            # fetch
    python -m pipeline.download --zip PATH # use a zip you downloaded by hand
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw" / "bus"
ZIP_NAME = "GRT_GTFS_bus.zip"
META_NAME = "feed_meta.json"

SOURCES = [
    ("region", "https://webapps.regionofwaterloo.ca/api/grt-routes/api/staticfeeds/1"),
    ("mobilitydatabase", "https://files.mobilitydatabase.org/mdb-3150/latest.zip"),
]
REQUIRED = ["routes.txt", "trips.txt", "stops.txt", "stop_times.txt", "shapes.txt"]


def _fetch(url: str, dest: Path) -> None:
    with requests.get(url, stream=True, timeout=(15, 120)) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 16):
                f.write(chunk)


def _validate_zip(path: Path) -> None:
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
    missing = [n for n in REQUIRED if n not in names]
    if missing:
        raise ValueError(f"{path} is missing {missing}")
    if "calendar.txt" not in names and "calendar_dates.txt" not in names:
        raise ValueError(f"{path} has neither calendar.txt nor calendar_dates.txt")


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def install(zip_path: Path, source: str, url: str | None, out_dir: Path = RAW_DIR) -> dict:
    """Copy/extract a validated zip into out_dir and write feed_meta.json. Returns the metadata."""
    _validate_zip(zip_path)
    out_dir.mkdir(parents=True, exist_ok=True)
    dest = out_dir / ZIP_NAME
    if zip_path.resolve() != dest.resolve():
        shutil.copyfile(zip_path, dest)
    for old in out_dir.glob("*.txt"):
        old.unlink()
    with zipfile.ZipFile(dest) as z:
        for name in z.namelist():
            # Flat GTFS only; ignore anything with a path component.
            if name.endswith(".txt") and "/" not in name and "\\" not in name:
                (out_dir / name).write_bytes(z.read(name))
    meta = {
        "source": source,
        "url": url,
        "downloaded_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "sha256": _sha256(dest),
        "bytes": dest.stat().st_size,
    }
    (out_dir / META_NAME).write_text(json.dumps(meta, indent=2) + "\n")
    return meta


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--zip", type=Path, help="use a GTFS zip you already downloaded")
    args = ap.parse_args(argv)

    if args.zip:
        meta = install(args.zip, "manual", None)
        print(f"installed {args.zip} -> {RAW_DIR}  sha256={meta['sha256'][:12]}")
        return 0

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    tmp = RAW_DIR / (ZIP_NAME + ".part")
    for name, url in SOURCES:
        try:
            print(f"trying {name}: {url}")
            _fetch(url, tmp)
            meta = install(tmp, name, url)
            tmp.unlink(missing_ok=True)
            print(f"ok from {name}: {meta['bytes']} bytes, sha256={meta['sha256'][:12]}")
            return 0
        except Exception as e:  # noqa: BLE001 - report and fall through to the next source
            print(f"  failed: {type(e).__name__}: {e}", file=sys.stderr)
            tmp.unlink(missing_ok=True)
    print("all sources failed; download the zip by hand and run with --zip PATH", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
