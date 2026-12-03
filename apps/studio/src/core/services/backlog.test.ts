import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordMissingPrimitives, syncReferenceBacklog } from '../db/repositories/backlog.ts';
import { insertReference } from '../db/repositories/references.ts';
import { createRun, type Run } from '../db/repositories/runs.ts';
import { listSeries } from '../db/repositories/series.ts';
import { createTopic } from '../db/repositories/topics.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '../db/testing.ts';
import { NotFoundError } from '../errors.ts';
import { noSeedReferences } from './references-testing.ts';
import { listBacklog, setBacklogStatus } from './backlog.ts';

let t: TestDb;
beforeEach(() => {
  t = createTestDb(noSeedReferences());
});
afterEach(() => t.cleanup());

function run(title: string, part?: { parentRunId: number; index: number; count: number }): Run {
  return createRun(t.db, {
    app: TEST_APP_SETTINGS,
    topicId: createTopic(t.db, { title }).id,
    seriesId: listSeries(t.db)[0]!.id,
    ...(part ? { part } : {}),
  });
}

const ask = (r: Run, ...names: string[]) =>
  recordMissingPrimitives(
    t.db,
    r.id,
    names.map((name) => ({ name, description: `<${name}>`, fallbackUsed: 'node_card' })),
  );

function reference(slug: string, ...names: string[]): number {
  const row = insertReference(t.db, {
    slug,
    title: `<${slug}>`,
    origin: 'pasted',
    status: 'ready',
    breakdownPath: `references/${slug}/breakdown.md`,
    attachments: [],
  });
  syncReferenceBacklog(
    t.db,
    row.id,
    names.map((name) => ({ name, description: `<${name}>` })),
  );
  return row.id;
}

/** Run A asks for a ring buffer; video B (two parts) asks twice; a reference once. */
function seedBacklog() {
  const a = run('Run A');
  const parent = run('Video B');
  const part1 = run('Video B', { parentRunId: parent.id, index: 1, count: 2 });
  const part2 = run('Video B', { parentRunId: parent.id, index: 2, count: 2 });
  ask(a, 'Ring buffer', 'Lonely widget');
  ask(part1, 'ring_buffers');
  ask(part2, 'ring-buffer');
  const ref1 = reference('ref-one', 'ring_buffer', 'flashback_cut');
  const ref2 = reference('ref-two', 'flashback_cut');
  return { a, parent, ref1, ref2 };
}

describe('the backlog', () => {
  it('groups requests by normalised name and ranks by distinct videos, then requests', () => {
    const { a, parent, ref1 } = seedBacklog();
    const { items, counts } = listBacklog(t.db);
    expect(items.map((g) => [g.key, g.videos, g.references, g.requests])).toEqual([
      ['ring_buffer', 2, 1, 4],
      ['flashback_cut', 0, 2, 2],
      ['lonely_widget', 1, 0, 1],
    ]);
    expect(counts).toEqual({ open: 3, planned: 0, built: 0, rejected: 0 });
    const ring = items[0]!;
    expect(ring.names).toEqual(['Ring buffer', 'ring_buffers', 'ring-buffer', 'ring_buffer']);
    expect(ring.items.map((i) => i.requester)).toEqual([
      { kind: 'run', runId: a.id, videoRunId: a.id, title: 'Run A' },
      expect.objectContaining({ kind: 'run', videoRunId: parent.id, title: 'Video B (part 1/2)' }),
      expect.objectContaining({ kind: 'run', videoRunId: parent.id, title: 'Video B (part 2/2)' }),
      { kind: 'reference', referenceId: ref1, slug: 'ref-one', title: '<ref-one>' },
    ]);
  });

  it('sets a status on the whole group; a later request shows as open on it', () => {
    seedBacklog();
    const ring = listBacklog(t.db).items[0]!;
    const planned = setBacklogStatus(t.db, ring.items[2]!.id, 'planned');
    expect(planned).toMatchObject({ key: 'ring_buffer', status: 'planned', openRequests: 0 });
    expect(planned.items.every((i) => i.status === 'planned')).toBe(true);

    const { items } = listBacklog(t.db);
    expect(items.map((g) => [g.key, g.status])).toEqual([
      ['flashback_cut', 'open'],
      ['lonely_widget', 'open'],
      ['ring_buffer', 'planned'],
    ]);
    ask(run('Run C'), 'Ring Buffers');
    const again = listBacklog(t.db, { status: 'planned' }).items;
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({
      key: 'ring_buffer',
      status: 'planned',
      openRequests: 1,
      videos: 3,
    });
    expect(listBacklog(t.db, { status: 'open' }).items.map((g) => g.key)).toEqual([
      'flashback_cut',
      'lonely_widget',
    ]);
  });

  it('refuses an unknown request', () => {
    expect(() => setBacklogStatus(t.db, 999, 'built')).toThrow(NotFoundError);
  });
});
