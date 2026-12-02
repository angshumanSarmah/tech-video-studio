import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRun } from '#core/db/repositories/runs.ts';
import type { EvalManifest } from '#core/eval/batch.ts';
import { buildEvalReport } from '#core/eval/build.ts';
import { renderReport } from '#core/eval/report.ts';
import { curateRound } from '#worker/agents/curator/testing.ts';
import { Harness } from './harness.ts';

/**
 * The eval report from a real (dry-run) pipeline's DB and run folders: the tokenizer to its
 * export with every gate on auto, and a second run stopped at gate 1 (its auto-approve off), as
 * a batch manifest lists them.
 */

const ALL_AUTO = { research: true, beat_sheet: true, scenes: true, draft: true };

let h: Harness;
beforeEach(() => {
  h = new Harness('tokenizer');
});
afterEach(() => h.cleanup());

describe('eval report', () => {
  it('reads a finished video and one that stopped at a gate', async () => {
    const done = h.start({ autoApprove: ALL_AUTO });
    await h.drain(curateRound('tokenizer'));
    expect(getRun(h.t.db, done)!.status).toBe('done');
    const waiting = h.start({ autoApprove: { ...ALL_AUTO, research: false } });
    h.drop('researcher');
    await h.drain({ researcher: h.researcherFor(waiting) });

    const at = (id: number) => getRun(h.t.db, id)!.createdAt.toISOString();
    const manifest: EvalManifest = {
      batchId: 'eval-test',
      batchHash: 'h',
      dataDir: h.t.dataDir,
      gitHead: 'abc',
      promptVersions: {},
      costLimitUsd: 5,
      startedAt: at(done),
      finishedAt: new Date().toISOString(),
      stoppedEarly: null,
      entries: [
        { index: 1, title: 'first', runId: done, startedAt: at(done), endedAt: null, end: 'done' },
        {
          index: 2,
          title: 'second',
          runId: waiting,
          startedAt: at(waiting),
          endedAt: null,
          end: 'waiting',
        },
      ],
    };
    const report = buildEvalReport(
      { kind: 'batch', manifest },
      { db: h.t.db, dataDir: h.t.dataDir, workspaceRoot: '/nowhere', now: new Date() },
    );

    const [first, second] = report.videos;
    expect(first?.outcome).toMatchObject({ finished: true, alone: true });
    expect(first?.length.exportSec).toBeGreaterThan(0);
    expect(Object.keys(first?.costByRole ?? {})).toEqual(
      expect.arrayContaining(['researcher', 'director', 'scriptwriter', 'generator', 'curator']),
    );
    expect(Object.keys(first?.stageSec ?? {})).toEqual(
      expect.arrayContaining([
        'ingest',
        'research',
        'direct',
        'generate',
        'curate',
        'render_final',
      ]),
    );
    expect(first?.u8.fill?.beats).toBeGreaterThan(0);
    expect(first?.u8.boards).toBeGreaterThan(0);
    expect(first?.repairs.curateStops.length).toBeGreaterThan(0);

    expect(second?.outcome).toMatchObject({
      finished: false,
      status: 'awaiting_review',
      step: 'gate_research',
    });
    expect(second?.human).toEqual([
      {
        kind: 'gate',
        runId: waiting,
        step: 'gate_research',
        reasons: ['auto-approve off for this gate'],
      },
    ]);
    expect(report.totals).toMatchObject({
      videos: 2,
      finished: 1,
      finishedAlone: 1,
      humanStops: 1,
    });

    const md = renderReport(report);
    expect(md).toContain('**Finished with no human help: 1 of 2** (exported: 1)');
    expect(md).toContain(`DATA_DIR=${h.t.dataDir} pnpm dev`);
  });
});
