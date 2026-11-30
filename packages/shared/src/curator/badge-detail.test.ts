import { describe, expect, it } from 'vitest';
import { badgeProblem, reviewBadgeMessage, withReviewDetail } from './badge-detail.ts';
import { regenerateAgents, regenerateRunsLine } from './regenerate-agents.ts';
import type { GateBadge } from './report.ts';
import type { CuratorIssue } from './review.ts';

const issue: CuratorIssue = {
  beatId: 'b2',
  category: 'label_on_wrong_element',
  severity: 'blocking',
  owner: 'generator',
  fields: ['board'],
  evidence: [
    { kind: 'label', elementId: 'tag-1', quote: '<example-tag>' },
    { kind: 'label', elementId: 'card-1', quote: '<example-card>' },
  ],
  problem: 'The tag sits on the wrong card.',
  fix: 'Pin the tag to the other card.',
};

const reviewBadge: GateBadge = {
  beatId: 'b2',
  source: 'review',
  code: 'label_on_wrong_element',
  severity: 'blocking',
  owner: 'generator',
  message: reviewBadgeMessage(issue),
  needsPlanChange: false,
};

const codeBadge: GateBadge = {
  ...reviewBadge,
  source: 'code',
  code: 'focus_missing',
  message: 'No focus.',
};

describe('withReviewDetail', () => {
  it('gives a review badge its issue’s evidence and fix; code badges stay as they are', () => {
    const [review, code] = withReviewDetail([reviewBadge, codeBadge], [issue]);
    expect(review).toEqual({ ...reviewBadge, evidence: issue.evidence, fix: issue.fix });
    expect(code).toBe(codeBadge);
  });

  it('needs the same beat, category and line', () => {
    for (const other of [
      { ...issue, beatId: 'b3' },
      { ...issue, category: 'above_level' as const },
      { ...issue, fix: 'Something else.' },
    ]) {
      expect(withReviewDetail([reviewBadge], [other])).toEqual([reviewBadge]);
    }
  });
});

describe('badgeProblem', () => {
  it('drops the fix the line ends with once the badge carries it', () => {
    expect(badgeProblem(reviewBadge)).toBe(reviewBadge.message);
    expect(badgeProblem({ ...reviewBadge, fix: issue.fix })).toBe(issue.problem);
    expect(badgeProblem(codeBadge)).toBe('No focus.');
  });
});

describe('regenerateAgents', () => {
  it('calls only the agents owning the fields, then the Curator', () => {
    expect(regenerateAgents(['board'])).toEqual(['the Generator', 'a Curator review of the beat']);
    expect(regenerateAgents(['headline', 'narration', 'board'])).toEqual([
      'the Scriptwriter',
      'the Generator',
      'a Curator review of the beat',
    ]);
    expect(regenerateRunsLine('b2', ['narration'])).toBe(
      'Regenerating b2 (narration): runs the Scriptwriter, then a Curator review of the beat.',
    );
  });
});
