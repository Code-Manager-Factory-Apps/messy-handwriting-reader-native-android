import type { Matrix3, Rect } from "./types";

export const IDENTITY: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(a: Matrix3, b: Matrix3): Matrix3 {
  const out = new Array<number>(9).fill(0);
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      for (let k = 0; k < 3; k += 1) out[row * 3 + col] += a[row * 3 + k] * b[k * 3 + col];
    }
  }
  return out as unknown as Matrix3;
}

export function invert(m: Matrix3): Matrix3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) throw new Error("Image transform is not invertible");
  return [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
}

export function mapPoint(m: Matrix3, x: number, y: number): { x: number; y: number } {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

/** Rotation after crop, including the expanded canvas offset. */
export function cropRotationTransform(crop: Rect, radians: number): Matrix3 {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const cx = crop.width / 2;
  const cy = crop.height / 2;
  const rotatedWidth = Math.abs(crop.width * c) + Math.abs(crop.height * s);
  const rotatedHeight = Math.abs(crop.width * s) + Math.abs(crop.height * c);
  const tx = rotatedWidth / 2 - c * cx + s * cy - crop.x;
  const ty = rotatedHeight / 2 - s * cx - c * cy - crop.y;
  return [c, -s, tx, s, c, ty, 0, 0, 1];
}
