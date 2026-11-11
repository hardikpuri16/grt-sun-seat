import { describe, expect, it } from "vitest";
import { normalize360, normalizeSigned } from "./angles";

describe("angle helpers", () => {
  it("normalizeSigned maps into (-180, 180]", () => {
    expect(normalizeSigned(180)).toBe(180);
    expect(normalizeSigned(-180)).toBe(180);
    expect(normalizeSigned(270)).toBe(-90);
    expect(normalizeSigned(-450)).toBe(-90);
  });
  it("normalize360 maps into [0, 360)", () => {
    expect(normalize360(360)).toBe(0);
    expect(normalize360(-90)).toBe(270);
  });
});
