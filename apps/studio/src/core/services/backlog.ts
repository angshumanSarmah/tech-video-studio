import {
  BACKLOG_STATUSES,
  backlogKey,
  type BacklogGroupDto,
  type BacklogItemDto,
  type BacklogListResponse,
  type BacklogQuery,
  type BacklogRequesterDto,
  type BacklogStatus,
} from '@explainer-studio/shared';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Db, Executor } from '../db/client.ts';
import { missingPrimitiveRequests, referenceVideos, runs, topics } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';

/**
 * The backlog (P1D.7, Phase 1D U11): every missing-primitive request (a Director's or
 * Generator's from a run, an analyst's from a reference video), grouped by `backlogKey` so one
 * primitive asked for under different spellings is one item, ranked by how many distinct videos
 * asked (ours and references) and how many requests, so the top ones can be chosen. A status is
 * the group's: setting it sets every request of the group; a request that arrives later is open
 * and shows as new on its decided group.
 */

type BacklogRow = typeof missingPrimitiveRequests.$inferSelect;

/** Statuses in the order groups are listed: what still needs a decision first. */
const STATUS_ORDER: Readonly<Record<BacklogStatus, number>> = {
  open: 0,
  planned: 1,
  built: 2,
  rejected: 3,
};

export function listBacklog(db: Executor, query: BacklogQuery = {}): BacklogListResponse {
  const rows = db
    .select()
    .from(missingPrimitiveRequests)
    .orderBy(asc(missingPrimitiveRequests.id))
    .all();
  const groups = groupBacklog(withRequesters(db, rows));
  const counts = Object.fromEntries(
    BACKLOG_STATUSES.map((s) => [s, groups.filter((g) => g.status === s).length]),
  ) as Record<BacklogStatus, number>;
  return {
    items: query.status ? groups.filter((g) => g.status === query.status) : groups,
    counts,
  };
}

/** Sets a status on the request's whole group, in one transaction; returns the group. */
export function setBacklogStatus(db: Db, id: number, status: BacklogStatus): BacklogGroupDto {
  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(missingPrimitiveRequests)
      .where(eq(missingPrimitiveRequests.id, id))
      .get();
    if (!row) throw new NotFoundError('Backlog request', id);
    const key = backlogKey(row.name);
    const all = tx.select().from(missingPrimitiveRequests).all();
    const ids = all.filter((r) => backlogKey(r.name) === key).map((r) => r.id);
    tx.update(missingPrimitiveRequests)
      .set({ status })
      .where(inArray(missingPrimitiveRequests.id, ids))
      .run();
    const updated = tx
      .select()
      .from(missingPrimitiveRequests)
      .where(inArray(missingPrimitiveRequests.id, ids))
      .orderBy(asc(missingPrimitiveRequests.id))
      .all();
    return groupBacklog(withRequesters(tx, updated))[0]!;
  });
}

// ---------------------------------------------------------------------------------------------
// Grouping and ranking (pure)

/** Requests grouped by `backlogKey`, ranked (see `compareGroups`). */
export function groupBacklog(items: readonly BacklogItemDto[]): BacklogGroupDto[] {
  const byKey = new Map<string, BacklogItemDto[]>();
  for (const item of items) {
    const key = backlogKey(item.name);
    byKey.set(key, [...(byKey.get(key) ?? []), item]);
  }
  return [...byKey].map(([key, list]) => groupOf(key, list)).sort(compareGroups);
}

function groupOf(key: string, items: readonly BacklogItemDto[]): BacklogGroupDto {
  const decided = [...items].reverse().find((i) => i.status !== 'open');
  const videos = new Set<number>();
  const references = new Set<number>();
  for (const { requester } of items) {
    if (requester.kind === 'run') videos.add(requester.videoRunId);
    if (requester.kind === 'reference') references.add(requester.referenceId);
  }
  return {
    key,
    names: namesByUse(items),
    status: decided?.status ?? 'open',
    openRequests: decided ? items.filter((i) => i.status === 'open').length : 0,
    requests: items.length,
    videos: videos.size,
    references: references.size,
    items: [...items],
  };
}

/** Distinct names as written, most used first (ties: first seen). */
function namesByUse(items: readonly BacklogItemDto[]): string[] {
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

/**
 * Status (open, planned, built, rejected), then the distinct videos that asked (ours and
 * references together), then requests, then key (code-unit order).
 */
export function compareGroups(a: BacklogGroupDto, b: BacklogGroupDto): number {
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    b.videos + b.references - (a.videos + a.references) ||
    b.requests - a.requests ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

// ---------------------------------------------------------------------------------------------
// Who asked

function withRequesters(db: Executor, rows: readonly BacklogRow[]): BacklogItemDto[] {
  const runIds = [...new Set(rows.flatMap((r) => (r.runId === null ? [] : [r.runId])))];
  const refIds = [
    ...new Set(rows.flatMap((r) => (r.referenceVideoId === null ? [] : [r.referenceVideoId]))),
  ];
  const runInfo = new Map(
    (runIds.length === 0
      ? []
      : db
          .select({
            id: runs.id,
            parentRunId: runs.parentRunId,
            partIndex: runs.partIndex,
            partCount: runs.partCount,
            title: topics.title,
          })
          .from(runs)
          .innerJoin(topics, eq(topics.id, runs.topicId))
          .where(inArray(runs.id, runIds))
          .all()
    ).map((r) => [r.id, r]),
  );
  const refInfo = new Map(
    (refIds.length === 0
      ? []
      : db
          .select({
            id: referenceVideos.id,
            slug: referenceVideos.slug,
            title: referenceVideos.title,
          })
          .from(referenceVideos)
          .where(inArray(referenceVideos.id, refIds))
          .all()
    ).map((r) => [r.id, r]),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    requester: requesterOf(row, runInfo, refInfo),
  }));
}

function requesterOf(
  row: BacklogRow,
  runInfo: ReadonlyMap<
    number,
    {
      parentRunId: number | null;
      partIndex: number | null;
      partCount: number | null;
      title: string;
    }
  >,
  refInfo: ReadonlyMap<number, { slug: string; title: string }>,
): BacklogRequesterDto {
  const run = row.runId === null ? undefined : runInfo.get(row.runId);
  if (row.runId !== null && run) {
    const part = run.partIndex !== null ? ` (part ${run.partIndex}/${run.partCount})` : '';
    return {
      kind: 'run',
      runId: row.runId,
      videoRunId: run.parentRunId ?? row.runId,
      title: `${run.title}${part}`,
    };
  }
  const ref = row.referenceVideoId === null ? undefined : refInfo.get(row.referenceVideoId);
  if (row.referenceVideoId !== null && ref) {
    return {
      kind: 'reference',
      referenceId: row.referenceVideoId,
      slug: ref.slug,
      title: ref.title,
    };
  }
  return { kind: 'removed' };
}
