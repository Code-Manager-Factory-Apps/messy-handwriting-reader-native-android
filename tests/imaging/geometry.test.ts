import { describe, expect, it } from "vitest";
import { cropRotationTransform, invert, mapPoint, multiply } from "../../src/imaging/geometry";

describe("imaging coordinate transforms", () => {
  it("maps cropped edge landmarks through deskew and back within two pixels", () => {
    const crop = { x: 31, y: 17, width: 420, height: 260 };
    const scale = 0.75;
    const scaled = { x: 0, y: 0, width: crop.width * scale, height: crop.height * scale };
    const sourceToCrop = [scale, 0, -crop.x * scale, 0, scale, -crop.y * scale, 0, 0, 1] as const;
    const transform = multiply(cropRotationTransform(scaled, -2.5 * Math.PI / 180), sourceToCrop);
    const reverse = invert(transform);
    const landmarks = [
      { x: crop.x, y: crop.y },
      { x: crop.x + crop.width, y: crop.y },
      { x: crop.x, y: crop.y + crop.height },
      { x: crop.x + crop.width, y: crop.y + crop.height },
      { x: crop.x + 121, y: crop.y + 98 },
    ];
    for (const point of landmarks) {
      const clean = mapPoint(transform, point.x, point.y);
      const restored = mapPoint(reverse, clean.x, clean.y);
      expect(Math.abs(restored.x - point.x)).toBeLessThan(2);
      expect(Math.abs(restored.y - point.y)).toBeLessThan(2);
    }
  });
});
