/// <reference lib="webworker" />
import type { Rect, WorkerRequest, WorkerResponse } from "./types";

const scope = self as unknown as DedicatedWorkerGlobalScope;

function grayscale(pixels: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(pixels.length / 4);
  for (let p = 0, i = 0; i < pixels.length; p += 1, i += 4) {
    out[p] = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
  }
  return out;
}

function estimateSkew(gray: Float32Array, width: number, height: number): number {
  if (width < 24 || height < 24) return 0;
  let inkSamples = 0;
  for (let i = 0; i < gray.length; i += 4) if (gray[i] < 175) inkSamples += 1;
  if (inkSamples < 10) return 0;
  let bestAngle = 0;
  let bestScore = -Infinity;
  for (let degrees = -7; degrees <= 7.001; degrees += 0.5) {
    const angle = degrees * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    const rows = new Float32Array(height);
    const cx = width / 2, cy = height / 2;
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
      const v = gray[y * width + x];
      if (v >= 175) continue;
      const yy = Math.round(s * (x - cx) + c * (y - cy) + cy);
      if (yy >= 0 && yy < height) rows[yy] += (175 - v) / 255;
    }
    let mean = 0;
    for (const v of rows) mean += v;
    mean /= height;
    let score = 0;
    for (const v of rows) score += (v - mean) ** 2;
    if (score > bestScore) { bestScore = score; bestAngle = degrees; }
  }
  return Math.abs(bestAngle) < 0.3 ? 0 : bestAngle;
}

function rotate(source: Float32Array, width: number, height: number, radians: number): { gray: Float32Array; width: number; height: number } {
  const c = Math.cos(radians), s = Math.sin(radians);
  const outWidth = Math.max(1, Math.ceil(Math.abs(width * c) + Math.abs(height * s)));
  const outHeight = Math.max(1, Math.ceil(Math.abs(width * s) + Math.abs(height * c)));
  const out = new Float32Array(outWidth * outHeight).fill(255);
  const scx = width / 2, scy = height / 2, dcx = outWidth / 2, dcy = outHeight / 2;
  for (let y = 0; y < outHeight; y += 1) for (let x = 0; x < outWidth; x += 1) {
    const sx = Math.round(c * (x - dcx) + s * (y - dcy) + scx);
    const sy = Math.round(-s * (x - dcx) + c * (y - dcy) + scy);
    if (sx >= 0 && sx < width && sy >= 0 && sy < height) out[y * outWidth + x] = source[sy * width + sx];
  }
  return { gray: out, width: outWidth, height: outHeight };
}

function illuminationCorrect(gray: Float32Array, width: number, height: number): Float32Array {
  const stride = width + 1;
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += gray[y * width + x];
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
    }
  }
  const radius = Math.max(8, Math.min(42, Math.round(Math.min(width, height) / 18)));
  const out = new Float32Array(gray.length);
  let global = 0;
  for (const v of gray) global += v;
  global /= Math.max(1, gray.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1);
    const y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1);
    const sum = integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0];
    const local = sum / ((x1 - x0) * (y1 - y0));
    // Correct slow lighting changes while keeping local ink gradients intact.
    out[y * width + x] = Math.max(0, Math.min(255, gray[y * width + x] + (global - local) * 0.78));
  }
  return out;
}

function denoise(gray: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(gray);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const idx = y * width + x, current = gray[idx];
    let vals: number[] = [];
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) vals.push(gray[(y + dy) * width + x + dx]);
    vals.sort((a, b) => a - b);
    const median = vals[4];
    // Replace only isolated specks. Continuous pen strokes and their edges remain untouched.
    if (Math.abs(current - median) > 76 && vals.filter(v => v < 150).length <= 2) out[idx] = median;
  }
  return out;
}

function components(gray: Float32Array, width: number, height: number): Rect[] {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i += 1) mask[i] = gray[i] < 145 ? 1 : 0;
  const seen = new Uint8Array(mask.length), boxes: Rect[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1; stack.push(start);
    let minX = width, minY = height, maxX = 0, maxY = 0, area = 0;
    while (stack.length) {
      const idx = stack.pop()!, x = idx % width, y = Math.floor(idx / width);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); area += 1;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || xx >= width || yy < 0 || yy >= height) continue;
        const next = yy * width + xx;
        if (mask[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
      }
    }
    if (area >= 3 && maxX - minX >= 1 && maxY - minY >= 2) boxes.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
  }
  boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Rect[] = [];
  for (const box of boxes) {
    const match = lines.find(line => Math.abs((line.y + line.height / 2) - (box.y + box.height / 2)) <= Math.max(line.height, box.height) * 0.62);
    if (!match) lines.push({ ...box });
    else {
      const x = Math.min(match.x, box.x), y = Math.min(match.y, box.y);
      const right = Math.max(match.x + match.width, box.x + box.width), bottom = Math.max(match.y + match.height, box.y + box.height);
      Object.assign(match, { x, y, width: right - x, height: bottom - y });
    }
  }
  return lines.sort((a, b) => a.y - b.y || a.x - b.x);
}

function process(request: WorkerRequest): WorkerResponse {
  const { width, height, id } = request;
  const initial = grayscale(request.pixels);
  const correctionDegrees = estimateSkew(initial, width, height);
  const rotated = rotate(initial, width, height, -correctionDegrees * Math.PI / 180);
  const corrected = denoise(illuminationCorrect(rotated.gray, rotated.width, rotated.height), rotated.width, rotated.height);
  let ink = 0, sum = 0, sumSq = 0;
  const pixels = new Uint8ClampedArray(corrected.length * 4);
  for (let p = 0; p < corrected.length; p += 1) {
    const value = corrected[p];
    sum += value; sumSq += value * value;
    if (value < 145) ink += 1;
    const enhanced = Math.max(0, Math.min(255, (value - 22) * 1.12));
    const i = p * 4;
    pixels[i] = enhanced; pixels[i + 1] = enhanced; pixels[i + 2] = enhanced; pixels[i + 3] = 255;
  }
  const count = corrected.length;
  return {
    id, width: rotated.width, height: rotated.height, pixels, correctionDegrees,
    inkCoverage: ink / count,
    contrast: Math.sqrt(Math.max(0, sumSq / count - (sum / count) ** 2)),
    regions: components(corrected, rotated.width, rotated.height),
  };
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const result = process(event.data);
    scope.postMessage(result, [result.pixels.buffer]);
  } catch (error) {
    scope.postMessage({ id: event.data.id, width: 0, height: 0, pixels: new Uint8ClampedArray(), correctionDegrees: 0, inkCoverage: 0, contrast: 0, regions: [], error: error instanceof Error ? error.message : "Image cleanup failed" });
  }
};

