import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testConfig } from '#core/config-testing.ts';
import { createRun } from '#core/db/repositories/runs.ts';
import { listSeries } from '#core/db/repositories/series.ts';
import { createTopic } from '#core/db/repositories/topics.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '#core/db/testing.ts';
import type { EvalBatch, EvalManifest } from '#core/eval/batch.ts';
import { preflight, type PreflightDeps } from './preflight.ts';

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

const batch: EvalBatch = {
  id: 'b-1',
  description: '',
  costLimitUsd: 5,
  topics: [
    {
      title: 'How an example cache works',
      angle: 'Example staleness',
      series: 'system-design',
      sources: ['https://example.com/a', 'https://example.com/b'],
    },
  ],
};

const okSource = {
  ok: true,
  title: 'A page',
  chars: 8_000,
  chunks: 6,
  thin: [],
  pointsAtImage: false,
  error: null,
};

function deps(over: Partial<PreflightDeps> = {}): PreflightDeps {
  const config = testConfig(t.dataDir);
  return {
    config: { ...config, llm: { ...config.llm, apiKey: 'sk-test' } },
    db: t.db,
    batch,
    manifest: undefined,
    git: { head: 'abc123', dirty: [] },
    ttsCheck: () => Promise.resolve({ name: 'TTS', ok: true, detail: 'fake' }),
    checkSource: () => Promise.resolve(okSource),
    ...over,
  };
}

function seedRun(): number {
  const topicId = createTopic(t.db, { title: 'An earlier topic' }).id;
  return createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId: listSeries(t.db)[0]!.id }).id;
}

describe('preflight', () => {
  it('passes on a fresh data dir, a clean tree and fetchable sources', async () => {
    const result = await preflight(deps());
    expect(result.ok).toBe(true);
    expect(result.sources.map((s) => [s.topic, s.url])).toEqual([
      [1, 'https://example.com/a'],
      [1, 'https://example.com/b'],
    ]);
    expect(result.checks.find((c) => c.name === 'Topic 1 input')?.detail).toContain(
      'about 4,000 tokens',
    );
  });

  it('fails on a missing key, a dirty tree, TTS, and a refused or thin source', async () => {
    const result = await preflight(
      deps({
        config: testConfig(t.dataDir),
        git: { head: 'abc123', dirty: ['apps/studio/src/cli/cli.ts'] },
        ttsCheck: () => Promise.resolve({ name: 'TTS', ok: false, detail: 'no models' }),
        checkSource: (url) =>
          Promise.resolve(
            url.endsWith('/a')
              ? {
                  ...okSource,
                  ok: false,
                  title: null,
                  chars: 0,
                  chunks: 0,
                  error: 'HTTP 403: the site blocks automated access',
                }
              : { ...okSource, ok: false, chars: 900, thin: ['short'] },
          ),
      }),
    );
    expect(result.ok).toBe(false);
    const failed = result.checks.filter((c) => !c.ok).map((c) => c.name);
    expect(failed).toEqual(['API key', 'Git tree', 'TTS', 'Sources']);
    expect(result.checks.find((c) => c.name === 'Git tree')?.detail).toContain(
      'apps/studio/src/cli/cli.ts',
    );
  });

  it('fails on a topic whose series the data dir lacks, naming it', async () => {
    const topic = { ...batch.topics[0]!, series: 'web-basics' };
    const result = await preflight(
      deps({ batch: { ...batch, topics: [topic, batch.topics[0]!] } }),
    );
    expect(result.ok).toBe(false);
    const check = result.checks.find((c) => c.name === 'Series');
    expect(check).toMatchObject({ ok: false });
    expect(check?.detail).toMatch(/^not in this data dir: web-basics; create each with /);
  });

  it('refuses a data dir holding other runs, and accepts the batch’s own', async () => {
    const runId = seedRun();
    const refused = await preflight(deps());
    expect(refused.checks.find((c) => c.name === 'Data dir')).toMatchObject({ ok: false });

    const manifest = {
      entries: [{ index: 1, title: 't', runId, startedAt: '', endedAt: null, end: null }],
    } as unknown as EvalManifest;
    const own = await preflight(deps({ manifest }));
    expect(own.checks.find((c) => c.name === 'Data dir')).toMatchObject({ ok: true });
  });
});
