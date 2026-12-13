import {
  VideoSpecShapeSchema,
  type ExplanationLevel,
  type VideoSpec,
} from '@explainer-studio/shared';
import type { BoardText } from '@explainer-studio/renderer/catalog';
import { describe, expect, it } from 'vitest';
import { beginnerClarity, type ClarityContext } from './clarity.ts';

const GLOSSARY = [
  { term: 'token bucket', plainMeaning: 'A refilling allowance.' },
  { term: 'rate limiter', plainMeaning: 'A cap on requests.' },
  { term: 'backpressure', plainMeaning: 'Slowing the caller down.' },
];

interface BeatInput {
  readonly id: string;
  readonly narration: string;
  readonly newTerms?: readonly string[];
  readonly tags?: readonly string[];
  readonly exampleNumbers?: boolean;
}

/** A spec with the beats and script the test needs, and nothing else of interest. */
function spec(beats: readonly BeatInput[], story: Record<string, unknown> = {}): VideoSpec {
  return VideoSpecShapeSchema.parse({
    schemaVersion: 1,
    meta: {
      id: 'rate-limiter',
      series: 'system-design',
      title: 'How a rate limiter works',
      topicClass: 'concept',
      targetLengthSec: 45,
    },
    story: {
      devices: ['failure_before_fix'],
      chapters: [{ id: 'c1', title: 'The cap' }],
      beats: beats.map((beat) => ({
        id: beat.id,
        chapterId: 'c1',
        intent: `What ${beat.id} shows`,
        targetSec: 15,
        ...(beat.newTerms ? { newTerms: [...beat.newTerms] } : {}),
        ...(beat.exampleNumbers ? { exampleNumbers: true } : {}),
      })),
      ending: { kind: 'callback_ending', cta: 'Share it with your on-call' },
      ...story,
    },
    script: beats.map((beat) => ({
      beatId: beat.id,
      narration: beat.narration,
      ...(beat.tags ? { tags: [...beat.tags] } : {}),
    })),
  });
}

function board(beatId: string, over: Partial<BoardText> = {}): BoardText {
  return {
    beatId,
    texts: 2,
    placeholders: [],
    mentionsExample: false,
    showsExample: false,
    standIn: false,
    ...over,
  };
}

function context(over: Partial<ClarityContext> = {}): ClarityContext {
  return {
    glossary: GLOSSARY,
    topicTitle: 'How a rate limiter works',
    level: 'beginner',
    boards: [],
    exampleLiterals: [],
    ...over,
  };
}

describe('beginnerClarity: terms', () => {
  const measured = beginnerClarity(
    spec([
      { id: 'b1', narration: 'Each client gets a token bucket.', newTerms: ['token bucket'] },
      { id: 'b2', narration: 'The server answers with backpressure instead.' },
    ]),
    context(),
  );

  it('counts the terms the beats introduce against the level budget', () => {
    expect(measured.termsIntroduced).toEqual(['token bucket']);
    expect(measured.termLimit).toBe(4);
  });

  it("names a term the narration says that no beat introduces, with the beat's id", () => {
    expect(measured.termsNotDeclared).toEqual(['backpressure (b2)']);
  });

  it("leaves the topic's own name out: the video is about it", () => {
    const own = beginnerClarity(
      spec([{ id: 'b1', narration: 'A rate limiter caps requests.' }]),
      context(),
    );
    expect(own.termsIntroduced).toEqual([]);
    expect(own.termsNotDeclared).toEqual([]);
  });

  it('measures no undeclared term at the expert level, which has no budget', () => {
    const expert = beginnerClarity(
      spec([{ id: 'b1', narration: 'The server answers with backpressure.' }]),
      context({ level: 'expert' as ExplanationLevel }),
    );
    expect(expert.termLimit).toBeNull();
    expect(expert.termsNotDeclared).toEqual([]);
  });
});

describe('beginnerClarity: the ending card', () => {
  it('names a glossary term the card shows that the video never introduced', () => {
    const measured = beginnerClarity(
      spec([{ id: 'b1', narration: 'Each client gets a bucket.' }], {
        ending: {
          kind: 'spec_card_ending',
          cta: 'Share it with your on-call',
          specCard: {
            lines: ['Cap per client', 'Backpressure on refusal', 'Retry after a second'],
          },
        },
      }),
      context(),
    );
    expect(measured.endingCardTerms).toEqual(['backpressure']);
  });

  it('leaves an introduced term and the topic its own name', () => {
    const measured = beginnerClarity(
      spec(
        [{ id: 'b1', narration: 'Each client gets a token bucket.', newTerms: ['token bucket'] }],
        {
          ending: {
            kind: 'spec_card_ending',
            cta: 'A rate limiter in three lines',
            specCard: {
              lines: ['Token bucket per client', 'Refill each second', 'Refuse the rest'],
            },
          },
        },
      ),
      context(),
    );
    expect(measured.endingCardTerms).toEqual([]);
  });
});

describe('beginnerClarity: tags', () => {
  it('names a tag with a word the beat never says, and the words missing', () => {
    const measured = beginnerClarity(
      spec([
        { id: 'b1', narration: 'The bucket refills every second.', tags: ['Refills per second'] },
        { id: 'b2', narration: 'The limiter lets everything through.', tags: ['Fail open'] },
      ]),
      context(),
    );
    expect(measured.tagsNotSpoken).toEqual(['b2: "Fail open" (Fail, open)']);
  });

  it('leaves grammar words alone: a tag is unsaid only when a term of it is', () => {
    const measured = beginnerClarity(
      spec([
        { id: 'b1', narration: 'The link between the two sites fails.', tags: ['Link down'] },
        { id: 'b2', narration: 'Every request waits in line.', tags: ['All requests queued'] },
      ]),
      context(),
    );
    expect(measured.tagsNotSpoken).toEqual(['b2: "All requests queued" (queued)']);
  });

  it('leaves a number alone: narration carries no digits, so it is said as words', () => {
    const measured = beginnerClarity(
      spec([{ id: 'b1', narration: 'The server answers four twenty-nine.', tags: ['429'] }]),
      context(),
    );
    expect(measured.tagsNotSpoken).toEqual([]);
  });

  it('counts a plural or a differently cased word as spoken', () => {
    const measured = beginnerClarity(
      spec([{ id: 'b1', narration: 'The bucket holds ten token.', tags: ['BUCKET tokens'] }]),
      context(),
    );
    expect(measured.tagsNotSpoken).toEqual([]);
  });
});

describe('beginnerClarity: a concrete example', () => {
  const beats = [{ id: 'b1', narration: 'A shop sells five hundred seats.' }];

  it("counts the boards drawing the plan's example literals when it marks any", () => {
    const measured = beginnerClarity(
      spec(beats),
      context({
        exampleLiterals: ['500 seats'],
        boards: [board('b1', { showsExample: true, mentionsExample: false }), board('b2')],
      }),
    );
    expect(measured.exampleSource).toBe('exampleValues');
    expect(measured.boardsShowingExample).toBe(1);
    expect(measured.boards).toBe(2);
  });

  it('falls back to the running-example proxy while no beat marks literals', () => {
    const measured = beginnerClarity(
      spec(beats),
      context({
        boards: [board('b1', { mentionsExample: true, showsExample: false }), board('b2')],
      }),
    );
    expect(measured.exampleSource).toBe('mentionsExample');
    expect(measured.boardsShowingExample).toBe(1);
  });

  it('lists the beats the plan marks as showing example numbers', () => {
    const measured = beginnerClarity(
      spec([
        { id: 'b1', narration: 'A shop sells seats.' },
        { id: 'b2', narration: 'Say the cap is ten a second.', exampleNumbers: true },
      ]),
      context(),
    );
    expect(measured.exampleNumberBeats).toEqual(['b2']);
  });
});
