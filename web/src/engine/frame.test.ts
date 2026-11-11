import { describe, expect, it } from "vitest";
import { relAngle, sunSide, sunVectorBus } from "./frame";

describe("relAngle sign convention", () => {
  it("heading N, sun E -> +90, right", () => {
    expect(relAngle(90, 0)).toBe(90);
    expect(sunSide(relAngle(90, 0))).toBe("right");
  });
  it("heading S, sun E -> -90, left", () => {
    expect(relAngle(90, 180)).toBe(-90);
    expect(sunSide(relAngle(90, 180))).toBe("left");
  });
  it("heading E, sun E -> 0, ahead", () => {
    expect(relAngle(90, 90)).toBe(0);
    expect(sunSide(0)).toBe("ahead");
  });
  it("heading E, sun W -> 180, behind", () => {
    expect(relAngle(270, 90)).toBe(180);
    expect(sunSide(180)).toBe("behind");
  });
  it("wraps around north", () => {
    expect(relAngle(10, 350)).toBe(20);
    expect(relAngle(350, 10)).toBe(-20);
  });
});

describe("sunVectorBus", () => {
  it("points toward the front for sun ahead and to +y for sun on the right", () => {
    const ahead = sunVectorBus(0, 0);
    expect(ahead.x).toBeCloseTo(-1);
    const right = sunVectorBus(0, 90);
    expect(right.y).toBeCloseTo(1);
    const up = sunVectorBus(90, 0);
    expect(up.z).toBeCloseTo(1);
  });
});
