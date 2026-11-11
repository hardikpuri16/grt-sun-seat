/** Normalize an angle in degrees into (-180, 180]. */
export function normalizeSigned(deg: number): number {
  const r = ((deg % 360) + 360) % 360; // [0, 360)
  return r > 180 ? r - 360 : r;
}

/** Normalize an angle in degrees into [0, 360). */
export function normalize360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}
