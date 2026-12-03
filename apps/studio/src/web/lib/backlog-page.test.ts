import { describe, expect, it } from 'vitest';
import { demandLine, requesterLinks, statusActions } from './backlog-page.ts';

describe('the backlog page', () => {
  it('says who asked, leaving out references when none did', () => {
    expect(demandLine({ videos: 2, references: 1, requests: 4 })).toBe(
      '2 videos · 1 reference · 4 requests',
    );
    expect(demandLine({ videos: 1, references: 0, requests: 1 })).toBe('1 video · 1 request');
  });

  it('links each requester once', () => {
    const run = { kind: 'run', runId: 7, videoRunId: 6, title: 'Video B (part 1/2)' } as const;
    const ref = { kind: 'reference', referenceId: 3, slug: 's', title: 'A demand map' } as const;
    expect(
      requesterLinks([
        { requester: run },
        { requester: ref },
        { requester: run },
        { requester: { kind: 'removed' } },
      ]),
    ).toEqual([
      { key: 'run-7', label: 'Run #7: Video B (part 1/2)', to: '/runs/7' },
      { key: 'ref-3', label: 'Reference: A demand map', to: '/references?ref=3' },
      { key: 'removed', label: 'A run or reference since removed', to: null },
    ]);
  });

  it('offers the next moves for each status', () => {
    expect(statusActions('open').map((a) => a.status)).toEqual(['planned', 'rejected']);
    expect(statusActions('planned').map((a) => a.status)).toEqual(['built', 'open']);
    expect(statusActions('rejected').map((a) => a.status)).toEqual(['open']);
  });
});
