// Real-data tests must work on whatever feed the deploy downloads, so they pick their date from it.
import type { Calendar } from "../types";

/** First Wednesday with any service in the feed, as [year, month, day]. */
export function firstWednesday(cal: Calendar): [number, number, number] {
  const ymd = [...new Set(Object.values(cal).flat())].sort().find((d) => {
    return new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay() === 3;
  });
  if (!ymd) throw new Error("feed has no Wednesday");
  return [+ymd.slice(0, 4), +ymd.slice(4, 6), +ymd.slice(6, 8)];
}
