import { hostname } from 'node:os';
import { WorkerStatusDtoSchema } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enqueueJob } from '#core/db/repositories/jobs.ts';
import { acquireWorkerLock, lockHolder } from '#core/services/worker-lock.ts';
import { createTestServer, type TestServer } from '../testing.ts';

let s: TestServer;
beforeEach(() => {
  s = createTestServer();
});
afterEach(() => s.cleanup());

async function status() {
  const res = await s.app.request('/api/worker');
  expect(res.status).toBe(200);
  return WorkerStatusDtoSchema.parse(await res.json());
}

describe('GET /api/worker', () => {
  it('reports no worker and the jobs waiting for one', async () => {
    enqueueJob(s.db, { type: 'noop' });
    enqueueJob(s.db, { type: 'noop' });
    expect(await status()).toMatchObject({
      state: 'none',
      holder: null,
      description: null,
      queuedJobs: 2,
      dataDir: { default: false },
    });
  });

  it('names the data dir without a path outside the repo', async () => {
    const { dataDir } = await status();
    expect(dataDir.name).not.toContain('/');
    expect(dataDir.label).toBe(`DATA · ${dataDir.name}`);
    const custom = createTestServer({ dataDirInfo: { default: true, name: 'data', label: null } });
    const res = await custom.app.request('/api/worker');
    expect(WorkerStatusDtoSchema.parse(await res.json()).dataDir.default).toBe(true);
    custom.cleanup();
  });

  it('reports the lock holder while its heartbeat is fresh', async () => {
    acquireWorkerLock(s.db, lockHolder('worker', 'dry_run'));
    expect(await status()).toMatchObject({
      state: 'running',
      holder: { kind: 'worker', llmMode: 'dry_run', pid: process.pid, host: hostname() },
      queuedJobs: 0,
    });
  });

  it('reports a holder gone silent as stale', async () => {
    const longAgo = new Date(Date.now() - 10 * 60_000);
    acquireWorkerLock(s.db, lockHolder('cli', 'live'), { now: () => longAgo });
    const result = await status();
    expect(result.state).toBe('stale');
    expect(result.description).toContain('a studio CLI');
  });
});
