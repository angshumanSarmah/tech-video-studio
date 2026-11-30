import { describe, expect, it } from 'vitest';
import { citedChunkIds, citedChunks } from './cited.ts';
import type { ResearchInput } from './input.ts';
import { ResearchNotesSchema } from './notes.ts';

const C = (source: number, chunk: number) => `source-${source}#chunk-${chunk}`;

const notes = ResearchNotesSchema.parse({
  mechanism: {
    summary: 'An invented queue hands the oldest job to a free worker.',
    sourceChunkIds: [C(1, 1)],
    steps: [{ text: 'A worker takes the oldest job.', sourceChunkIds: [C(1, 2)] }],
  },
  plainSummary: 'Jobs wait their turn.',
  analogies: [{ analogy: 'A deli ticket', matches: 'First come.', breaksDown: 'No retries.' }],
  glossary: [{ term: 'Queue', plainMeaning: 'A waiting line.', sourceChunkIds: [C(1, 1)] }],
  facts: [
    { id: 'fact-1', statement: 'Workers poll.', sourceChunkIds: [C(2, 1)], confidence: 'high' },
  ],
  numbers: [{ id: 'num-1', value: '40', unit: 'ms', context: 'Wait', sourceChunkId: C(2, 3) }],
  tradeOffs: [],
  rejectedAlternatives: [],
  misconceptions: [],
  failureModes: [],
  hooks: [
    { situation: 'A queue backs up.', sourceChunkIds: [C(1, 1)] },
    { situation: 'A worker stalls.', sourceChunkIds: [C(9, 9)] },
  ],
  openQuestions: [],
});

const chunk = (id: string) => ({ id, text: `Text of ${id}.` });

const input = {
  sources: [
    { sourceId: 1, chunks: [chunk(C(1, 1)), chunk(C(1, 2))] },
    { sourceId: 2, chunks: [chunk(C(2, 1)), chunk(C(2, 2)), chunk(C(2, 3))] },
  ],
} as unknown as ResearchInput;

describe('cited chunks', () => {
  it('lists every chunk the notes cite once, in first-citation order', () => {
    expect(citedChunkIds(notes)).toEqual([C(1, 1), C(1, 2), C(2, 1), C(2, 3), C(9, 9)]);
  });

  it('gives each sent chunk its source and text, and leaves out one that was never sent', () => {
    expect(citedChunks(notes, input)).toEqual([
      { id: C(1, 1), sourceId: 1, text: `Text of ${C(1, 1)}.` },
      { id: C(1, 2), sourceId: 1, text: `Text of ${C(1, 2)}.` },
      { id: C(2, 1), sourceId: 2, text: `Text of ${C(2, 1)}.` },
      { id: C(2, 3), sourceId: 2, text: `Text of ${C(2, 3)}.` },
    ]);
  });
});
