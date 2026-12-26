import { cropRotationTransform, invert, multiply } from "./geometry";
import type { CleanupOptions, CleanupResult, Matrix3, Rect, WorkerRequest, WorkerResponse } from "./types";

let nextJobId = 1;

function normalizedCrop(image: ImageBitmap, crop?: Rect): Rect {
  const requested = crop ?? { x: 0, y: 0, width: image.width, height: image.height };
  const left = Math.max(0, Math.min(image.width, requested.x));
  const top = Math.max(0, Math.min(image.height, requested.y));
  const right = Math.max(left, Math.min(image.width, requested.x + requested.width));
  const bottom = Math.max(top, Math.min(image.height, requested.y + requested.height));
  if (right - left < 1 || bottom - top < 1) throw new Error("Crop must include at least one pixel");
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function outputTransform(crop: Rect, scale: number, degrees: number): Matrix3 {
  const radians = -degrees * Math.PI / 180;
  const scaledCrop = { x: 0, y: 0, width: crop.width * scale, height: crop.height * scale };
  const rotate = cropRotationTransform(scaledCrop, radians);
  const sourceToScaledCrop: Matrix3 = [scale, 0, -crop.x * scale, 0, scale, -crop.y * scale, 0, 0, 1];
  return multiply(rotate, sourceToScaledCrop);
}

/**
 * Cleans a decoded image in a dedicated Web Worker. The input ImageBitmap remains owned by the caller.
 * The returned transform maps original upright pixel coordinates into the cleaned bitmap.
 */
export async function cleanImage(image: ImageBitmap, options: CleanupOptions = {}): Promise<CleanupResult> {
  if (typeof Worker === "undefined") throw new Error("This platform does not support background image cleanup");
  if (options.signal?.aborted) throw new DOMException("Image cleanup cancelled", "AbortError");

  const crop = normalizedCrop(image, options.crop);
  const maxDimension = Math.max(256, options.maxDimension ?? 2400);
  const scale = Math.min(1, maxDimension / Math.max(crop.width, crop.height));
  const width = Math.max(1, Math.round(crop.width * scale));
  const height = Math.max(1, Math.round(crop.height * scale));
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d", { willReadFrequently: true }) as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error("Could not prepare image pixels for cleanup");
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;

  return new Promise<CleanupResult>((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const id = nextJobId++;
    const finish = () => {
      worker.terminate();
      options.signal?.removeEventListener("abort", cancel);
    };
    const cancel = () => { finish(); reject(new DOMException("Image cleanup cancelled", "AbortError")); };
    options.signal?.addEventListener("abort", cancel, { once: true });
    worker.onerror = () => { finish(); reject(new Error("Background image cleanup worker failed")); };
    worker.onmessage = async (event: MessageEvent<WorkerResponse>) => {
      const result = event.data;
      if (result.id !== id) return;
      finish();
      if (result.error) { reject(new Error(result.error)); return; }
      try {
        const output = await createImageBitmap(new ImageData(result.pixels, result.width, result.height));
        const sourceToClean = outputTransform(crop, scale, result.correctionDegrees);
        const inkCoverage = result.inkCoverage;
        const warnings: string[] = [];
        if (inkCoverage < 0.0015) warnings.push("No writing detected. Retake the photo or enter text manually.");
        else if (inkCoverage < 0.004) warnings.push("Very little writing detected. Check the image before reading.");
        if (result.contrast < 18) warnings.push("The page has low contrast; some writing may be hard to read.");
        const score = Math.max(0, Math.min(1, Math.min(1, result.contrast / 64) * Math.min(1, inkCoverage / 0.025)));
        resolve({
          image: output,
          sourceToClean,
          cleanToSource: invert(sourceToClean),
          quality: { score, inkCoverage, contrast: result.contrast, estimatedSkewDegrees: result.correctionDegrees, warnings },
          textRegions: result.regions.map((bounds, order) => ({ bounds, order })),
        });
      } catch (error) { reject(error); }
    };
    const request: WorkerRequest = { id, width, height, pixels: new Uint8ClampedArray(pixels) };
    worker.postMessage(request, [request.pixels.buffer]);
  });
}
