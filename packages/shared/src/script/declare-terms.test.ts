import { describe, expect, it } from 'vitest';
import { DirectorPlanSchema, type DirectorPlan } from '../director/plan.ts';
import type { BeatScriptInput } from '../spec/script.ts';
import {
  termDeclareFallbacks,
  undeclaredScriptTerms,
  withDeclaredTerms,
  type DeclareTermsContext,
} from './declare-terms.ts';

/**
 * A four-beat plan on queues: the title names "queues" (the topic's own name, free), and each
 * beat may introduce terms. Its prose names no glossary term beyond the topic's.
 */
function plan(terms: Record<string, string[]> = {}): DirectorPlan {
  return DirectorPlanSchema.parse({
    meta: { title: 'Why queues shed load', topicClass: 'concept', format: 'full' },
    story: {
      chapters: [{ id: 'ch1', title: 'Queues' }],
      beats: ['b1', 'b2', 'b3', 'b4'].map((id) => ({
        id,
        chapterId: 'ch1',
        intent: 'A burst arrives.',
        targetSec: 10,
        ...(terms[id] ? { newTerms: terms[id] } : {}),
      })),
      ending: { kind: 'callback_ending', cta: 'Send this to a friend.' },
    },
  });
}

const script = (narrations: Record<string, string>): BeatScriptInput[] =>
  Object.entries(narrations).map(([beatId, narration]) => ({ beatId, narration }));

const GLOSSARY = [
  { term: 'queues', plainMeaning: 'A line of waiting work.' },
  { term: 'backlog', plainMeaning: 'The work still waiting.' },
  { term: 'dead-letter queue', plainMeaning: 'Where work nobody can handle is parked.' },
  { term: 'back pressure', plainMeaning: 'Slowing the sender down.' },
  { term: 'at-least-once delivery', plainMeaning: 'Every message arrives, some twice.' },
  { term: 'consumer lag', plainMeaning: 'How far behind the readers are.' },
];

const ctx = (level: DeclareTermsContext['level'] = 'beginner'): DeclareTermsContext => ({
  glossary: GLOSSARY,
  topicTitle: 'Why queues shed load',
  level,
});

describe('undeclaredScriptTerms', () => {
  it('finds nothing when the narration names only declared terms and the topic’s own name', () => {
    const named = script({
      b1: 'Queues hold the work.',
      b2: 'The backlog grows.',
      b3: 'Nothing new here.',
      b4: 'It settles.',
    });
    expect(undeclaredScriptTerms(plan({ b2: ['backlog'] }), named, ctx())).toEqual([]);
    expect(withDeclaredTerms(plan({ b2: ['backlog'] }), named, ctx())).toEqual(
      plan({ b2: ['backlog'] }),
    );
  });

  it('declares each term on the beat that first names it while the budget has room', () => {
    const named = script({
      b1: 'Back pressure slows the sender.',
      b2: 'The dead-letter queue parks it.',
      b3: 'Back pressure again, and consumer lag.',
      b4: 'It settles.',
    });
    const found = undeclaredScriptTerms(plan({ b2: ['backlog'] }), named, ctx());
    expect(found.map((d) => [d.beatId, d.term, d.declared])).toEqual([
      ['b1', 'back pressure', true],
      ['b2', 'dead-letter queue', true],
      ['b3', 'consumer lag', true],
    ]);
    expect(found[0]?.path).toBe('$.story.beats[0].newTerms[0]');
    const declared = withDeclaredTerms(plan({ b2: ['backlog'] }), named, ctx());
    expect(declared.story.beats.map((b) => b.newTerms)).toEqual([
      ['back pressure'],
      ['backlog', 'dead-letter queue'],
      ['consumer lag'],
      [],
    ]);
    // Idempotent: the declared plan has nothing left to settle.
    expect(undeclaredScriptTerms(declared, named, ctx())).toEqual([]);
    expect(withDeclaredTerms(declared, named, ctx())).toBe(declared);
  });

  it('leaves the term over budget once the video names its four terms, and says so', () => {
    const terms = { b1: ['backlog'], b2: ['dead-letter queue'], b3: ['at-least-once delivery'] };
    const named = script({
      b1: 'The backlog grows.',
      b2: 'The dead-letter queue parks it.',
      b3: 'At-least-once delivery sends it twice.',
      b4: 'Back pressure slows the sender, and consumer lag grows.',
    });
    const found = undeclaredScriptTerms(plan(terms), named, ctx());
    expect(found.map((d) => [d.term, d.declared])).toEqual([
      ['back pressure', true],
      ['consumer lag', false],
    ]);
    expect(withDeclaredTerms(plan(terms), named, ctx()).story.beats.map((b) => b.newTerms)).toEqual(
      [['backlog'], ['dead-letter queue'], ['at-least-once delivery'], ['back pressure']],
    );
    const fallbacks = termDeclareFallbacks(found);
    expect(fallbacks.map((f) => f.code)).toEqual(['term_declared', 'term_over_budget']);
    expect(fallbacks[0]?.path).toBe('$.story.beats[3].newTerms[0]');
    expect(fallbacks[0]?.message).toContain('code introduced it on that beat');
    expect(fallbacks[1]?.path).toBe('$.script[3].narration');
    expect(fallbacks[1]?.message).toContain('already names its 4 terms');
    expect(fallbacks[1]?.message).toContain('How far behind the readers are.');
  });

  it("counts a term the plan's prose leans on, so the script's own term may not fit", () => {
    const leaning = plan({ b1: ['backlog'], b2: ['dead-letter queue'] });
    const prose: DirectorPlan = {
      ...leaning,
      story: { ...leaning.story, runningExample: 'A burst with no back pressure.' },
    };
    const named = script({
      b1: 'The backlog grows.',
      b2: 'The dead-letter queue parks it.',
      b3: 'Consumer lag grows.',
      b4: 'At-least-once delivery sends it twice.',
    });
    // backlog + dead-letter queue + back pressure (prose) = 3 spent, so only one more fits.
    expect(undeclaredScriptTerms(prose, named, ctx()).map((d) => [d.term, d.declared])).toEqual([
      ['consumer lag', true],
      ['at-least-once delivery', false],
    ]);
  });

  it('raises the limit at the intermediate level and settles nothing at expert', () => {
    const named = script({
      b1: 'Back pressure slows the sender.',
      b2: 'The dead-letter queue parks it.',
      b3: 'Consumer lag grows.',
      b4: 'At-least-once delivery sends it twice, and the backlog grows.',
    });
    expect(
      undeclaredScriptTerms(plan({ b1: ['backlog'] }), named, ctx('intermediate')).map(
        (d) => d.declared,
      ),
    ).toEqual([true, true, true, true]);
    expect(undeclaredScriptTerms(plan({ b1: ['backlog'] }), named, ctx('expert'))).toEqual([]);
  });

  it('leaves a beat the plan does not have (beat coverage is a validation error)', () => {
    const named = script({ b9: 'Back pressure slows the sender.' });
    expect(undeclaredScriptTerms(plan(), named, ctx())).toEqual([]);
  });
});
