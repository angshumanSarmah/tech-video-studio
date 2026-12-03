import {
  BacklogGroupDtoSchema,
  BacklogListResponseSchema,
  CreateReferenceResponseSchema,
  ReferenceDetailDtoSchema,
} from '@explainer-studio/shared';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import { createTestServer, postJson, type TestServer } from '#server/testing.ts';
import { recordedInOrder } from '#worker/llm/dry-run.ts';
import {
  REFERENCE_RESPONSES_DIR,
  runAnalysis,
  seedBreakdown,
  seedNames,
} from '#worker/agents/reference/testing.ts';

/**
 * P1D.7's acceptance (Phase 1D U11) through the API: adding a reference (a pasted breakdown,
 * analysed by the recorded Reference analyst) creates backlog entries for its missing
 * primitives, grouped with the same names a seeded reference asked for and ranked above the
 * names one video asked for; a status set on one request sets the whole group.
 */

const SLUG = 'ride-hailing-demand-heatmap';
/** The recorded analyst's answer for that breakdown (`reference.json`, in its recorded order). */
const ANSWER_INDEX = 8;
const BUILDABLE = [
  'cell_density_heatmap',
  'hex_grid_equidistance',
  'offline_signal_prop',
  'three_d_crowd_scene',
];

let s: TestServer;
beforeEach(() => {
  s = createTestServer();
});
afterEach(() => s.cleanup());

const root = findWorkspaceRoot(import.meta.dirname);
const answer = () =>
  recordedInOrder(join(root, REFERENCE_RESPONSES_DIR), 'reference').slice(
    ANSWER_INDEX,
    ANSWER_INDEX + 1,
  );

async function backlog(query = '') {
  const res = await s.app.request(`/api/backlog${query}`);
  expect(res.status).toBe(200);
  return BacklogListResponseSchema.parse(await res.json());
}

describe('the backlog', () => {
  it('a pasted reference adds its missing primitives, grouped and ranked with the seed’s', async () => {
    const before = await backlog();
    expect(before.items.find((g) => g.key === 'hex_grid_equidistance')?.references).toBe(1);

    const created = await postJson(s.app, '/api/references', {
      title: 'Ride demand map, pasted',
      breakdown: seedBreakdown(SLUG),
      namesToAvoid: seedNames(SLUG),
    });
    expect(created.status).toBe(202);
    const { id, jobId } = CreateReferenceResponseSchema.parse(await created.json());
    const job = await runAnalysis(s.db, s.dataDir, jobId, answer());
    expect(job.status).toBe('done');

    const detail = ReferenceDetailDtoSchema.parse(
      await (await s.app.request(`/api/references/${id}`)).json(),
    );
    expect(detail.status).toBe('ready');
    expect(detail.backlog.map((b) => b.name).sort()).toEqual(BUILDABLE);

    const after = await backlog();
    const top = after.items.slice(0, BUILDABLE.length);
    expect(top.map((g) => g.key).sort()).toEqual(BUILDABLE);
    expect(top.every((g) => g.references === 2 && g.requests === 2)).toBe(true);
    expect(after.items[BUILDABLE.length]?.references).toBe(1);
  });

  it('PATCH sets the status of the whole group; bad requests are refused', async () => {
    const created = await postJson(s.app, '/api/references', {
      title: 'Ride demand map, pasted',
      breakdown: seedBreakdown(SLUG),
      namesToAvoid: seedNames(SLUG),
    });
    const { jobId } = CreateReferenceResponseSchema.parse(await created.json());
    await runAnalysis(s.db, s.dataDir, jobId, answer());
    const group = (await backlog()).items.find((g) => g.key === 'hex_grid_equidistance')!;

    const res = await s.app.request(`/api/backlog/${group.items[0]!.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'planned' }),
    });
    expect(res.status).toBe(200);
    const planned = BacklogGroupDtoSchema.parse(await res.json());
    expect(planned.items.map((i) => i.status)).toEqual(['planned', 'planned']);
    const list = await backlog('?status=planned');
    expect(list.items.map((g) => g.key)).toEqual(['hex_grid_equidistance']);
    expect(list.counts.planned).toBe(1);

    const patch = (path: string, body: unknown) =>
      s.app.request(path, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await patch('/api/backlog/99999', { status: 'built' })).status).toBe(404);
    expect((await patch(`/api/backlog/${group.items[0]!.id}`, { status: 'maybe' })).status).toBe(
      400,
    );
    expect((await s.app.request('/api/backlog?status=maybe')).status).toBe(400);
  });
});
