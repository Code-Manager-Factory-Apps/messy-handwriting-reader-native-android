import type { TranscriptDocument, TranscriptWord } from './model.ts';

export type TranscriptEdit = { document: TranscriptDocument; undo: () => TranscriptDocument };

function replaceWord(document: TranscriptDocument, wordId: string, update: (word: TranscriptWord) => TranscriptWord): TranscriptEdit {
  let previous: TranscriptWord | undefined;
  const pages = document.pages.map(page => ({ ...page, lines: page.lines.map(line => ({ ...line, words: line.words.map(word => {
    if (word.id !== wordId) return word;
    previous = word;
    return update(word);
  }) })) }));
  if (!previous) throw new Error(`Unknown transcript word: ${wordId}`);
  const next = { ...document, revision: document.revision + 1, pages };
  return { document: next, undo: () => ({ ...document, revision: document.revision + 2 }) };
}

export function correctWord(document: TranscriptDocument, wordId: string, text: string): TranscriptEdit {
  return replaceWord(document, wordId, word => ({ ...word, replacement: text, reviewState: text === word.original ? 'confirmed' : 'corrected' }));
}

export function confirmWord(document: TranscriptDocument, wordId: string): TranscriptEdit {
  return replaceWord(document, wordId, word => ({ ...word, reviewState: 'confirmed' }));
}

export function insertText(document: TranscriptDocument, pageId: string, lineId: string, afterWordId: string | undefined, text: string): TranscriptEdit {
  let inserted = false;
  const pages = document.pages.map(page => page.id !== pageId ? page : ({ ...page, lines: page.lines.map(line => {
    if (line.id !== lineId) return line;
    const word: TranscriptWord = { id: `manual-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`, original: text, replacement: text, reviewState: 'confirmed', separatorAfter: ' ' };
    const index = afterWordId ? line.words.findIndex(w => w.id === afterWordId) + 1 : 0;
    if (afterWordId && index === 0) throw new Error(`Unknown transcript word: ${afterWordId}`);
    const words = [...line.words]; words.splice(index, 0, word); inserted = true;
    return { ...line, words };
  }) }));
  if (!inserted) throw new Error(`Unknown transcript line: ${lineId}`);
  const next = { ...document, revision: document.revision + 1, pages };
  return { document: next, undo: () => ({ ...document, revision: document.revision + 2 }) };
}
