import { MAX_RULES_PER_AGENT } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { makeRule, makeUsageVideo } from '#web/testing.ts';
import {
  activeByScope,
  agentLoads,
  barPercent,
  isRepeated,
  moreKinds,
  repeatLine,
  repeatsOf,
  ruleSource,
  rulesByStatus,
} from './memory-page.ts';

describe('usage', () => {
  const a = makeUsageVideo({
    videoRunId: 3,
    hooks: ['puzzle/planted_question'],
    sequences: ['x>y'],
  });
  const b = makeUsageVideo({ videoRunId: 2, sequences: ['x>y'] });
  const c = makeUsageVideo({ videoRunId: 1 });

  it('finds the hooks, sequences and endings more than one video used', () => {
    expect(repeatsOf([a, b, c], 'hooks')).toEqual([
      { value: 'problem/seen_this_bug', videos: [b, c] },
    ]);
    expect(repeatsOf([a, b, c], 'sequences').map((r) => r.value)).toEqual(['x>y']);
    expect(repeatsOf([a], 'endings')).toEqual([]);
    expect(isRepeated([a, b, c], 'hooks', 'puzzle/planted_question')).toBe(false);
    expect(isRepeated([a, b, c], 'endings', 'spec_card_ending')).toBe(true);
    expect(repeatLine('hooks', [])).toBe('No hook repeats.');
    expect(repeatLine('endings', repeatsOf([a, b], 'endings'))).toContain('house ending');
  });

  it('draws bars as shares of the videos and folds the other kinds, used ones first', () => {
    expect(barPercent({ value: 'v', videos: 1 }, 3)).toBe(33);
    expect(barPercent({ value: 'v', videos: 1 }, 0)).toBe(0);
    const kinds = moreKinds({ hook: [{ value: 'h', videos: 1 }] });
    expect(kinds[0]).toBe('hook');
    expect(kinds).not.toContain('device');
  });
});

describe('rules', () => {
  const rules = [
    makeRule({ id: 1, scope: 'all' }),
    makeRule({ id: 2, scope: 'director' }),
    makeRule({ id: 3, status: 'proposed', sourceRunId: 7, sourceGate: 'scenes' }),
    makeRule({ id: 4, status: 'inactive', scope: 'curator' }),
    makeRule({ id: 5, scope: 'director' }),
  ];

  it('splits rules by status (newest first) and groups the active ones by scope', () => {
    const split = rulesByStatus(rules);
    expect(split.active.map((r) => r.id)).toEqual([5, 2, 1]);
    expect(split.proposed.map((r) => r.id)).toEqual([3]);
    expect(activeByScope(split.active).map((g) => [g.scope, g.rules.length])).toEqual([
      ['director', 2],
      ['all', 1],
    ]);
  });

  it('counts the rules reaching each agent against its cap', () => {
    const loads = agentLoads(rulesByStatus(rules).active);
    expect(loads.map((l) => [l.agent, l.rules])).toEqual([
      ['director', 3],
      ['scriptwriter', 1],
      ['generator', 1],
      ['curator', 0],
    ]);
    expect(loads[0]!.max).toBe(MAX_RULES_PER_AGENT);
  });

  it('says where a rule came from', () => {
    expect(ruleSource(rules[2]!)).toBe('From run #7 at G3');
    expect(ruleSource(rules[0]!)).toBe('Added by hand');
  });
});
