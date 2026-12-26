import { isUncertain, wordText } from './model.ts';
import type { TranscriptDocument, TranscriptPage, TranscriptWord } from './model.ts';

export interface WordLocation { page: TranscriptPage; pageIndex: number; lineIndex: number; wordIndex: number; word: TranscriptWord }

export function getWordLocations(document: TranscriptDocument): WordLocation[] {
  return document.pages.flatMap((page, pageIndex) => page.lines.flatMap((line, lineIndex) =>
    line.words.map((word, wordIndex) => ({ page, pageIndex, lineIndex, wordIndex, word }))));
}

/** Corrected, flagged and blank counts are derived from the same words shown in the editor. */
export function getReviewCounts(document: TranscriptDocument, threshold?: number) {
  const words = getWordLocations(document).map(({ word }) => word);
  return {
    corrected: words.filter(w => w.reviewState === 'corrected').length,
    uncertain: words.filter(w => isUncertain(w, threshold)).length,
    unreadable: words.filter(w => !w.original && w.replacement === undefined).length,
  };
}

export function getTranscriptText(document: TranscriptDocument): string {
  return document.pages.map(page => page.lines.map(line => line.words.map(word =>
    wordText(word) + (word.separatorAfter ?? ' ')).join('').trimEnd()).join('\n')).join('\n\n');
}

export function findNextUncertain(document: TranscriptDocument, afterWordId?: string, threshold?: number): WordLocation | undefined {
  const locations = getWordLocations(document);
  const start = afterWordId ? Math.max(-1, locations.findIndex(x => x.word.id === afterWordId)) + 1 : 0;
  return [...locations.slice(start), ...locations.slice(0, start)].find(x => isUncertain(x.word, threshold));
}
