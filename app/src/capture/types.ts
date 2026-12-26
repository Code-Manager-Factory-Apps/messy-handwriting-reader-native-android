export type CaptureSource = "camera" | "file" | "scan";

export interface ImageSize {
  width: number;
  height: number;
}

/** A decoded, upright image kept within the configured pixel budget. */
export interface CaptureImage {
  blob: Blob;
  size: ImageSize;
  source: CaptureSource;
  name: string;
}

export interface CropRect {
  /** Fractions of the upright, rotated image, each in the range 0..1. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameAdjustments {
  /** Clockwise quarter turns. */
  quarterTurns: 0 | 1 | 2 | 3;
  /** Additional clockwise rotation, limited to a small straightening range. */
  straightenDegrees: number;
  crop: CropRect;
}

export interface FramedCapture extends CaptureImage {
  /** Exact pixels represented by the preview and handed to recognition. */
  previewUrl: string;
  adjustments: FrameAdjustments;
}

export type CaptureOutcome =
  | { kind: "accepted"; image: FramedCapture }
  | { kind: "cancelled" }
  | { kind: "unavailable"; reason: string };

export interface NativeCapturePort {
  /** Native implementations may use a platform camera and system document picker. */
  takePhoto(): Promise<Blob | null>;
  chooseImage(): Promise<{ blob: Blob; name: string } | null>;
}

export interface CaptureLimits {
  maxInputBytes: number;
  maxPixels: number;
  maxEdge: number;
  outputQuality: number;
}

export const DEFAULT_CAPTURE_LIMITS: Readonly<CaptureLimits> = Object.freeze({
  maxInputBytes: 25 * 1024 * 1024,
  maxPixels: 40_000_000,
  maxEdge: 4096,
  outputQuality: 0.92,
});

export class CaptureError extends Error {
  constructor(message: string, readonly code: "too-large" | "invalid-image" | "unsupported" | "camera-denied" | "camera-unavailable") {
    super(message);
    this.name = "CaptureError";
  }
}
