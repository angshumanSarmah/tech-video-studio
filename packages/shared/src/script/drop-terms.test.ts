import { describe, expect, it } from 'vitest';
import { DirectorPlanSchema, type DirectorPlan } from '../director/plan.ts';
import { missingPlanTerms, termDropFallbacks, withoutMissingTerms } from './drop-terms.ts';
import type { BeatScriptInput } from '../spec/script.ts';

/** Three beats: b1 plans no term, b2 and b3 both plan "backlog". */
function plan(
  terms: Record<string, string[]> = { b2: ['backlog'], b3: ['backlog'] },
): DirectorPlan {
  return DirectorPlanSchema.parse({
    meta: { title: 'Why queues shed load', topicClass: 'concept', format: 'full' },
    story: {
      chapters: [{ id: 'ch1', title: 'Queues' }],
      beats: ['b1', 'b2', 'b3'].map((id) => ({
        id,
        chapterId: 'ch1',
        intent: 'A burst.',
        targetSec: 10,
        ...(terms[id] ? { newTerms: terms[id] } : {}),
      })),
      ending: { kind: 'callback_ending', cta: 'Send this to a friend.' },
    },
  });
}

const script = (narrations: Record<string, string>): BeatScriptInput[] =>
  Object.entries(narrations).map(([beatId, narration]) => ({ beatId, narration }));

const NAMES = 'The work waiting is a backlog.';
const SILENT = 'The work waits its turn.';

describe('missingPlanTerms', () => {
  it('finds nothing when every planned term is named in its beat', () => {
    const named = script({ b1: SILENT, b2: NAMES, b3: NAMES });
    expect(missingPlanTerms(plan(), named)).toEqual([]);
    expect(withoutMissingTerms(plan(), named)).toEqual(plan());
  });

  it('finds the term the beat never names, with its path in the plan', () => {
    const terms = { b2: ['backlog'] };
    const dropped = missingPlanTerms(plan(terms), script({ b1: SILENT, b2: SILENT, b3: SILENT }));
    expect(dropped).toEqual([
      { beatId: 'b2', term: 'backlog', path: '$.story.beats[1].newTerms[0]', namedIn: null },
    ]);
  });

  it('leaves a later beat that names the term, and says where it moved', () => {
    const dropped = missingPlanTerms(plan(), script({ b1: SILENT, b2: SILENT, b3: NAMES }));
    expect(dropped).toEqual([
      { beatId: 'b2', term: 'backlog', path: '$.story.beats[1].newTerms[0]', namedIn: 'b3' },
    ]);
    const next = withoutMissingTerms(plan(), script({ b1: SILENT, b2: SILENT, b3: NAMES }));
    expect(next.story.beats.map((b) => b.newTerms)).toEqual([[], [], ['backlog']]);
  });

  it("takes the term off every beat's list when no beat names it", () => {
    const silent = script({ b1: SILENT, b2: SILENT, b3: SILENT });
    expect(missingPlanTerms(plan(), silent).map((d) => d.beatId)).toEqual(['b2', 'b3']);
    expect(withoutMissingTerms(plan(), silent).story.beats.map((b) => b.newTerms)).toEqual([
      [],
      [],
      [],
    ]);
  });

  it('leaves a planned beat the script does not cover (beat coverage is a validation error)', () => {
    expect(missingPlanTerms(plan(), script({ b1: SILENT }))).toEqual([]);
  });

  it('writes one advisory fallback per drop, naming the term and where it went', () => {
    const fallbacks = termDropFallbacks(
      missingPlanTerms(plan(), script({ b1: SILENT, b2: SILENT, b3: NAMES })),
    );
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]?.code).toBe('term_dropped');
    expect(fallbacks[0]?.path).toBe('$.story.beats[1].newTerms[0]');
    expect(fallbacks[0]?.message).toContain('Beat b3 does name it');
  });
});
