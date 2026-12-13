import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDataJson } from '#core/data-files.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { getLatestSpecVersion } from '#core/db/repositories/spec-versions.ts';
import type { EvalManifest } from '#core/eval/batch.ts';
import { buildEvalReport } from '#core/eval/build.ts';
import { renderReport } from '#core/eval/report.ts';
import { curateRound } from '#worker/agents/curator/testing.ts';
import { Harness } from './harness.ts';

/**
 * The eval report from a real (dry-run) pipeline's DB and run folders: the tokenizer to its
 * export with every gate on auto, and a second run stopped at gate 1 (its auto-approve off), as
 * a batch manifest lists them; then runs that failed before they had a spec (research) and
 * with a spec that has no boards yet (generate), whose measures read "n/a (stopped at <step>)"
 * (reliability-1's report crashed on those).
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
    expect(second?.gaps).toEqual({
      probes: 'stopped at gate_research',
      generate: 'stopped at gate_research',
      curate: 'stopped at gate_research',
      length: 'stopped at gate_research',
      clarity: 'stopped at gate_research',
    });
    expect(first?.gaps).toEqual({
      probes: null,
      generate: null,
      curate: null,
      length: null,
      clarity: null,
    });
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

  it('reads a run that failed at research, before it had a spec', async () => {
    h.drop('researcher');
    const runId = h.start({ autoApprove: ALL_AUTO });
    await h.drain();
    expect(getRun(h.t.db, runId)).toMatchObject({ status: 'failed', pipelineStep: 'research' });

    const report = reportOfRuns([runId]);
    const video = report.videos[0]!;
    expect(video.outcome).toMatchObject({ finished: false, status: 'failed', step: 'research' });
    expect(video.gaps).toEqual({
      probes: 'stopped at research',
      generate: 'stopped at research',
      curate: 'stopped at research',
      length: 'stopped at research',
      clarity: 'stopped at research',
    });
    expect(video.length).toMatchObject({ exportSec: null, targetSec: null });
    expect(video.human.map((s) => [s.kind, s.step])).toEqual([['failure', 'research']]);

    const md = renderReport(report);
    expect(md).toContain('| 1 | n/a (stopped at research) | n/a (stopped at research) | n/a |');
    expect(md).toContain('- Boards not measured: #1 n/a (stopped at research).');
  });

  it('reads a run that failed at generate, with a timed spec that has no boards', async () => {
    const [firstBeat] = Object.keys(h.recordedBoards());
    h.replaceBoard(firstBeat!, []);
    const runId = h.start({ autoApprove: ALL_AUTO });
    await h.drain();
    expect(getRun(h.t.db, runId)).toMatchObject({ status: 'failed', pipelineStep: 'generate' });
    const latest = getLatestSpecVersion(h.t.db, runId)!;
    const spec = readDataJson(h.t.dataDir, latest.jsonPath) as Record<string, unknown>;
    expect(spec['scenes']).toBeUndefined();
    expect(spec['timing']).toBeDefined();

    const video = reportOfRuns([runId]).videos[0]!;
    expect(video.outcome).toMatchObject({ finished: false, status: 'failed', step: 'generate' });
    expect(video.gaps).toEqual({
      probes: 'stopped at generate',
      generate: 'stopped at generate',
      curate: 'stopped at generate',
      length: 'stopped at generate',
      // The spec has a script, so its terms and tags are measured even with no board drawn.
      clarity: null,
    });
    expect(video.u8).toMatchObject({ fill: null, boards: 0 });
    expect(video.clarity).toMatchObject({ level: 'beginner', termLimit: 4, boards: 0 });
    expect(video.length.targetSec).toBeGreaterThan(0);

    const md = renderReport(reportOfRuns([runId]));
    expect(md).toContain(`| 1 | n/a (stopped at generate) | ${video.length.targetSec} s | n/a |`);
  });
});

function reportOfRuns(runIds: readonly number[]) {
  return buildEvalReport(
    { kind: 'runs', runIds },
    { db: h.t.db, dataDir: h.t.dataDir, workspaceRoot: '/nowhere', now: new Date() },
  );
}
