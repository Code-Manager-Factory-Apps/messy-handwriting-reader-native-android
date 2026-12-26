export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Row-major homogeneous transform from upright source pixels to cleaned pixels. */
export type Matrix3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
];

export interface ImageQuality {
  score: number;
  inkCoverage: number;
  contrast: number;
  estimatedSkewDegrees: number;
  warnings: string[];
}

export interface TextRegion {
  bounds: Rect;
  order: number;
}

export interface CleanupResult {
  image: ImageBitmap;
  /** Map points from the original upright image into `image` coordinates. */
  sourceToClean: Matrix3;
  /** Exact inverse of sourceToClean; use it for OCR boxes and source crops. */
  cleanToSource: Matrix3;
  quality: ImageQuality;
  /** Connected ink groups, grouped into lines in top-to-bottom, left-to-right order. */
  textRegions: TextRegion[];
}

export interface CleanupOptions {
  crop?: Rect;
  maxDimension?: number;
  signal?: AbortSignal;
}

export interface WorkerRequest {
  id: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

export interface WorkerResponse {
  id: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  correctionDegrees: number;
  inkCoverage: number;
  contrast: number;
  regions: Rect[];
  error?: string;
}
