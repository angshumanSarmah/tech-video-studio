import { describe, expect, it } from 'vitest';
import { makeExport } from '#web/testing.ts';
import { exportFacts, srtToVtt, uploadTitle } from './exports.ts';

describe('exports', () => {
  it('says a video’s part, length and cost', () => {
    expect(exportFacts(makeExport())).toBe('1:04 · $0.3512');
    expect(exportFacts(makeExport({ part: { index: 2, count: 3 }, costUsd: 1.5 }))).toBe(
      'PART 2/3 · 1:04 · $1.50',
    );
  });

  it('copies the video’s title, else its topic’s', () => {
    expect(uploadTitle(makeExport())).toBe('How an example cache answers in a millisecond');
    expect(uploadTitle(makeExport({ title: null }))).toBe('How an example cache works');
  });

  it('turns the SRT into WebVTT for the player', () => {
    const srt =
      '\uFEFF1\r\n00:00:00,000 --> 00:00:01,250\r\nA token is\r\n\r\n2\r\n00:01:02,500 --> 00:01:03,040\r\nnot a word, 1,000\r\n';
    expect(srtToVtt(srt)).toBe(
      'WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.250\nA token is\n\n2\n00:01:02.500 --> 00:01:03.040\nnot a word, 1,000\n',
    );
  });
});
