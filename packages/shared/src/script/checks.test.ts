import { describe, expect, it } from 'vitest';
import { DirectorPlanSchema, type DirectorPlan } from '../director/plan.ts';
import { ResearchNotesSchema, type ResearchNotes } from '../research/notes.ts';
import { scriptProblems, sentences, wordBudgets } from './checks.ts';
import { gateSeverity, repairsOn } from '../checks/severity.ts';
import { repairsCodeWhenAdvisory, advisoryRepairFields } from '../curator/repair.ts';
import type { ScriptCheckContext } from './context.ts';
import { EXAMPLE_MARKERS } from './example-markers.ts';
import { headlineWords } from './screen-checks.ts';
import { ScriptwriterOutputSchema, type ScriptwriterOutput } from './output.ts';

const C = ['source-1#chunk-1'];

/** Invented notes: three numbers (one dated incident) and a glossary of two terms. */
function notes(): ResearchNotes {
  return ResearchNotesSchema.parse({
    mechanism: {
      summary: 'A queue drains at a fixed rate.',
      sourceChunkIds: C,
      steps: [{ text: 'Requests wait.', sourceChunkIds: C }],
    },
    plainSummary: 'Requests wait their turn.',
    analogies: [{ analogy: 'A ticket line.', matches: 'Order.', breaksDown: 'No tickets.' }],
    glossary: ['drain rate', 'backlog'].map((term) => ({
      term,
      plainMeaning: `What ${term} means.`,
      sourceChunkIds: C,
    })),
    facts: [
      { id: 'fact-1', statement: 'A queue absorbs bursts.', sourceChunkIds: C, confidence: 'high' },
    ],
    numbers: [
      { id: 'num-1', value: '500', unit: 'requests', context: 'burst', sourceChunkId: C[0] },
      { id: 'num-2', value: '2.5', unit: 'ms', context: 'wait', sourceChunkId: C[0] },
      {
        id: 'num-3',
        value: '2 million',
        unit: 'requests',
        context: 'flood',
        sourceChunkId: C[0],
        asOf: '9 May 2031',
      },
    ],
    tradeOffs: [],
    rejectedAlternatives: [],
    misconceptions: [],
    failureModes: [],
    hooks: [
      { situation: 'A burst of 500 requests.', sourceChunkIds: C },
      { situation: 'Each waits 2.5 ms.', sourceChunkIds: C },
    ],
    openQuestions: [],
  });
}

/** Three beats of 10, 10 and 5 s; b1 is the hook (num-1), b2 introduces "backlog". */
function plan(): DirectorPlan {
  return DirectorPlanSchema.parse({
    meta: { title: 'Why queues shed load', topicClass: 'concept', format: 'full' },
    story: {
      chapters: [{ id: 'ch1', title: 'Queues' }],
      beats: [
        { id: 'b1', chapterId: 'ch1', intent: 'A burst.', targetSec: 10, hookNumberIds: ['num-1'] },
        { id: 'b2', chapterId: 'ch1', intent: 'It waits.', targetSec: 10, newTerms: ['backlog'] },
        {
          id: 'b3',
          chapterId: 'ch1',
          intent: 'The flood.',
          targetSec: 5,
          source: '<example-publisher>, 9 May 2031',
        },
      ],
      ending: { kind: 'callback_ending', cta: 'Send this to a friend.' },
    },
  });
}

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');

/**
 * A passing script: 27, 25 and 13 words (budgets 23-31, 23-31, 11-16). b1 names the main term
 * ("queue", the topic title the video title names); b2 introduces "backlog" with a concept
 * headline and says its stat card's number.
 */
function output(): ScriptwriterOutput {
  return ScriptwriterOutputSchema.parse({
    script: [
      {
        beatId: 'b1',
        narration: `A burst of five hundred requests hits one queue. ${words(9)}. ${words(9)}.`,
      },
      {
        beatId: 'b2',
        narration: `The waiting requests form a backlog, a line of work. Each waits two point five milliseconds. ${words(9)}.`,
        headline: { text: 'Backlog = work waiting its turn', semantic: 'concept' },
        statCards: [{ value: '2.5 ms', label: 'wait per request', sourceRef: 'num-2' }],
        source: '<example-publisher> field guide',
      },
      {
        beatId: 'b3',
        narration: `Then two million requests arrive. ${words(8)}.`,
        source: '<example-publisher>, 9 May 2031',
      },
    ],
  });
}

const PAUSES = { beatGapSec: 0, landingSec: 0 };

function ctx(patch: Partial<ScriptCheckContext> = {}): ScriptCheckContext {
  return {
    plan: plan(),
    notes: notes(),
    topicTitle: 'Queues',
    level: 'beginner',
    wordsPerSec: 2.7,
    pauses: PAUSES,
    ...patch,
  };
}

function codes(out: ScriptwriterOutput, context = ctx()) {
  return scriptProblems(out, context).map((p) => `${p.code} ${p.path}`);
}

describe('wordBudgets', () => {
  it('is target seconds less pauses, times words per second, ±15%', () => {
    expect(wordBudgets(plan(), 2.7, PAUSES)[0]).toEqual({
      beatId: 'b1',
      targetSec: 10,
      narrationSec: 10,
      words: 27,
      min: 23,
      max: 31,
    });
  });

  it('takes the landing hold from every beat and the gap from all but the last', () => {
    const budgets = wordBudgets(plan(), 2, { beatGapSec: 1, landingSec: 0.5 });
    expect(budgets.map((b) => b.narrationSec)).toEqual([8.5, 8.5, 4.5]);
  });

  it('ends each part without a gap', () => {
    const p = plan();
    p.parts = [
      { part: 1, title: 'One', mainIdea: 'One.', beatIds: ['b1'], targetLengthSec: 10 },
      { part: 2, title: 'Two', mainIdea: 'Two.', beatIds: ['b2', 'b3'], targetLengthSec: 15 },
    ];
    const budgets = wordBudgets(p, 2, { beatGapSec: 1, landingSec: 0 });
    expect(budgets.map((b) => b.narrationSec)).toEqual([10, 9, 5]);
  });
});

describe('scriptProblems', () => {
  it('passes a script that keeps every rule', () => {
    expect(scriptProblems(output(), ctx())).toEqual([]);
  });

  it('flags narration over or under its budget, with the range and the count', () => {
    const out = output();
    out.script[0]!.narration += ` ${words(5)}.`;
    out.script[2]!.narration = 'Then two million requests arrive.';
    const problems = scriptProblems(out, ctx());
    expect(problems.map((p) => p.code)).toEqual([
      'narration_over_budget',
      'narration_under_budget',
    ]);
    expect(problems[0]!.message).toContain('32 words; its budget is 23-31');
  });

  it('flags narration that describes the picture (advisory)', () => {
    const out = output();
    out.script[1]!.narration = out.script[1]!.narration.replace(/\.$/, ', shown as a red bar.');
    expect(codes(out)).toEqual(['narration_describes_visuals $.script[1].narration']);
    const [problem] = scriptProblems(out, ctx());
    expect(problem!.message).toContain('"red", "bar", "shown"');
    expect(repairsOn(problem!.code)).toBe(false);
    expect(repairsOn('digits_in_narration')).toBe(true);
  });

  it("flags a stat card that drops its number's condition (run 1's hook card)", () => {
    // Run 1, b1: "1 million" / "requests per second", citing a number that needs pipelining.
    const piped = notes();
    piped.numbers[1] = {
      ...piped.numbers[1]!,
      value: '1 million',
      unit: 'requests per second',
      context:
        'Throughput a Redis instance on an average Linux system can deliver when using pipelining.',
    };
    const card = (label: string) => {
      const out = output();
      out.script[1]!.statCards = [{ value: '1 million', label, sourceRef: 'num-2' }];
      return scriptProblems(out, ctx({ notes: piped })).filter(
        (p) => p.code === 'claim_drops_condition',
      );
    };
    const [dropped] = card('requests per second');
    expect(dropped?.path).toBe('$.script[1].statCards[0]');
    expect(dropped?.message).toContain('num-2 holds only when using pipelining');
    expect(card('pipelined requests a second')).toEqual([]);
  });

  it("names a term written with alternatives by any of its forms (run 3's round trip)", () => {
    const p = plan();
    p.story.beats[1]!.newTerms = ['round trip (RTT)'];
    const termCodes = (narration: string, headline: string) => {
      const out = output();
      out.script[1]!.narration = narration;
      out.script[1]!.headline = { text: headline, semantic: 'concept' };
      return scriptProblems(out, ctx({ plan: p }))
        .filter((x) => ['new_term_missing', 'headline_not_concept'].includes(x.code))
        .map((x) => x.code);
    };
    // Run 3's naive-rtt beat, word for word.
    const said =
      'By default the service sends one GET and waits. Each command pays a round trip, an RTT: ' +
      "time there and back. That's about two hundred microseconds.";
    expect(termCodes(said, 'round trip (RTT) = time there and back')).toEqual([]);
    expect(termCodes('Each command pays an RTT. It waits.', 'RTT = time there and back')).toEqual(
      [],
    );
    expect(termCodes('Each command waits for its reply.', 'Latency = waiting')).toEqual([
      'headline_not_concept',
      'new_term_missing',
    ]);
  });

  it('flags a sentence over 20 words', () => {
    const out = output();
    out.script[1]!.narration =
      'The waiting requests form a backlog and each waits two point five milliseconds while ' +
      `${words(10)}.`;
    expect(codes(out)).toEqual(['sentence_too_long $.script[1].narration']);
  });

  it('allows one number per sentence at the beginner level only', () => {
    const out = output();
    out.script[2]!.narration = `Two million requests, then five hundred more. ${words(6)}.`;
    expect(codes(out)).toEqual(['numbers_per_sentence $.script[2].narration']);
    expect(codes(out, ctx({ level: 'intermediate' }))).toEqual([]);
  });

  it('does not count everyday one, two and three as numbers', () => {
    const out = output();
    out.script[2]!.narration = `One queue, two workers, three steps. ${words(7)}.`;
    expect(codes(out)).toEqual([]);
  });

  it('flags numbers that are not research values, spoken or written, in every text', () => {
    const out = output();
    out.script[1]!.narration = out.script[1]!.narration.replace('a line of work', 'forty deep');
    out.script[1]!.headline = { text: 'Backlog = 40% of work', semantic: 'concept' };
    out.script[1]!.tags = ['1,000 WAITING'];
    expect(codes(out)).toEqual([
      'number_not_in_notes $.script[1].narration',
      'number_not_in_notes $.script[1].headline.text',
      'number_not_in_notes $.script[1].tags[0]',
    ]);
  });

  it('matches research values by value, dates included, and skips identifiers', () => {
    const out = output();
    out.script[2]!.narration = `On the ninth, p ninety-nine hit two point five. ${words(5)}.`;
    out.script[2]!.headline = { text: '2M requests, 9 May 2031', semantic: 'problem' };
    expect(codes(out)).toEqual([]);
  });

  it('requires stat cards to cite a research number and show its value', () => {
    const out = output();
    out.script[1]!.statCards = [
      { value: '2.5 ms', label: 'wait', sourceRef: 'num-9' },
      { value: '25 ms', label: 'wait', sourceRef: 'num-2' },
    ];
    expect(codes(out)).toEqual([
      'stat_cards_per_beat $.script[1].statCards',
      'stat_card_not_a_number $.script[1].statCards[0].sourceRef',
      'stat_card_value_mismatch $.script[1].statCards[1].value',
    ]);
  });

  // The 10^6 report, section 4: a research value written as a power read as 10 and 6, so a card
  // showing it and a narration saying it both looked wrong.
  describe('a research number written as a power of ten', () => {
    const cardCodes = (narration: string, value: string) => {
      const n = notes();
      n.numbers[2] = { ...n.numbers[2]!, value: '10^6' };
      const out = output();
      out.script[2]!.narration = `${narration} ${words(8)}.`;
      out.script[2]!.statCards = [{ value, label: 'flood', sourceRef: 'num-3' }];
      return codes(out, ctx({ notes: n })).filter((c) => c.startsWith('stat_card_'));
    };

    it('takes a card that shows the power as a plain number the narration says', () => {
      expect(cardCodes('Then a million requests arrive.', '1,000,000 requests')).toEqual([]);
    });

    it('still wants the card number said in the narration', () => {
      expect(cardCodes('Then ten to the sixth requests arrive.', '1,000,000 requests')).toEqual([
        'stat_card_not_spoken $.script[2].statCards[0]',
      ]);
    });

    it('still refuses a card showing another value', () => {
      expect(cardCodes('Then a million requests arrive.', '1,600,000 requests')).toEqual([
        'stat_card_value_mismatch $.script[2].statCards[0].value',
      ]);
    });
  });

  it('requires the hook to say its numbers', () => {
    const out = output();
    out.script[0]!.narration = `A burst of requests hits one queue. ${words(10)}. ${words(10)}.`;
    expect(codes(out)).toEqual(['hook_number_missing $.script[0].narration']);
  });

  it('requires each new term in its beat and never before it', () => {
    const out = output();
    out.script[0]!.narration = out.script[0]!.narration.replace(
      'one queue',
      'one queue as a backlog',
    );
    out.script[1]!.narration = out.script[1]!.narration.replace('a backlog', 'a pile');
    expect(codes(out)).toEqual([
      'new_term_missing $.script[1].narration',
      'new_term_too_early $.script[0].narration',
    ]);
  });

  it('flags a glossary term the plan never introduces, the topic’s own name aside', () => {
    const out = output();
    // "queue" (b1) is the topic's own name and "backlog" (b2) is the plan's new term; the
    // drain rate is neither.
    expect(codes(out)).toEqual([]);
    out.script[2]!.narration = `Then two million requests pass the drain rate. ${words(6)}.`;
    expect(codes(out)).toEqual(['term_not_declared $.script[2].narration']);
    const problem = scriptProblems(out, ctx()).find((x) => x.code === 'term_not_declared');
    expect(problem?.message).toBe(
      'Beat "b3" names "drain rate", which no beat of the plan introduces. Say what it does in ' +
        'plain words instead ("What drain rate means."), or leave it out: at the beginner level ' +
        'the video names only the terms the plan introduces, each with its gloss.',
    );
    expect(codes(out, ctx({ level: 'intermediate' }))).toEqual([
      'term_not_declared $.script[2].narration',
    ]);
    expect(codes(out, ctx({ level: 'expert' }))).toEqual([]);
  });

  it('requires each stat card’s number to be said in its beat', () => {
    const out = output();
    out.script[1]!.narration = out.script[1]!.narration.replace('two point five', 'a few');
    expect(codes(out)).toEqual(['stat_card_not_spoken $.script[1].statCards[0]']);
  });

  it('allows at most four stat cards per video, reported once at the first card over', () => {
    const out = output();
    const card = (sourceRef: string, value: string) => ({ value, label: 'x', sourceRef });
    out.script[0]!.statCards = [card('num-1', '500'), card('num-1', '500')];
    out.script[1]!.statCards = [card('num-2', '2.5 ms'), card('num-2', '2.5 ms')];
    out.script[2]!.statCards = [card('num-3', '2 million')];
    out.script[0]!.source = '<example-publisher> field guide';
    expect(codes(out).filter((c) => c.startsWith('stat_cards'))).toEqual([
      'stat_cards_per_beat $.script[0].statCards',
      'stat_cards_per_beat $.script[1].statCards',
      'stat_cards_per_video $.script[2].statCards[0]',
    ]);
  });

  it('flags a tag that repeats its beat’s stat card number', () => {
    const out = output();
    // "MS" is also a word the narration never says ("milliseconds"): the two checks are separate.
    out.script[1]!.tags = ['WAIT 2.5 MS', 'BACKLOG'];
    expect(codes(out)).toEqual([
      'tag_repeats_stat_card $.script[1].tags[0]',
      'tag_not_spoken $.script[1].tags[0]',
    ]);
  });

  it('allows one tag on a beat that continues the previous board, and flags a second', () => {
    const continuing = plan();
    continuing.story.beats[2]!.continuesPrevious = true;
    const context = ctx({ plan: continuing });
    const one = output();
    one.script[2]!.tags = ['BACKLOG'];
    expect(codes(one, context).filter((c) => c.startsWith('too_many_tags'))).toEqual([]);
    const two = output();
    two.script[2]!.tags = ['BACKLOG', 'SHED LOAD'];
    expect(codes(two, context).filter((c) => c.startsWith('too_many_tags'))).toEqual([
      'too_many_tags_continuing $.script[2].tags',
    ]);
    // A beat that starts its own board keeps the usual limit.
    expect(codes(two).filter((c) => c.startsWith('too_many_tags'))).toEqual([]);
  });

  it('requires a concept headline "term = meaning" on a beat that introduces a term', () => {
    const cases = [
      undefined,
      { text: 'Backlog = work waiting its turn', semantic: 'problem' as const },
      { text: 'Backlogs grow fast', semantic: 'concept' as const },
      { text: 'Queue = work waiting', semantic: 'concept' as const },
    ];
    for (const headline of cases) {
      const out = output();
      if (headline) out.script[1]!.headline = headline;
      else delete out.script[1]!.headline;
      expect(codes(out)).toEqual(['headline_not_concept $.script[1].headline']);
    }
    const out = output();
    out.script[1]!.headline = { text: 'Backlogs = requests in line', semantic: 'concept' };
    expect(codes(out)).toEqual([]);
  });

  describe('tag_not_spoken', () => {
    it('flags a tag whose content words the beat never says, with both fixes', () => {
      const out = output();
      out.script[1]!.tags = ['Browser cache'];
      expect(codes(out)).toEqual(['tag_not_spoken $.script[1].tags[0]']);
      const [problem] = scriptProblems(out, ctx());
      expect(problem!.message).toContain('"Browser", "cache"');
      expect(problem!.message).toContain('Reword the tag');
      expect(problem!.message).toContain("say the tag's word in the narration");
      expect(problem!.message).toContain('Do not just drop the tag');
    });

    it('is advisory and never retried by the Scriptwriter, but repaired in the first round', () => {
      expect(gateSeverity('tag_not_spoken', 'beginner')).toBe('advisory');
      expect(repairsOn('tag_not_spoken')).toBe(false);
      expect(repairsCodeWhenAdvisory('tag_not_spoken')).toBe(true);
      // Both fixes are open: the tag's own words, or the narration that pays for a gloss.
      expect(advisoryRepairFields('tag_not_spoken')).toEqual(['tags', 'narration']);
    });

    it('counts a word the narration says in another form as spoken', () => {
      const out = output();
      // b2 says "The waiting requests form a backlog": case, plural and inflection all match.
      out.script[1]!.tags = ['Backlog of requests', 'Waits'];
      expect(codes(out)).toEqual([]);
    });

    it('asks nothing of grammar words or numbers, which narration never writes in digits', () => {
      const out = output();
      out.script[1]!.tags = ['Up to 500 in the backlog'];
      expect(codes(out)).toEqual([]);
      // A number is a number whatever its form: narration says "five hundred", not "500".
      out.script[0]!.tags = ['500 in one queue'];
      expect(codes(out)).toEqual([]);
    });

    it('flags only the words that are missing, tag by tag', () => {
      const out = output();
      out.script[0]!.tags = ['Burst', 'Shed load'];
      expect(codes(out)).toEqual(['tag_not_spoken $.script[0].tags[1]']);
      expect(scriptProblems(out, ctx())[0]!.message).toContain('"Shed load"');
    });

    it("is a beginner rule: an expert video may label its board in the field's words", () => {
      const out = output();
      out.script[1]!.tags = ['Browser cache'];
      for (const level of ['intermediate', 'expert'] as const) {
        expect(codes(out, ctx({ level })).filter((c) => c.startsWith('tag_not_spoken'))).toEqual(
          [],
        );
      }
    });
  });

  describe('headline_repeated', () => {
    /** Codes when b1 and b3 carry these headlines (b2 keeps its concept headline). */
    const repeated = (first: string, third: string) => {
      const out = output();
      out.script[0]!.headline = { text: first, semantic: 'problem' };
      out.script[2]!.headline = { text: third, semantic: 'problem' };
      return codes(out);
    };
    const FIRES = ['headline_repeated $.script[2].headline.text'];

    it('flags longer headlines sharing more than half the shorter one’s content words', () => {
      expect(
        repeated('Bursts fill the shared queue fast', 'A flood of bursts fills every shared queue'),
      ).toEqual(FIRES);
      expect(repeated('Bursts fill the shared queue fast', 'Floods need the network edge')).toEqual(
        [],
      );
    });

    it('flags two headlines that differ only in word order', () => {
      expect(repeated('Fail open multiplies the limit', 'The limit multiplies, fail open')).toEqual(
        FIRES,
      );
      expect(repeated('Shared store wins', 'Wins: shared store')).toEqual(FIRES);
    });

    it('flags short headlines (3 or fewer content words) only when the words are the same', () => {
      expect(repeated("'the' = one token", 'token = one text piece, one id')).toEqual([]);
      expect(repeated('Shared store wins', 'Shared store fails')).toEqual([]);
    });

    it('ignores stopwords, number words, digits and quoted example words', () => {
      expect([...headlineWords("'the' = one token")]).toEqual(['token']);
      expect([...headlineWords('Two hundred tokens in 2.5 ms')]).toEqual(['token', 'ms']);
      expect(repeated('500 requests wait', 'Two million requests wait')).toEqual(FIRES);
      expect([...headlineWords("The model's own tokenizer")]).toEqual([
        'model',
        'own',
        'tokenizer',
      ]);
    });
  });

  it('requires the main term in the first two beats at the beginner level', () => {
    const out = output();
    out.script[0]!.narration = out.script[0]!.narration.replace('one queue', 'one server');
    expect(codes(out)).toEqual(['topic_not_defined $.script[0].narration']);
    expect(codes(out, ctx({ level: 'intermediate' }))).toEqual([]);
    out.script[1]!.narration = out.script[1]!.narration.replace(
      'The waiting requests',
      'The requests in the queue',
    );
    expect(codes(out)).toEqual([]);
  });

  it('leaves the main term to the plan when a later beat introduces it', () => {
    const p = plan();
    p.story.beats[2]!.newTerms = ['flood'];
    const out = output();
    out.script[2]!.narration = `Then two million requests flood in. ${words(7)}.`;
    out.script[2]!.headline = { text: 'Flood = more than the queue holds', semantic: 'concept' };
    expect(codes(out, ctx({ plan: p, topicTitle: 'flood' }))).toEqual([]);
    expect(codes(out, ctx({ topicTitle: 'flood' }))).toEqual([
      'topic_not_defined $.script[0].narration',
    ]);
  });

  it('allows at most two distinct numbers per beat at the beginner level, dates aside', () => {
    const out = output();
    out.script[0]!.narration =
      'A burst of five hundred requests hits one queue. Each waits two point five ' +
      `milliseconds. Then two million arrive. ${words(8)}.`;
    expect(codes(out)).toEqual(['numbers_per_beat $.script[0].narration']);
    expect(codes(out, ctx({ level: 'intermediate' }))).toEqual([]);
    out.script[0]!.narration =
      'A burst of five hundred requests hits one queue. On nine May twenty thirty-one, ' +
      `two million arrived. ${words(9)}.`;
    expect(codes(out)).toEqual([]);
  });

  it('flags a bare source line, and lets a bare planned line be replaced', () => {
    const out = output();
    out.script[1]!.source = 'quotaflow';
    expect(codes(out)).toEqual(['source_label_bare $.script[1].source']);
    const p = plan();
    p.story.beats[2]!.source = 'acme.com';
    const fixed = output();
    fixed.script[2]!.source = 'Acme engineering blog, 9 May 2031';
    expect(codes(fixed, ctx({ plan: p, sourceNames: ['acme.com', 'acme'] }))).toEqual([]);
    fixed.script[2]!.source = 'acme.com';
    expect(codes(fixed, ctx({ plan: p, sourceNames: ['acme.com', 'acme'] }))).toEqual([
      'source_label_bare $.script[2].source',
    ]);
  });

  it('flags digits in narration, and leaves stat cards, tags and source lines alone', () => {
    const out = output();
    out.script[2]!.narration = `Then 2 million requests arrive (p99 rose). ${words(7)}.`;
    out.script[2]!.tags = ['2M REQUESTS'];
    expect(codes(out)).toEqual([
      'digits_in_narration $.script[2].narration',
      'digits_in_narration $.script[2].narration',
    ]);
    const [first] = scriptProblems(out, ctx());
    expect(first?.message).toBe(
      `Beat "b3"'s narration writes "2" in digits: write it as spoken (e.g. 'one point three').`,
    );
    // The base script has digits only in a stat card ("2.5 ms") and a source line.
    expect(codes(output())).toEqual([]);
  });

  describe("the plan's invented example values (step d)", () => {
    /** The plan gives the invented value to one beat; b2 by default. */
    const withValues = (values: string[], beat = 1) => {
      const p = plan();
      p.story.beats[beat]!.exampleValues = values;
      p.story.beats[beat]!.exampleNumbers = true;
      return ctx({ plan: p });
    };
    /** b2's narration, keeping what its other rules need, with the example as its last line. */
    const withKey = (keySentence = 'Say a twelve-character key picks the shard') =>
      `The waiting requests form a backlog, a line of work. Each waits two point five ` +
      `milliseconds. ${keySentence}. ${words(4)}.`;
    const UNLABELLED = 'A twelve-character key picks the shard';
    const saying = (narration: string, context = ctx(), tags?: string[]) => {
      const out = output();
      out.script[1]!.narration = narration;
      if (tags) out.script[1]!.tags = tags;
      return codes(out, context);
    };

    it('lets the beat say and write a number the plan invented for it', () => {
      expect(saying(withKey(), withValues(['a 12-character key']))).toEqual([]);
      expect(saying(withKey(), withValues(['a 12-character key']), ['12-character key'])).toEqual(
        [],
      );
    });

    it('keeps it to the beat the plan gave it to', () => {
      expect(saying(withKey(UNLABELLED), withValues(['a 12-character key'], 2))).toEqual([
        'number_not_in_notes $.script[1].narration',
      ]);
      expect(saying(withKey(UNLABELLED))).toEqual(['number_not_in_notes $.script[1].narration']);
    });

    it('still asks for the example marker and keeps it off the incident', () => {
      const context = withValues(['a 12-character key']);
      context.plan.story.beats[2]!.device = 'real_incident';
      context.plan.story.beats[2]!.factIds = ['fact-1'];
      const source = 'Quillmere Bank outage report, 9 May 2031';
      context.plan.story.beats[2]!.source = source;
      const incident = (out: ScriptwriterOutput) => ((out.script[2]!.source = source), out);
      const withIncident = (narration: string, tags?: string[]) => {
        const out = incident(output());
        out.script[1]!.narration = narration;
        if (tags) out.script[1]!.tags = tags;
        return codes(out, context);
      };
      expect(withIncident(withKey(UNLABELLED))).toEqual([
        'example_not_labelled $.script[1].narration',
      ]);
      expect(withIncident(withKey('Say Quillmere gives each row a twelve-character key'))).toEqual([
        'example_tied_to_incident $.script[1].narration',
      ]);
      expect(withIncident(withKey())).toEqual([]);
    });

    it("names the beat's own examples in the number message", () => {
      const out = output();
      out.script[1]!.narration = withKey(UNLABELLED);
      const [found] = scriptProblems(out, ctx());
      expect(found?.message).toBe(
        '"twelve" (12) is not a research number value. Say only numbers from the notes, or ' +
          "this beat's own example values, spoken or as digits; never derive one (no products, " +
          'sums or conversions), or leave the number out.',
      );
    });
  });

  describe('example_not_labelled', () => {
    /** b3 is the incident (fact-1, source 1); b2's num-2 comes from a guide (source 2). */
    const exampleCtx = () => {
      const base = notes();
      const p = plan();
      p.story.beats[2]!.device = 'real_incident';
      p.story.beats[2]!.factIds = ['fact-1'];
      p.story.beats[1]!.factIds = ['num-2'];
      p.story.beats[1]!.exampleNumbers = true;
      return ctx({
        plan: p,
        notes: {
          ...base,
          numbers: base.numbers.map((n) =>
            n.id === 'num-2' ? { ...n, sourceChunkId: 'source-2#chunk-1' } : n,
          ),
        },
      });
    };
    const narrate = (text: string) => {
      const out = output();
      out.script[1]!.narration = text;
      return codes(out, exampleCtx());
    };
    const REST = `${words(8)}. ${words(9)}.`;

    it('flags example numbers said without a marker', () => {
      expect(
        narrate(
          `The waiting requests form a backlog. Each waits two point five milliseconds. ${REST}`,
        ),
      ).toEqual(['example_not_labelled $.script[1].narration']);
    });

    it('accepts a marker in that sentence or the one before', () => {
      expect(
        narrate(
          `The waiting requests form a backlog. Say each waits two point five milliseconds. ${REST}`,
        ),
      ).toEqual([]);
      expect(
        narrate(
          `For example, picture a backlog of requests. Each waits two point five milliseconds. ${REST}`,
        ),
      ).toEqual([]);
    });

    it('leaves beats without exampleNumbers alone', () => {
      const context = exampleCtx();
      context.plan.story.beats[1]!.exampleNumbers = false;
      const out = output();
      expect(codes(out, context)).toEqual([]);
    });

    it('keeps the markers in one list', () => {
      expect(EXAMPLE_MARKERS).toEqual([
        'for example',
        'say',
        'typically',
        'a typical',
        'imagine',
        'in one',
        'picture',
      ]);
    });
  });

  describe('example_tied_to_incident', () => {
    /**
     * Invented incident: b3 tells it (fact-1, source 1), b2 says a guide's example number
     * (num-2 = 2.5, source 2). `incidentSource` is b3's source line, `incidentNarration` its
     * narration, `sourceTitle` source 1's title.
     */
    const tied = (
      exampleNarration: string,
      {
        incidentSource = '<example-publisher> outage report, 9 May 2031',
        incidentNarration = `Then two million requests arrive. ${words(8)}.`,
        sourceTitle = null as string | null,
      } = {},
    ) => {
      const base = notes();
      const p = plan();
      p.story.beats[2]!.device = 'real_incident';
      p.story.beats[2]!.factIds = ['fact-1'];
      p.story.beats[2]!.source = incidentSource;
      p.story.beats[1]!.factIds = ['num-2'];
      p.story.beats[1]!.exampleNumbers = true;
      const context = ctx({
        plan: p,
        notes: {
          ...base,
          numbers: base.numbers.map((n) =>
            n.id === 'num-2' ? { ...n, sourceChunkId: 'source-2#chunk-1' } : n,
          ),
        },
        sources: [
          { sourceId: 1, title: sourceTitle, origin: 'outage.md' },
          { sourceId: 2, title: '<example-guide> to queues', origin: 'guide.md' },
        ],
      });
      const out = output();
      out.script[1]!.narration = exampleNarration;
      out.script[2]!.narration = incidentNarration;
      out.script[2]!.source = incidentSource;
      return scriptProblems(out, context).filter((x) => x.code === 'example_tied_to_incident');
    };
    const REST = `${words(8)}. ${words(9)}.`;
    const QUILLMERE = { incidentSource: 'Quillmere Bank outage report, 9 May 2031' };

    it('flags an example number credited to the incident’s organisation', () => {
      const [found] = tied(
        `The waiting requests form a backlog. Say Quillmere's queue waits two point five milliseconds. ${REST}`,
        QUILLMERE,
      );
      expect(found).toEqual({
        path: '$.script[1].narration',
        code: 'example_tied_to_incident',
        message:
          `Beat "b2", "Say Quillmere's queue waits two point five milliseconds.": these are ` +
          "example numbers: don't credit them to Quillmere; say 'a typical setup' or 'say'.",
      });
    });

    it('checks the sentence before too, whole words in any case', () => {
      expect(
        tied(
          `The backlog sits at QUILLMERE BANK. Say each waits two point five milliseconds. ${REST}`,
          QUILLMERE,
        ),
      ).toHaveLength(1);
      // "Quillmerely" is not the name; a name two sentences back is not near the number.
      expect(
        tied(
          `Quillmere Bank has a backlog. It is quillmerely long. Say each waits two point five milliseconds. ${words(10)}.`,
          QUILLMERE,
        ),
      ).toEqual([]);
    });

    it('passes a typical setup', () => {
      expect(
        tied(
          `The waiting requests form a backlog. In a typical setup, each waits two point five milliseconds. ${words(14)}.`,
          QUILLMERE,
        ),
      ).toEqual([]);
    });

    it('takes the name from the incident source’s title and from the incident’s narration', () => {
      expect(
        tied(
          `The waiting requests form a backlog. Picture Ternwick's queue at two point five milliseconds. ${REST}`,
          { sourceTitle: 'Ternwick Cloud: storage outage review' },
        ),
      ).toHaveLength(1);
      expect(
        tied(
          `The waiting requests form a backlog. Picture Ternwick's queue at two point five milliseconds. ${REST}`,
          { incidentNarration: `Then two million requests hit Ternwick Cloud. ${words(7)}.` },
        ),
      ).toHaveLength(1);
    });

    it('does not take a sentence’s capitalised first word for a name', () => {
      expect(
        tied(
          `The waiting requests form a backlog. Say the store waits two point five milliseconds. ${REST}`,
          { incidentNarration: `Store calls slowed as two million requests arrived. ${words(5)}.` },
        ),
      ).toEqual([]);
    });
  });

  it('counts a number whose value lists several values once, per sentence and per beat', () => {
    const base = notes();
    const latencies = {
      id: 'num-4',
      value: '40, 80 and 150',
      unit: 'ms',
      context: 'latencies',
      sourceChunkId: C[0]!,
    };
    const context = ctx({ notes: { ...base, numbers: [...base.numbers, latencies] } });
    const out = output();
    out.script[2]!.narration = `Calls took forty, eighty and one hundred fifty milliseconds. ${words(5)}.`;
    expect(codes(out, context)).toEqual([]);
    // Two different research numbers in one sentence still count twice.
    out.script[2]!.narration = `Forty milliseconds, then two million requests arrive. ${words(6)}.`;
    expect(codes(out, context)).toEqual(['numbers_per_sentence $.script[2].narration']);
  });

  it('counts a "from X to Y" range as one number in a sentence', () => {
    const base = notes();
    const extra = (id: string, value: string, unit: string) => ({
      id,
      value,
      unit,
      context: 'latency',
      sourceChunkId: C[0]!,
    });
    const withRange = ctx({
      notes: {
        ...base,
        numbers: [...base.numbers, extra('num-4', '200', 'ms'), extra('num-5', '2', 'seconds')],
      },
    });
    const sentence = (text: string) => {
      const out = output();
      out.script[2]!.narration = text;
      return codes(out, withRange);
    };
    expect(
      sentence(`Calls went from two hundred milliseconds to two seconds. ${words(4)}.`),
    ).toEqual([]);
    expect(sentence(`Calls took two hundred milliseconds and two seconds. ${words(5)}.`)).toEqual([
      'numbers_per_sentence $.script[2].narration',
    ]);
    // Both ends of a range are still research values.
    expect(
      sentence(`Calls went from two hundred milliseconds to eight seconds. ${words(4)}.`),
    ).toEqual(['number_not_in_notes $.script[2].narration']);
  });

  it('keeps a planned source line word for word', () => {
    const out = output();
    out.script[2]!.source = '<example-publisher> report';
    expect(codes(out)).toEqual(['source_changed $.script[2].source']);
  });

  it('requires a source on planned-source beats and on beats with stat cards', () => {
    const out = output();
    delete out.script[1]!.source;
    delete out.script[2]!.source;
    expect(codes(out)).toEqual([
      'source_missing $.script[1].source',
      'source_missing $.script[2].source',
    ]);
  });
});

describe('helpers', () => {
  it('splits sentences at end punctuation, not inside decimals', () => {
    expect(sentences('It took 2.5 ms. Then? It stopped! Done…  Ok')).toEqual([
      'It took 2.5 ms.',
      'Then?',
      'It stopped!',
      'Done…',
      'Ok',
    ]);
  });
});
