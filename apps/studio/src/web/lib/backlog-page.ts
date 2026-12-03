import type {
  BacklogGroupDto,
  BacklogItemDto,
  BacklogRequesterDto,
  BacklogStatus,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the Backlog page (P1D.7, Phase 1D U11): who asked for a group, in words, its
 * requesters once each with where they link, and which status moves a group may take.
 */

/** "2 videos · 1 reference · 4 requests", leaving out what is zero (videos always shown). */
export function demandLine(
  group: Pick<BacklogGroupDto, 'videos' | 'references' | 'requests'>,
): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return [
    plural(group.videos, 'video'),
    ...(group.references ? [plural(group.references, 'reference')] : []),
    plural(group.requests, 'request'),
  ].join(' · ');
}

export interface RequesterLink {
  readonly key: string;
  readonly label: string;
  /** Where it opens in the app, or null (a removed run or reference). */
  readonly to: string | null;
}

/** Each requester once (a run, a reference), in the order they asked. */
export function requesterLinks(
  items: readonly Pick<BacklogItemDto, 'requester'>[],
): RequesterLink[] {
  const seen = new Map<string, RequesterLink>();
  for (const { requester } of items) {
    const link = linkOf(requester);
    if (!seen.has(link.key)) seen.set(link.key, link);
  }
  return [...seen.values()];
}

function linkOf(requester: BacklogRequesterDto): RequesterLink {
  if (requester.kind === 'run') {
    return {
      key: `run-${requester.runId}`,
      label: `Run #${requester.runId}: ${requester.title}`,
      to: `/runs/${requester.runId}`,
    };
  }
  if (requester.kind === 'reference') {
    return {
      key: `ref-${requester.referenceId}`,
      label: `Reference: ${requester.title}`,
      to: `/references?ref=${requester.referenceId}`,
    };
  }
  return { key: 'removed', label: 'A run or reference since removed', to: null };
}

export interface StatusAction {
  readonly status: BacklogStatus;
  readonly label: string;
}

const ACTIONS: Readonly<Record<BacklogStatus, readonly StatusAction[]>> = {
  open: [
    { status: 'planned', label: 'Plan' },
    { status: 'rejected', label: 'Reject' },
  ],
  planned: [
    { status: 'built', label: 'Mark built' },
    { status: 'open', label: 'Reopen' },
  ],
  built: [{ status: 'open', label: 'Reopen' }],
  rejected: [{ status: 'open', label: 'Reopen' }],
};

/** The moves a group in this status offers. */
export const statusActions = (status: BacklogStatus): readonly StatusAction[] => ACTIONS[status];

/** The filter's tabs: every group, then each status. */
export const BACKLOG_FILTERS = ['all', 'open', 'planned', 'built', 'rejected'] as const;
export type BacklogFilter = (typeof BACKLOG_FILTERS)[number];
