/** Offline Latin handwriting recognition built around the bundled PleIAs v2 ONNX exports.
 * Call from a dedicated Worker; the app supplies its pinned onnxruntime-web session factory.
 */
export type Rect = { x: number; y: number; width: number; height: number };
export type RecognizedWord = { text: string; confidence: number; box: Rect; status: 'ok' | 'flagged' | 'unreadable' };
export type RecognizedLine = { words: RecognizedWord[]; box: Rect };
export type RecognitionResult = { lines: RecognizedLine[]; elapsedMs: number; blank: boolean };
export type TensorLike = { data: ArrayLike<number> | BigInt64Array; dims: readonly number[] };
export type Session = { inputNames: string[]; outputNames: string[]; run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>> };
export type SessionFactory = (model: URL, signal: AbortSignal) => Promise<Session>;

export type RecognitionOptions = {
  flagBelow?: number;
  abstainBelow?: number;
  maxSide?: number;
  now?: () => number;
};

const MODEL_BASE = new URL('/models/pleias-ocr-v2/', globalThis.location?.href ?? 'http://localhost/');
const FLAG_DEFAULT = 0.62;
const ABSTAIN_DEFAULT = 0.24;
const LINE_HEIGHT = 64;
const MAX_LINE_WIDTH = 4096;

function check(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Recognition cancelled', 'AbortError');
}

function gray(image: ImageData): Uint8Array {
  const out = new Uint8Array(image.width * image.height);
  for (let i = 0, j = 0; i < image.data.length; i += 4, j++) {
    out[j] = Math.round(image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114);
  }
  return out;
}

/** Projection segmentation: robust to slant and handwriting stroke connections, ordered top to bottom. */
function segmentLines(image: ImageData, pixels: Uint8Array): Rect[] {
  const { width, height } = image;
  const rowInk = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    const from = y * width;
    for (let x = 0; x < width; x++) if (pixels[from + x] < 205) rowInk[y]++;
  }
  const minInk = Math.max(2, Math.floor(width * 0.002));
  const active = Array.from(rowInk, n => n >= minInk);
  const spans: Array<[number, number]> = [];
  let start = -1;
  for (let y = 0; y <= height; y++) {
    if (y < height && active[y]) { if (start < 0) start = y; }
    else if (start >= 0) { if (y - start >= 3) spans.push([start, y]); start = -1; }
  }
  if (!spans.length) return [];
  const typical = spans.map(([a, b]) => b - a).sort((a, b) => a - b)[Math.floor(spans.length / 2)] || 1;
  const merged: Array<[number, number]> = [];
  for (const span of spans) {
    const prev = merged.at(-1);
    if (prev && span[0] - prev[1] < Math.max(3, typical * 0.16)) prev[1] = span[1];
    else merged.push([...span]);
  }
  return merged.flatMap(([y0, y1]) => {
    let x0 = width, x1 = 0;
    for (let y = y0; y < y1; y++) for (let x = 0, i = y * width; x < width; x++) if (pixels[i + x] < 205) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); }
    const pad = Math.max(2, Math.round((y1 - y0) * 0.12));
    const box = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), width: Math.min(width, x1 + pad) - Math.max(0, x0 - pad), height: Math.min(height, y1 + pad) - Math.max(0, y0 - pad) };
    return box.width >= 4 ? [box] : [];
  });
}

function cropLine(grayImage: Uint8Array, width: number, box: Rect): { data: Float32Array; width: number } {
  const pad = Math.max(1, Math.round(box.height * 0.09));
  const paddedHeight = box.height + pad * 2;
  const outWidth = Math.min(MAX_LINE_WIDTH, Math.max(8, Math.ceil(box.width * LINE_HEIGHT / paddedHeight / 4) * 4));
  const data = new Float32Array(LINE_HEIGHT * outWidth);
  for (let y = 0; y < LINE_HEIGHT; y++) {
    const sy = Math.floor(y * paddedHeight / LINE_HEIGHT) - pad;
    for (let x = 0; x < outWidth; x++) {
      const sx = Math.min(box.width - 1, Math.floor(x * box.width / outWidth));
      const safeY = Math.max(0, Math.min(box.height - 1, sy));
      data[y * outWidth + x] = 1 - grayImage[(box.y + safeY) * width + box.x + sx] / 255;
    }
  }
  return { data, width: outWidth };
}

function softmaxTop(row: ArrayLike<number>, offset: number, classes: number): { id: number; p: number } {
  let max = -Infinity;
  for (let c = 0; c < classes; c++) max = Math.max(max, row[offset + c]);
  let total = 0, top = 0, topValue = -Infinity;
  for (let c = 0; c < classes; c++) {
    const v = row[offset + c]; total += Math.exp(v - max);
    if (v > topValue) { topValue = v; top = c; }
  }
  return { id: top, p: Math.exp(topValue - max) / total };
}

/** Greedy CTC decoding and approximate horizontal alignment from each output frame. */
function decode(logits: TensorLike, vocab: string[], line: Rect, flagBelow: number, abstainBelow: number): RecognizedWord[] {
  const dims = logits.dims;
  if (dims.length !== 3 || dims[0] !== 1) throw new Error('Expected [1,time,classes] CTC logits');
  const steps = dims[1], classes = dims[2], frames: Array<{ id: number; p: number; x: number }> = [];
  let prev = -1;
  for (let t = 0; t < steps; t++) {
    const pick = softmaxTop(logits.data as ArrayLike<number>, t * classes, classes);
    if (pick.id > 1 && pick.id !== prev) frames.push({ id: pick.id, p: pick.p, x: (t + 0.5) / steps });
    prev = pick.id;
  }
  if (!frames.length) return [{ text: '[Unreadable]', confidence: 0, box: line, status: 'unreadable' }];
  const chars = frames.map(f => vocab[f.id - 2] ?? '').join('');
  const charFrames: Array<{ ch: string; p: number; x: number }> = [];
  frames.forEach((f, i) => { for (const ch of (vocab[f.id - 2] ?? '')) charFrames.push({ ch, p: f.p, x: f.x }); });
  const words: RecognizedWord[] = [];
  let current: typeof charFrames = [];
  const push = () => {
    if (!current.length) return;
    const text = current.map(c => c.ch).join('');
    const confidence = current.reduce((sum, c) => sum + c.p, 0) / current.length;
    const left = current[0].x, right = current.at(-1)!.x;
    const x = line.x + Math.max(0, left - 0.012) * line.width;
    const end = line.x + Math.min(1, right + 0.012) * line.width;
    const status = confidence < abstainBelow ? 'unreadable' : confidence < flagBelow ? 'flagged' : 'ok';
    words.push({ text: status === 'unreadable' ? '[Unreadable]' : text, confidence, box: { x, y: line.y, width: Math.max(1, end - x), height: line.height }, status });
    current = [];
  };
  for (const c of charFrames) { if (/\s/.test(c.ch)) push(); else current.push(c); }
  push();
  return words.length ? words : [{ text: '[Unreadable]', confidence: 0, box: line, status: 'unreadable' }];
}

export async function recognizeImage(
  image: ImageData,
  factory: SessionFactory,
  signal: AbortSignal,
  options: RecognitionOptions = {},
): Promise<RecognitionResult> {
  const now = options.now ?? (() => performance.now());
  const start = now(); check(signal);
  const maxSide = options.maxSide ?? 1800;
  if (image.width <= 0 || image.height <= 0) throw new Error('Image is empty');
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  let source = image;
  if (scale < 1) {
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Image canvas unavailable');
    const bitmap = await createImageBitmap(image);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close(); source = ctx.getImageData(0, 0, canvas.width, canvas.height);
  }
  const pixels = gray(source);
  const boxes = segmentLines(source, pixels);
  if (!boxes.length) return { lines: [], elapsedMs: now() - start, blank: true };
  check(signal);
  const session = await factory(new URL('rec_hw_latin.onnx', MODEL_BASE), signal);
  const vocabResponse = await fetch(new URL('hw_latin_vocab.json', MODEL_BASE));
  if (!vocabResponse.ok) throw new Error('Bundled handwriting vocabulary is missing');
  const vocab = await vocabResponse.json() as string[];
  const lines: RecognizedLine[] = [];
  for (const box of boxes) {
    check(signal);
    const crop = cropLine(pixels, source.width, box);
    const tensor = { data: crop.data, dims: [1, 1, LINE_HEIGHT, crop.width] };
    const widthTensor = { data: new BigInt64Array([BigInt(crop.width)]), dims: [1] };
    const output = await session.run({ [session.inputNames[0]]: tensor, [session.inputNames[1]]: widthTensor });
    check(signal);
    const logits = output[session.outputNames[0]];
    const validLength = output[session.outputNames[1]];
    if (!logits || !validLength) throw new Error('Handwriting model returned incomplete CTC outputs');
    const time = Math.min(logits.dims[1], Number(validLength.data[0]));
    const clipped: TensorLike = { data: logits.data, dims: [1, time, logits.dims[2]] };
    lines.push({ box, words: decode(clipped, vocab, box, options.flagBelow ?? FLAG_DEFAULT, options.abstainBelow ?? ABSTAIN_DEFAULT) });
  }
  return { lines, elapsedMs: now() - start, blank: false };
}
