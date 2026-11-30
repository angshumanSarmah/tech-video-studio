import { describe, expect, it } from 'vitest';
import { makeExport } from '#web/testing.ts';
import { exportFacts, uploadTitle } from './exports.ts';

describe('exports', () => {
  it('says a video’s part, length and cost', () => {
    expect(exportFacts(makeExport())).toBe('1:05 · $0.3512');
    expect(exportFacts(makeExport({ part: { index: 2, count: 3 }, costUsd: 1.5 }))).toBe(
      'PART 2/3 · 1:05 · $1.50',
    );
  });

  it('copies the video’s title, else its topic’s', () => {
    expect(uploadTitle(makeExport())).toBe('How an example cache answers in a millisecond');
    expect(uploadTitle(makeExport({ title: null }))).toBe('How an example cache works');
  });
});
