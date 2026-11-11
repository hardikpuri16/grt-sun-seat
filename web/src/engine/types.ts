// Shared engine types. Route types mirror the JSON written by pipeline/build.py.

export interface ShapeDoc {
  lat: number[];
  lon: number[];
  /** Metres from the start of the shape, one per point. */
  cum: number[];
  /** Compass bearing (deg) of each segment; length = points - 1. */
  hdg: number[];
}

export interface StopDoc {
  name: string;
  lat: number;
  lon: number;
}

export interface Timing {
  /** Arrival offsets (s) from the trip's t0, one per stop. */
  a: number[];
  /** Departure offsets; omitted when identical to `a`. */
  d?: number[];
}

/** [trip_id, service index, t0 (service-day seconds), timing index, headsign index] */
export type TripRow = [string, number, number, number, number];

export interface PatternDoc {
  id: number;
  direction_id: number | null;
  shape_id: string;
  headsigns: string[];
  stops: string[];
  /** Metres along the shape, one per stop, non-decreasing. */
  dist: number[];
  proj_max_m: number;
  timings: Timing[];
  trips: TripRow[];
}

export interface RouteDoc {
  route_id: string;
  short_name: string;
  long_name: string;
  shapes: Record<string, ShapeDoc>;
  stops: Record<string, StopDoc>;
  services: string[];
  patterns: PatternDoc[];
}

/** service_id -> active dates (YYYYMMDD). */
export type Calendar = Record<string, string[]>;

// ------------------------------------------------------------------ bus geometry

export type Side = "left" | "right";

/** A glazed stretch of a side wall. Gaps between segments are pillars / body panels. Metres. */
export interface GlazingSegment {
  x_start: number;
  x_end: number;
  sill_z: number;
  top_z: number;
  /** Door glass vs fixed window (doors: no seats may sit in front of them). Default "window". */
  kind?: "window" | "door";
}

/** Windshield or rear window. Lateral extent measured from the LEFT wall; defaults to full width. */
export interface EndGlazing {
  sill_z: number;
  top_z: number;
  y_start?: number;
  y_end?: number;
}

export interface Seat {
  id: string;
  side: Side;
  row: number;
  /** Along the bus from the front (m). */
  x: number;
  /** Lateral distance from its own side wall inward (m). */
  d: number;
  /** Height of the target point (seated head/shoulder) above the MAIN floor (m); includes floor_z. */
  h_p: number;
  /** Height of this seat's floor above the main low floor (raised rear section), m. Default 0. */
  floor_z?: number;
  /** Footprint for drawing/validation: lateral extent (m) and longitudinal extent (m). */
  w?: number;
  l?: number;
  facing: "forward" | "rearward" | "inward";
  /** Used for the headline wording. Sideways wall seats count as "window". */
  pos: "window" | "aisle";
}

export interface BusGeometry {
  name: string;
  length: number;
  width: number;
  /** Interior ceiling height above floor (m). Roof is opaque. */
  interior_height: number;
  side_glazing: Record<Side, GlazingSegment[]>;
  windshield: EndGlazing;
  rear_window: EndGlazing | null;
  /** Only seats in these rows can be lit through the windshield (driver, partition, farebox block the rest). */
  front_lit_rows: number[];
  /** Only seats in these rows can be lit through the rear window. */
  rear_lit_rows: number[];
  seats: Seat[];
}

// ------------------------------------------------------------------ engine data

export interface SunPos {
  /** Compass bearing, 0 = N, clockwise, degrees. */
  azimuth: number;
  /** Apparent elevation above horizon, degrees. */
  elevation: number;
}

/** One time step of a ride. */
export interface Sample {
  /** Epoch ms at the middle of the step. */
  t: number;
  /** Step duration, seconds. */
  dt: number;
  /** Metres along the shape. */
  s: number;
  lat: number;
  lon: number;
  /** Compass bearing of travel, degrees. */
  heading: number;
  /** True while dwelling at a stop. */
  dwell: boolean;
}
