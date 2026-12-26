import { isUncertain, wordText } from '../transcript/model.ts';
import type { TranscriptDocument, TranscriptPage, TranscriptWord } from '../transcript/model.ts';
import { getWordLocations } from '../transcript/selectors.ts';
import { ReviewSession } from './review-session.ts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node;
};

/** Mounts an accessible review workspace into a host element. */
export function mountReview(host: HTMLElement, session: ReviewSession): () => void {
  let zoom = 1;
  const render = () => {
    host.replaceChildren();
    host.classList.add('transcript-review');
    const toolbar = el('header', 'review-toolbar');
    const counts = session.counts;
    const summary = el('p', 'review-counts', `${counts.corrected} corrected · ${counts.uncertain} uncertain · ${counts.unreadable} unreadable`);
    summary.setAttribute('aria-live', 'polite');
    toolbar.append(summary);
    const next = el('button', 'review-action', 'Next uncertain'); next.type = 'button';
    next.addEventListener('click', () => { const found = session.nextUncertain(); render(); if (found) host.querySelector<HTMLElement>(`[data-word-id="${CSS.escape(found.word.id)}"]`)?.focus(); });
    const undo = el('button', 'review-action', 'Undo'); undo.type = 'button'; undo.disabled = !session.canUndo; undo.addEventListener('click', () => { session.undo(); render(); });
    const zoomOut = el('button', 'review-action', '−'); zoomOut.type = 'button'; zoomOut.setAttribute('aria-label', 'Zoom source image out'); zoomOut.addEventListener('click', () => { zoom = Math.max(1, zoom - .25); render(); });
    const zoomIn = el('button', 'review-action', '+'); zoomIn.type = 'button'; zoomIn.setAttribute('aria-label', 'Zoom source image in'); zoomIn.addEventListener('click', () => { zoom = Math.min(3, zoom + .25); render(); });
    toolbar.append(next, undo, zoomOut, zoomIn); host.append(toolbar);
    const layout = el('div', 'review-layout');
    const sourcePane = el('section', 'review-source'); sourcePane.setAttribute('aria-label', 'Source image and selected word crop');
    updateSourcePane(sourcePane, session, zoom);
    const transcript = el('section', 'review-transcript'); transcript.setAttribute('aria-label', 'Transcript editor');
    for (const p of session.document.pages) {
      const pageSection = el('section', 'review-page'); pageSection.append(el('h2', 'review-page-title', p.title || `Page ${session.document.pages.indexOf(p) + 1}`));
      for (const line of p.lines) {
        const row = el('div', 'review-line'); row.setAttribute('aria-label', 'Transcript line');
        for (const word of line.words) row.append(makeWord(word, p, session, render, () => updateSourcePane(sourcePane, session, zoom)));
        const add = el('button', 'insert-word', '＋ Add text'); add.type = 'button'; add.setAttribute('aria-label', `Insert text at end of line ${line.id}`);
        add.addEventListener('click', () => { const value = window.prompt('Text to insert'); if (value?.trim()) { session.insert(p.id, line.id, line.words.at(-1)?.id, value.trim()); render(); } }); row.append(add); pageSection.append(row);
      }
      transcript.append(pageSection);
    }
    layout.append(sourcePane, transcript); host.append(layout);
  };
  render();
  return () => host.replaceChildren();
}

function makeWord(word: TranscriptWord, page: TranscriptPage, session: ReviewSession, render: () => void, refreshSource: () => void): HTMLElement {
  const wrap = el('span', `review-word${isUncertain(word) ? ' is-uncertain' : ''}${word.reviewState === 'corrected' ? ' is-corrected' : ''}`);
  if (isUncertain(word)) { const cue = el('span', 'uncertainty-cue', word.original ? 'Needs check' : 'Unreadable gap'); cue.setAttribute('aria-label', word.original ? 'Low confidence, needs review' : 'Unreadable blank'); wrap.append(cue); }
  const input = el('input', 'word-editor'); input.type = 'text'; input.value = wordText(word); input.setAttribute('aria-label', `Transcript word: ${wordText(word)}${isUncertain(word) ? ', uncertain' : ''}`); input.dataset.wordId = word.id;
  input.addEventListener('focus', () => { session.select(word.id); refreshSource(); });
  input.addEventListener('click', () => { session.select(word.id); refreshSource(); });
  input.addEventListener('change', () => { if (input.value !== wordText(word)) session.correct(word.id, input.value); else if (isUncertain(word)) session.confirm(word.id); render(); });
  input.addEventListener('keydown', event => { if (event.key === 'Enter') { input.blur(); } }); wrap.append(input);
  if (isUncertain(word)) { const confirm = el('button', 'confirm-word', 'Confirm'); confirm.type = 'button'; confirm.setAttribute('aria-label', `Confirm ${wordText(word)} as correct`); confirm.addEventListener('click', () => { session.confirm(word.id); render(); }); wrap.append(confirm); }
  if (word.separatorAfter) wrap.append(el('span', 'word-separator', word.separatorAfter));
  return wrap;
}

function updateSourcePane(sourcePane: HTMLElement, session: ReviewSession, zoom: number): void {
  sourcePane.replaceChildren();
  const selected = getWordLocations(session.document).find(x => x.word.id === session.selectedWordId);
  const page = selected?.page ?? session.document.pages[0];
  if (!page?.imageUrl) { sourcePane.append(el('p', 'crop-hint', 'Source image unavailable for this page.')); return; }
  const frame = el('div', 'source-image-frame');
  const source = el('img', 'review-source-image'); source.src = page.imageUrl; source.alt = page.title ? `Source image: ${page.title}` : 'Handwritten source page'; source.style.transform = `scale(${zoom})`; sourcePane.append(frame); frame.append(source);
  if (selected?.word.sourceRect) sourcePane.append(makeCrop(page, selected.word));
  else sourcePane.append(el('p', 'crop-hint', 'Select a highlighted word to inspect its source region.'));
}

function makeCrop(page: TranscriptPage, word: TranscriptWord): HTMLElement {
  const rect = word.sourceRect!; const box = el('figure', 'word-crop'); box.append(el('figcaption', undefined, 'Source region'));
  const canvas = el('canvas'); canvas.setAttribute('aria-label', 'Image crop for selected transcript word');
  const width = Math.max(1, Math.round(rect.width)); const height = Math.max(1, Math.round(rect.height)); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d'); const image = new Image(); image.onload = () => { context?.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height); }; image.src = page.imageUrl!;
  box.append(canvas); return box;
}
