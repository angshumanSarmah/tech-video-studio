import { describe, expect, it } from 'vitest';
import { researchNotesProblems, type CitableChunk } from './checks.ts';
import { dropUnverifiedNumbers, settleResearchNotes } from './drop-numbers.ts';
import { researchGateFindings } from './gate.ts';
import { ResearchNotesSchema, type ResearchNotes } from './notes.ts';

const C1 = 'source-1#chunk-1';
const C2 = 'source-1#chunk-2';

/** Invented chunk text. */
const CHUNKS: CitableChunk[] = [
  { id: C1, text: 'The journal is flushed before a page is written. A segment holds 16 pages.' },
  { id: C2, text: 'A checkpoint runs once the journal reaches about 8 MB.' },
];

const fact = (n: number) => ({
  id: `fact-${n}`,
  statement: 'The journal is flushed before a page is written.',
  sourceChunkIds: [C1],
  confidence: 'high' as const,
});

function notes(patch: Partial<ResearchNotes> = {}): ResearchNotes {
  return ResearchNotesSchema.parse({
    mechanism: {
      summary: 'Log first, then the page.',
      sourceChunkIds: [C1],
      steps: [{ text: 'Flush the journal first.', sourceChunkIds: [C1] }],
    },
    plainSummary: 'Write down the change before making it.',
    analogies: [{ analogy: 'A ledger', matches: 'Written first.', breaksDown: 'No pages.' }],
    glossary: [{ term: 'Journal', plainMeaning: 'The log.', sourceChunkIds: [C1] }],
    facts: [1, 2, 3, 4, 5, 6].map(fact),
    numbers: [
      { id: 'num-1', value: '16', unit: 'pages', context: 'Segment size', sourceChunkId: C1 },
      // Misattributed: C2 states it, the note cites C1.
      { id: 'num-2', value: '8', unit: 'MB', context: 'Checkpoint size', sourceChunkId: C1 },
    ],
    tradeOffs: [],
    rejectedAlternatives: [],
    misconceptions: [],
    failureModes: [],
    hooks: [
      { situation: 'A crash mid-write.', sourceChunkIds: [C1] },
      { situation: 'A page half written.', sourceChunkIds: [C1] },
    ],
    openQuestions: [
      {
        question: 'Which checkpoint size is right?',
        reason: 'disagreement',
        sourceChunkIds: [C1, C2],
        numberIds: ['num-1', 'num-2'],
      },
    ],
    ...patch,
  });
}

describe('dropUnverifiedNumbers', () => {
  it('drops each number its cited chunk does not state, and its id where the notes name it', () => {
    const { notes: settled, dropped } = dropUnverifiedNumbers(notes(), CHUNKS);
    const out = settled as ResearchNotes;
    expect(out.numbers.map((n) => n.id)).toEqual(['num-1']);
    expect(out.openQuestions[0]!.numberIds).toEqual(['num-1']);
    expect(researchNotesProblems(out, CHUNKS)).toEqual([]);
    expect(dropped).toEqual([
      {
        id: 'num-2',
        value: '8',
        unit: 'MB',
        sourceChunkId: C1,
        statedIn: [C2],
        paths: ['$.numbers[1]', '$.openQuestions[0].numberIds[1]'],
      },
    ]);
  });

  it.each([null, 'notes', [], { numbers: 'none' }])(
    'returns anything else unchanged: %j',
    (value) => {
      expect(dropUnverifiedNumbers(value, CHUNKS)).toEqual({ notes: value, dropped: [] });
    },
  );

  it('leaves notes whose numbers are all stated as they were', () => {
    const clean = notes({ numbers: [notes().numbers[0]!], openQuestions: [] });
    expect(dropUnverifiedNumbers(clean, CHUNKS)).toEqual({ notes: clean, dropped: [] });
  });
});

describe('settleResearchNotes', () => {
  it('records each drop as a number_dropped fallback naming the chunk that states the value', () => {
    const { fallbacks } = settleResearchNotes(notes(), CHUNKS);
    expect(fallbacks).toEqual([
      { code: 'number_dropped', path: '$.numbers', message: expect.any(String) as string },
    ]);
    expect(fallbacks[0]!.message).toBe(
      'num-2 ("8" MB) was dropped: its cited chunk source-1#chunk-1 does not state it, and the ' +
        "Researcher's repairs did not fix it. It is also gone from the disagreement that named " +
        'it. source-1#chunk-2 states that value: if the video needs it, add it back by editing ' +
        'the notes with that citation.',
    );
  });

  it('still lets the thin-research rule block: dropping the only number leaves none', () => {
    const only = notes({ numbers: [notes().numbers[1]!], openQuestions: [] });
    const { notes: settled } = settleResearchNotes(only, CHUNKS);
    const gate = researchGateFindings(settled, [], { disagreementBlocks: 'numbers' });
    expect(settled.numbers).toEqual([]);
    expect(gate.blocking.map((i) => i.code)).toContain('research_no_numbers');
  });
});
