import type { TranscriptDocument } from '../transcript/model.ts';
import { confirmWord, correctWord, insertText } from '../transcript/operations.ts';
import type { TranscriptEdit } from '../transcript/operations.ts';
import { findNextUncertain, getReviewCounts, getTranscriptText } from '../transcript/selectors.ts';
import type { WordLocation } from '../transcript/selectors.ts';

export class ReviewSession {
  private history: TranscriptDocument[] = [];
  private current: TranscriptDocument;
  private readonly onChange?: (document: TranscriptDocument) => void;
  selectedWordId?: string;
  constructor(document: TranscriptDocument, onChange?: (document: TranscriptDocument) => void) { this.current = document; this.onChange = onChange; }
  get document() { return this.current; }
  get canUndo() { return this.history.length > 0; }
  get counts() { return getReviewCounts(this.current); }
  get text() { return getTranscriptText(this.current); }
  select(wordId: string) { this.selectedWordId = wordId; }
  nextUncertain(): WordLocation | undefined {
    const next = findNextUncertain(this.current, this.selectedWordId);
    if (next) this.selectedWordId = next.word.id;
    return next;
  }
  correct(wordId: string, text: string) { this.apply(correctWord(this.current, wordId, text)); }
  confirm(wordId: string) { this.apply(confirmWord(this.current, wordId)); }
  insert(pageId: string, lineId: string, afterWordId: string | undefined, text: string) { this.apply(insertText(this.current, pageId, lineId, afterWordId, text)); }
  undo() { const previous = this.history.pop(); if (!previous) return false; this.current = previous; this.onChange?.(this.current); return true; }
  private apply(edit: TranscriptEdit) { this.history.push(this.current); this.current = edit.document; this.onChange?.(this.current); }
}
