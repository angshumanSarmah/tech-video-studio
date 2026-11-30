import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordExport } from '../db/repositories/exports.ts';
import { insertLlmCall } from '../db/repositories/llm-calls.ts';
import { createRun, type Run } from '../db/repositories/runs.ts';
import { listSeries } from '../db/repositories/series.ts';
import { createTopic } from '../db/repositories/topics.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '../db/testing.ts';
import { costEstimate, median } from './cost-estimate.ts';

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

function run(part?: { parentRunId: number; index: number; count: number }): Run {
  return createRun(t.db, {
    app: TEST_APP_SETTINGS,
    topicId: createTopic(t.db, { title: 'Bloom filters' }).id,
    seriesId: listSeries(t.db)[0]!.id,
    ...(part ? { part } : {}),
  });
}

function spend(r: Run, costUsd: number): void {
  insertLlmCall(t.db, {
    runId: r.id,
    role: 'director',
    promptVersion: 'director@v1',
    preambleVersion: null,
    attempt: 0,
    model: 'example-model',
    servedModel: null,
    tokensInCached: 0,
    tokensInUncached: 1,
    tokensOut: 1,
    tokensReasoning: 0,
    costUsd,
    promptPath: 'llm/x.prompt.json',
    responsePath: null,
    durationMs: 1,
    error: null,
    normalizerFixes: [],
  });
}

function exported(r: Run): void {
  recordExport(t.db, {
    runId: r.id,
    mp4Path: `exports/${r.id}/v.mp4`,
    srtPath: `exports/${r.id}/v.srt`,
    durationMs: 60_000,
    title: 'T',
    usage: [{ kind: 'topic_class', value: 'concept' }],
  });
}

describe('costEstimate', () => {
  it('is empty before the first export', () => {
    spend(run(), 0.5);
    expect(costEstimate(t.db)).toEqual({ videos: 0, minUsd: null, medianUsd: null, maxUsd: null });
  });

  it('gives min, median and max, a multi-part video counted once with its parent', () => {
    for (const cost of [0.3, 0.4]) {
      const r = run();
      spend(r, cost);
      exported(r);
    }
    const parent = run();
    spend(parent, 0.1);
    for (const index of [1, 2]) {
      const part = run({ parentRunId: parent.id, index, count: 2 });
      spend(part, 0.2);
      exported(part);
    }
    const estimate = costEstimate(t.db);
    expect(estimate.videos).toBe(3);
    expect(estimate.minUsd).toBeCloseTo(0.3);
    expect(estimate.medianUsd).toBeCloseTo(0.4);
    expect(estimate.maxUsd).toBeCloseTo(0.5);
  });

  it('looks back over the newest videos only', () => {
    for (const cost of [0.9, 0.1, 0.2]) {
      const r = run();
      spend(r, cost);
      exported(r);
    }
    expect(costEstimate(t.db, 2)).toMatchObject({ videos: 2, maxUsd: 0.2 });
  });
});

describe('median', () => {
  it('takes the middle value, or the mean of the two middle ones', () => {
    expect(median([1, 2, 9])).toBe(2);
    expect(median([1, 2, 3, 9])).toBe(2.5);
  });
});
