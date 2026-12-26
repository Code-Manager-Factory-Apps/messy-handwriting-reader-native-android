/** Shared transcript shape used by review, persistence, and export. */
export type SourceRect = { x: number; y: number; width: number; height: number };
export type ReviewState = 'unreviewed' | 'confirmed' | 'corrected';

export interface TranscriptWord {
  id: string;
  /** Recognition output. Empty means the recognizer detected a span but could not read it. */
  original: string;
  confidence?: number;
  sourceRect?: SourceRect;
  separatorAfter?: string;
  replacement?: string;
  reviewState?: ReviewState;
}

export interface TranscriptLine { id: string; words: TranscriptWord[] }
export interface TranscriptPage {
  id: string;
  title?: string;
  imageUrl?: string;
  imageWidth?: number;
  imageHeight?: number;
  lines: TranscriptLine[];
}
export interface TranscriptDocument {
  id: string;
  revision: number;
  pages: TranscriptPage[];
}

export const DEFAULT_FLAG_THRESHOLD = 0.72;
export const UNREADABLE_MARKER = '[Unreadable]';

export function wordText(word: TranscriptWord): string {
  if (word.replacement !== undefined) return word.replacement;
  return word.original || UNREADABLE_MARKER;
}

export function isUncertain(word: TranscriptWord, threshold = DEFAULT_FLAG_THRESHOLD): boolean {
  return word.reviewState !== 'confirmed' && word.reviewState !== 'corrected' &&
    (word.original.length === 0 || (word.confidence !== undefined && word.confidence < threshold));
}
