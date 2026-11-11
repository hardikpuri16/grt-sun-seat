import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/sun_pvlib.json";
import { normalizeSigned } from "./angles";
import { sunPosition } from "./sun";

describe("sunPosition vs pvlib (SPA, apparent elevation)", () => {
  it("has enough reference points across seasons", () => {
    expect(fixture.points.length).toBeGreaterThan(20);
  });
  for (const p of fixture.points) {
    it(`${p.local}`, () => {
      const s = sunPosition(Date.parse(p.utc), fixture.lat, fixture.lon);
      expect(Math.abs(normalizeSigned(s.azimuth - p.azimuth))).toBeLessThan(0.5);
      expect(Math.abs(s.elevation - p.apparent_elevation)).toBeLessThan(0.5);
    });
  }
  it("uses compass azimuth (0 = N, clockwise): Waterloo winter noon sun is roughly south", () => {
    const s = sunPosition(Date.parse("2026-12-21T17:20:00Z"), 43.4643, -80.5204);
    expect(s.azimuth).toBeGreaterThan(170);
    expect(s.azimuth).toBeLessThan(190);
    expect(s.azimuth).toBeGreaterThanOrEqual(0);
    expect(s.azimuth).toBeLessThan(360);
  });
});
