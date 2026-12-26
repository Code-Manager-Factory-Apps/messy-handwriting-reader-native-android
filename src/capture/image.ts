import { CaptureError, DEFAULT_CAPTURE_LIMITS, type CaptureImage, type CaptureLimits, type CaptureSource, type FrameAdjustments, type FramedCapture } from "./types";

export const FULL_FRAME = Object.freeze({ x: 0, y: 0, width: 1, height: 1 });
export const DEFAULT_ADJUSTMENTS: FrameAdjustments = Object.freeze({ quarterTurns: 0, straightenDegrees: 0, crop: FULL_FRAME });

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new CaptureError("The image could not be encoded.", "invalid-image")), "image/jpeg", quality));
}

/** Decode with EXIF orientation applied, and reduce dimensions before retaining pixels. */
export async function normalizeImage(blob: Blob, source: CaptureSource, name: string, limits: CaptureLimits = DEFAULT_CAPTURE_LIMITS): Promise<CaptureImage> {
  if (blob.size === 0 || blob.size > limits.maxInputBytes) {
    throw new CaptureError(blob.size === 0 ? "The selected file is empty." : "This image is too large to open safely.", "too-large");
  }
  if (typeof createImageBitmap !== "function") throw new CaptureError("This device cannot decode images in the browser.", "unsupported");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    throw new CaptureError("This file is not a readable image.", "invalid-image");
  }
  try {
    const rawWidth = bitmap.width;
    const rawHeight = bitmap.height;
    if (!rawWidth || !rawHeight || rawWidth * rawHeight > limits.maxPixels) {
      throw new CaptureError("The image dimensions are beyond the safe decoding limit.", "too-large");
    }
    const scale = Math.min(1, limits.maxEdge / Math.max(rawWidth, rawHeight));
    const width = Math.max(1, Math.round(rawWidth * scale));
    const height = Math.max(1, Math.round(rawHeight * scale));
    const canvas = canvasOf(width, height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new CaptureError("Image preview is unavailable.", "unsupported");
    context.drawImage(bitmap, 0, 0, width, height);
    return { blob: await encode(canvas, limits.outputQuality), size: { width, height }, source, name };
  } finally {
    bitmap.close();
  }
}

function checkedCrop(crop: FrameAdjustments["crop"]): FrameAdjustments["crop"] {
  const { x, y, width, height } = crop;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > 1 || y + height > 1) {
    throw new CaptureError("Crop must stay inside the image.", "invalid-image");
  }
  return crop;
}

/** Render the one canonical preview/submission image. Rotation and crop happen in upright pixels. */
export async function renderFrame(input: CaptureImage, adjustments: FrameAdjustments, limits: CaptureLimits = DEFAULT_CAPTURE_LIMITS): Promise<FramedCapture> {
  if (!Number.isInteger(adjustments.quarterTurns) || adjustments.quarterTurns < 0 || adjustments.quarterTurns > 3 || !Number.isFinite(adjustments.straightenDegrees) || Math.abs(adjustments.straightenDegrees) > 15) {
    throw new CaptureError("The framing adjustment is outside its supported range.", "invalid-image");
  }
  const crop = checkedCrop(adjustments.crop);
  const bitmap = await createImageBitmap(input.blob, { imageOrientation: "from-image" }).catch(() => {
    throw new CaptureError("The image could not be opened for framing.", "invalid-image");
  });
  try {
    const angle = adjustments.quarterTurns * Math.PI / 2 + adjustments.straightenDegrees * Math.PI / 180;
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));
    const width = Math.ceil(bitmap.width * cos + bitmap.height * sin);
    const height = Math.ceil(bitmap.width * sin + bitmap.height * cos);
    if (width * height > limits.maxPixels * 2) throw new CaptureError("The rotated image is beyond the safe limit.", "too-large");
    const rotated = canvasOf(width, height);
    const context = rotated.getContext("2d", { alpha: false });
    if (!context) throw new CaptureError("Image preview is unavailable.", "unsupported");
    context.translate(width / 2, height / 2);
    context.rotate(angle);
    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);

    const left = Math.round(crop.x * width);
    const top = Math.round(crop.y * height);
    const outWidth = Math.max(1, Math.round(crop.width * width));
    const outHeight = Math.max(1, Math.round(crop.height * height));
    const output = canvasOf(outWidth, outHeight);
    const outputContext = output.getContext("2d", { alpha: false });
    if (!outputContext) throw new CaptureError("Image preview is unavailable.", "unsupported");
    outputContext.drawImage(rotated, left, top, outWidth, outHeight, 0, 0, outWidth, outHeight);
    const blob = await encode(output, limits.outputQuality);
    return { blob, size: { width: outWidth, height: outHeight }, source: input.source, name: input.name, previewUrl: URL.createObjectURL(blob), adjustments: { ...adjustments, crop: { ...crop } } };
  } finally {
    bitmap.close();
  }
}

export function releasePreview(image: FramedCapture | null): void {
  if (image) URL.revokeObjectURL(image.previewUrl);
}
