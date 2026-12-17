import { describe, expect, it } from 'vitest';
import type { GateBadge } from './report.ts';
import { beatVerdicts, overrideRefusal, verdictSentence } from './verdict.ts';

/**
 * The plain review screen's two pure rules (the simple-review plan, step 4): one sentence per
 * blocked beat, and which of them a reason may waive.
 */

const badge = (overrides: Partial<GateBadge> & Pick<GateBadge, 'code'>): GateBadge => ({
  beatId: 'b2',
  source: 'review',
  severity: 'blocking',
  owner: 'generator',
  message: '<example-problem>',
  needsPlanChange: false,
  ...overrides,
});

const REVIEW = badge({
  code: 'visual_contradicts',
  message: 'The sorted row still shows the dog. Fix: Make it exit on “removed”.',
  fix: 'Make it exit on “removed”.',
});

const CODE = badge({
  beatId: 'b3',
  source: 'code',
  code: 'text_too_small_on_screen',
  message: 'The smallest label is 14 px on screen, under the 18 px a viewer can read',
  owner: 'generator',
});

describe('verdictSentence', () => {
  it('names the beat and the problem in words, without the fix, the code or the owner', () => {
    expect(verdictSentence('b2', REVIEW)).toBe('Beat b2: The sorted row still shows the dog.');
    expect(verdictSentence('b2', REVIEW)).not.toContain('visual_contradicts');
    expect(verdictSentence('b2', REVIEW)).not.toContain('Fix:');
  });

  it('ends a check’s message as a sentence, and names the video for a finding with no beat', () => {
    expect(verdictSentence('b3', CODE)).toBe(
      'Beat b3: The smallest label is 14 px on screen, under the 18 px a viewer can read.',
    );
    expect(
      verdictSentence(null, badge({ code: 'video_over_target', message: 'It runs long.' })),
    ).toBe('The whole video: It runs long.');
  });

  it('leaves an id that already says it is a beat bare', () => {
    expect(verdictSentence('beat4', REVIEW)).toMatch(/^beat4: /);
  });
});

describe('beatVerdicts', () => {
  it('gives one verdict per blocked beat, in the video’s beat order, and leaves advisory out', () => {
    const advisory = badge({ beatId: 'b1', code: 'focus_colour_off_focus', severity: 'advisory' });
    const verdicts = beatVerdicts([REVIEW, CODE, advisory], ['b1', 'b2', 'b3', 'b4']);
    expect(verdicts.map((v) => v.beatId)).toEqual(['b2', 'b3']);
    expect(verdicts.map((v) => v.sentence)).toEqual([
      verdictSentence('b2', REVIEW),
      verdictSentence('b3', CODE),
    ]);
    // Only the review one can be waived; the check cannot.
    expect(verdicts.map((v) => v.waivable)).toEqual([true, false]);
  });

  it('puts the whole video first and an unknown beat last', () => {
    const whole = badge({ beatId: null, code: 'structure_repeated', owner: 'director' });
    const stray = badge({ beatId: 'bX', code: 'term_shown_late' });
    expect(beatVerdicts([REVIEW, stray, whole], ['b2']).map((v) => v.beatId)).toEqual([
      null,
      'b2',
      'bX',
    ]);
  });

  it('puts the worst badge of a beat first: a validity code, then any check, then judgement', () => {
    const check = badge({ code: 'claim_drops_condition', source: 'code', owner: 'scriptwriter' });
    const validity = badge({ code: 'pin_unresolved', source: 'code' });
    const [verdict] = beatVerdicts([REVIEW, check, validity], ['b2']);
    expect(verdict!.badges.map((b) => b.code)).toEqual([
      'pin_unresolved',
      'claim_drops_condition',
      'visual_contradicts',
    ]);
    expect(verdict!.badge.code).toBe('pin_unresolved');
    expect(verdict!.waivable).toBe(false);
  });

  it('keeps a beat waivable when every blocking badge on it is the review’s', () => {
    const second = badge({ code: 'above_level', owner: 'scriptwriter' });
    const [verdict] = beatVerdicts([REVIEW, second]);
    expect(verdict!.badges).toHaveLength(2);
    expect(verdict!.waivable).toBe(true);
  });
});

describe('overrideRefusal', () => {
  const review = { source: 'review' as const, problem: 'The sorted row still shows the dog.' };
  const code = { source: 'code' as const, problem: 'The smallest label is 14 px on screen.' };

  it('allows a reason when nothing blocks, or only the review’s judgement does', () => {
    expect(overrideRefusal([])).toBeNull();
    expect(overrideRefusal([review, { ...review, problem: 'Another judgement.' }])).toBeNull();
  });

  it('refuses it while a check blocks, naming what cannot be waived', () => {
    const refusal = overrideRefusal([review, code]);
    expect(refusal).toContain('One check here says');
    expect(refusal).toContain(code.problem);
    expect(refusal).toContain('Fix it first');
    // The judgement that could have been waived is not named as a reason to refuse.
    expect(refusal).not.toContain(review.problem);
  });

  it('counts several checks and names at most three, each once', () => {
    const checks = ['a.', 'b.', 'c.', 'd.'].map((problem) => ({
      source: 'code' as const,
      problem,
    }));
    const refusal = overrideRefusal([...checks, checks[0]!])!;
    expect(refusal).toContain('4 checks here say');
    expect(refusal).toContain('a. b. c. And 1 more.');
    expect(refusal).toContain('Fix them first');
  });
});
