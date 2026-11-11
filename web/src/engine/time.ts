// Service-day time handling for America/Toronto without a timezone library (uses Intl).
//
// GTFS defines stop times relative to "noon minus 12 h" on the service date, not midnight, so that DST
// change days come out right. Times may exceed 24:00:00 for trips that run past midnight.

export const TIMEZONE = "America/Toronto";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

interface LocalParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

export function localParts(utcMs: number, tz = TIMEZONE): LocalParts {
  const p: Record<string, number> = {};
  for (const part of fmt(tz).formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour! % 24, mi: p.minute!, s: p.second! };
}

/** Offset of local time from UTC at an instant, minutes (Toronto: -300 or -240). */
export function tzOffsetMinutes(utcMs: number, tz = TIMEZONE): number {
  const l = localParts(utcMs, tz);
  const asUtc = Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/** Epoch ms of a local wall-clock time. Ambiguous/skipped DST times resolve to a nearby valid instant. */
export function localToUtcMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, tz = TIMEZONE): number {
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  let guess = naive - tzOffsetMinutes(naive, tz) * 60000;
  guess = naive - tzOffsetMinutes(guess, tz) * 60000;
  return guess;
}

export function parseYmd(ymd: string): [number, number, number] {
  return [Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)), Number(ymd.slice(6, 8))];
}

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = parseYmd(ymd);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, "0")}${String(t.getUTCDate()).padStart(2, "0")}`;
}

/** Local calendar date (YYYYMMDD) of an instant. */
export function localYmd(utcMs: number, tz = TIMEZONE): string {
  const l = localParts(utcMs, tz);
  return `${l.y}${String(l.mo).padStart(2, "0")}${String(l.d).padStart(2, "0")}`;
}

/** GTFS reference instant for a service date: local noon minus 12 h. */
export function serviceDayStartMs(serviceDate: string, tz = TIMEZONE): number {
  const [y, m, d] = parseYmd(serviceDate);
  return localToUtcMs(y, m, d, 12, 0, 0, tz) - 12 * 3600 * 1000;
}

/** Instant of a GTFS service-day time (seconds, may exceed 86400). */
export function gtfsToMs(serviceDate: string, seconds: number, tz = TIMEZONE): number {
  return serviceDayStartMs(serviceDate, tz) + seconds * 1000;
}
