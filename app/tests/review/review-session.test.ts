import assert from 'node:assert/strict';
import test from 'node:test';
import type { TranscriptDocument } from '../../src/transcript/model.ts';
import { ReviewSession } from '../../src/review/review-session.ts';
import { getTranscriptText } from '../../src/transcript/selectors.ts';

const sample: TranscriptDocument = { id: 'doc', revision: 1, pages: [{ id: 'p1', imageUrl: 'scan.png', lines: [{ id: 'l1', words: [
  { id: 'w1', original: 'Bring', confidence: .98, separatorAfter: ' ' },
  { id: 'w2', original: '', confidence: .12, sourceRect: { x: 8, y: 12, width: 20, height: 9 }, separatorAfter: ' ' },
  { id: 'w3', original: 'salt', confidence: .4, separatorAfter: '' },
] }, { id: 'l2', words: [{ id: 'w4', original: 'Mix', confidence: .95, separatorAfter: '' }] }] }] };

test('correction, confirmation, insertion and undo keep transcript and review counts aligned', () => {
  const saved: TranscriptDocument[] = [];
  const review = new ReviewSession(sample, document => saved.push(document));
  assert.equal(review.counts.uncertain, 2);
  assert.equal(review.counts.unreadable, 1);
  assert.equal(review.nextUncertain()?.word.id, 'w2');
  review.correct('w2', 'two');
  assert.equal(review.counts.corrected, 1);
  assert.equal(review.text, 'Bring two salt\nMix');
  review.confirm('w3');
  assert.equal(review.counts.corrected, 1, 'a confirmed guess is not a correction');
  review.insert('p1', 'l1', 'w2', 'cups');
  assert.equal(review.text, 'Bring two cups salt\nMix');
  assert.equal(getTranscriptText(saved.at(-1)!), review.text, 'saved callback sees the current edit');
  assert.equal(review.undo(), true);
  assert.equal(review.text, 'Bring two salt\nMix');
  assert.equal(review.undo(), true);
  assert.equal(review.text, 'Bring two salt\nMix');
  assert.equal(review.undo(), true);
  assert.equal(review.counts.unreadable, 1);
});

test('uncertainty navigation wraps and confirmed words leave the queue', () => {
  const review = new ReviewSession(sample);
  review.select('w3');
  assert.equal(review.nextUncertain()?.word.id, 'w2');
  review.confirm('w2');
  assert.equal(review.nextUncertain()?.word.id, 'w3');
});
