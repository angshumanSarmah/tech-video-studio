import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentHash, sourceTextPath } from '../../data-files.ts';
import { exports, jobs, series, sources, specVersions, topics, usageHistory } from '../schema.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '../testing.ts';
import {
  createRun,
  deleteRun,
  getRun,
  getRunSummary,
  listRuns,
  listRunSources,
  recordRunSources,
  reopenFailedRun,
  RunHasExportsError,
  setActiveRunStatus,
} from './runs.ts';

let t: TestDb;
let topicId: number;
let seriesId: number;

beforeEach(() => {
  t = createTestDb();
  topicId = t.db.insert(topics).values({ title: 'Consistent hashing' }).returning().get().id;
  seriesId = t.db.select().from(series).where(eq(series.tag, 'system-design')).get()!.id;
});

afterEach(() => t.cleanup());

describe('runs repository', () => {
  it('inserts a run with default settings and reads it back', () => {
    const created = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });
    const read = getRun(t.db, created.id);

    expect(read).toEqual(created);
    expect(read).toMatchObject({
      topicId,
      seriesId,
      status: 'queued',
      currentStage: null,
      // The default profile (the simple-review plan, step 3): the draft is the one gate that waits.
      settings: {
        autoApprove: { research: true, beat_sheet: true, scenes: true, draft: false },
      },
    });
    expect(read?.createdAt).toBeInstanceOf(Date);
  });

  it('round-trips auto-approve and length override', () => {
    const { id } = createRun(t.db, {
      app: TEST_APP_SETTINGS,
      topicId,
      seriesId,
      settings: { autoApprove: { scenes: false, draft: true }, lengthOverrideSec: 75 },
    });

    expect(getRun(t.db, id)?.settings).toEqual({
      autoApprove: { research: true, beat_sheet: true, scenes: false, draft: true },
      lengthOverrideSec: 75,
    });
  });

  it('returns undefined for an unknown id', () => {
    expect(getRun(t.db, 999)).toBeUndefined();
  });

  it('rejects invalid settings before writing', () => {
    expect(() =>
      createRun(t.db, {
        app: TEST_APP_SETTINGS,
        topicId,
        seriesId,
        settings: { lengthOverrideSec: 10 },
      }),
    ).toThrow();
  });

  it('enforces foreign keys', () => {
    expect(() => createRun(t.db, { app: TEST_APP_SETTINGS, topicId: 999, seriesId })).toThrow(
      /FOREIGN KEY/,
    );
  });
});

describe('run summaries (lastError)', () => {
  function addJob(runId: number, status: 'queued' | 'done' | 'failed', error: string | null) {
    t.db.insert(jobs).values({ type: 'ingest', runId, status, error }).run();
  }
  const failedRun = () => {
    const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });
    setActiveRunStatus(t.db, run.id, 'failed');
    return run;
  };

  it('is null when no job of the run failed', () => {
    const { id } = failedRun();
    addJob(id, 'done', null);
    expect(getRunSummary(t.db, id)?.lastError).toBeNull();
  });

  it("is the error of a failed run's newest failed job", () => {
    const { id } = failedRun();
    addJob(id, 'failed', 'first failure');
    addJob(id, 'failed', 'second failure');
    addJob(id, 'queued', null);
    expect(getRunSummary(t.db, id)?.lastError).toBe('second failure');
  });

  it('is null once the run moved on from its failure (resumed, waiting, done)', () => {
    const { id } = failedRun();
    addJob(id, 'failed', 'script failed');
    reopenFailedRun(t.db, id);
    addJob(id, 'done', null);
    expect(getRunSummary(t.db, id)?.lastError).toBeNull();
    setActiveRunStatus(t.db, id, 'awaiting_review');
    expect(getRunSummary(t.db, id)?.lastError).toBeNull();
    setActiveRunStatus(t.db, id, 'done');
    expect(getRunSummary(t.db, id)?.lastError).toBeNull();
  });

  it("lists each run with its own error, never another run's", () => {
    const failed = failedRun();
    const clean = failedRun();
    addJob(failed.id, 'failed', 'boom');

    expect(listRuns(t.db).map((r) => [r.id, r.lastError])).toEqual([
      [clean.id, null],
      [failed.id, 'boom'],
    ]);
  });

  it('returns undefined for an unknown id', () => {
    expect(getRunSummary(t.db, 999)).toBeUndefined();
  });
});

describe('recordRunSources', () => {
  function addExtractedSource(url: string, text: string): number {
    const source = t.db.insert(sources).values({ topicId, kind: 'url', url }).returning().get();
    setSourceText(source.id, text);
    return source.id;
  }

  function setSourceText(sourceId: number, text: string): void {
    const hash = contentHash(text);
    t.db
      .update(sources)
      .set({
        status: 'extracted',
        contentHash: hash,
        textPath: sourceTextPath(topicId, sourceId, hash),
      })
      .where(eq(sources.id, sourceId))
      .run();
  }

  it('pins extracted source versions and keeps them after a re-fetch', () => {
    const a = addExtractedSource('https://example.com/a', 'version one');
    t.db.insert(sources).values({ topicId, kind: 'url', url: 'https://example.com/pending' }).run();
    const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });

    expect(recordRunSources(t.db, run.id)).toEqual([
      { sourceId: a, contentHash: contentHash('version one') },
    ]);

    setSourceText(a, 'version two');
    recordRunSources(t.db, run.id);

    expect(listRunSources(t.db, run.id)).toEqual([
      { sourceId: a, contentHash: contentHash('version one') },
    ]);
  });

  it('throws for an unknown run', () => {
    expect(() => recordRunSources(t.db, 999)).toThrow(/Run 999 not found/);
  });
});

describe('deleteRun', () => {
  function addUsage(runId: number): void {
    t.db.insert(usageHistory).values({ runId, kind: 'device', value: 'cold-open' }).run();
  }

  function addExport(runId: number): void {
    t.db
      .insert(exports)
      .values({
        runId,
        mp4Path: 'exports/a.mp4',
        srtPath: 'exports/a.srt',
        durationMs: 60_000,
        costUsd: 0.2,
      })
      .run();
  }

  function usageRows(runId: number): number {
    return t.db.select().from(usageHistory).where(eq(usageHistory.runId, runId)).all().length;
  }

  it('deletes a run that never exported and cascades its usage history', () => {
    const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });
    addUsage(run.id);

    expect(deleteRun(t.db, run.id)).toBe(true);
    expect(getRun(t.db, run.id)).toBeUndefined();
    expect(usageRows(run.id)).toBe(0);
  });

  it('refuses to delete an exported run and keeps its usage history', () => {
    const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });
    addUsage(run.id);
    addExport(run.id);

    expect(() => deleteRun(t.db, run.id)).toThrow(RunHasExportsError);
    expect(getRun(t.db, run.id)).toBeDefined();
    expect(usageRows(run.id)).toBe(1);
  });

  it('is enforced by the database for direct deletes too', () => {
    const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });
    addExport(run.id);

    expect(() => t.db.$client.prepare('delete from runs where id = ?').run(run.id)).toThrow(
      /FOREIGN KEY/,
    );
  });

  it('returns false for an unknown id', () => {
    expect(deleteRun(t.db, 999)).toBe(false);
  });
});

describe('spec_versions source label', () => {
  function insertSpec(createdBy: 'agent' | 'external', sourceLabel: string | null): void {
    const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId, seriesId });
    t.db
      .insert(specVersions)
      .values({ runId: run.id, version: 1, jsonPath: 'runs/1/spec.json', createdBy, sourceLabel })
      .run();
  }

  it('accepts an external spec with a label and an agent spec without one', () => {
    expect(() => insertSpec('external', 'chatgpt')).not.toThrow();
    expect(() => insertSpec('agent', null)).not.toThrow();
  });

  it.each([
    ['external', null],
    ['agent', 'chatgpt'],
  ] as const)('rejects created_by=%s with source_label=%s', (createdBy, label) => {
    expect(() => insertSpec(createdBy, label)).toThrow(/CHECK constraint/);
  });
});
