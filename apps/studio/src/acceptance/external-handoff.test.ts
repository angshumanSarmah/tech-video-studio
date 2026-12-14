import {
  PromptPackDtoSchema,
  RunDetailDtoSchema,
  StageAnswerCheckDtoSchema,
  type ExternalStage,
  type RunSettingsInput,
} from '@explainer-studio/shared';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STAGE_CONTRACTS } from '#core/agents/stage-contracts.ts';
import { readDataJson, writeDataText } from '#core/data-files.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { getRunStep } from '#core/db/repositories/run-steps.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { specVersions } from '#core/db/schema.ts';
import { reviewOf } from '#worker/agents/curator/testing.ts';
import { fixtureGeneratedSpec } from '#worker/agents/generator/testing.ts';
import { decided, Harness } from './harness.ts';

/**
 * P1C.14 E6's acceptance: a passing import hands the answer to the stage's job, which finishes
 * the frozen step from its saved input and context without calling a model, and the run goes on
 * as after an in-app answer. The tokenizer's recorded answers are pasted fenced with prose, and
 * the role's replay queue is emptied first, so any model call for it would fail the run.
 */

const TOPIC = 'tokenizer';
const ROLE = { research: 'researcher', direct: 'director', script: 'scriptwriter' } as const;
const QUIET = { curator: reviewOf(fixtureGeneratedSpec(TOPIC)) };

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

const stageUrl = (runId: number, stage: ExternalStage) => `/api/runs/${runId}/stages/${stage}`;

async function exportPack(runId: number, stage: ExternalStage) {
  expect(getRun(h.t.db, runId)).toMatchObject({ status: 'awaiting_input', pipelineStep: stage });
  const res = await h.app.request(`${stageUrl(runId, stage)}/prompt-pack`);
  expect(res.status, await res.clone().text()).toBe(200);
  return PromptPackDtoSchema.parse(await res.json());
}

/** The topic's recorded final answer for the stage, fenced with prose around it. */
function fencedAnswer(stage: ExternalStage): string {
  const json = h.recording(ROLE[stage]).at(-1)!.content!;
  return `Sure, here it is:\n\`\`\`json\n${json}\n\`\`\`\nLet me know if you need changes.`;
}

/** The recorded answer as the stage's schema reads it (defaults filled), as a step saves it. */
const recordedValue = (stage: ExternalStage): unknown =>
  STAGE_CONTRACTS[stage].schema.parse(JSON.parse(h.recording(ROLE[stage]).at(-1)!.content!));

/** Exports the stage's pack and imports the recorded answer to it; returns the step and job. */
async function importRecorded(runId: number, stage: ExternalStage, label?: string) {
  const pack = await exportPack(runId, stage);
  const res = await h.app.request(`${stageUrl(runId, stage)}/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: fencedAnswer(stage), stepId: pack.stepId, label }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  const result = StageAnswerCheckDtoSchema.parse(await res.json());
  expect(result).toMatchObject({ ok: true, stepId: pack.stepId, checkOnly: false });
  expect(result.jobId).not.toBeNull();
  return { stepId: pack.stepId, jobId: result.jobId! };
}

/** The run's calls for a role, by model; `stepId` narrows them to one step. */
const modelsOf = (runId: number, role: string, stepId?: number) =>
  listRunLlmCalls(h.t.db, runId)
    .filter((c) => c.role === role && (stepId === undefined || c.stepId === stepId))
    .map((c) => c.model);

const specRows = (runId: number) =>
  h.t.db
    .select()
    .from(specVersions)
    .where(eq(specVersions.runId, runId))
    .orderBy(asc(specVersions.version))
    .all();

/** Each stage waits at its gate after its job, with the settings that stop it there. */
const ROUND_TRIP: Record<
  ExternalStage,
  { settings: RunSettingsInput; next: string; label: string }
> = {
  research: {
    settings: { external: { stages: ['research'] } },
    next: 'gate_research',
    label: 'external',
  },
  direct: {
    settings: { autoApprove: { research: true }, external: { stages: ['direct'] } },
    next: 'gate_beat_sheet',
    label: 'chatgpt',
  },
  script: {
    settings: {
      autoApprove: { research: true, beat_sheet: true },
      external: { stages: ['script'], label: 'gemini' },
    },
    next: 'gate_scenes',
    label: 'gemini',
  },
};

describe.each(['research', 'direct', 'script'] as const)('an imported %s answer', (stage) => {
  it('finishes its frozen step with no model call, and the run goes on', async () => {
    const { settings, next, label } = ROUND_TRIP[stage];
    const runId = h.start(settings);
    await h.drain();
    h.drop(ROLE[stage]);
    const { stepId, jobId } = await importRecorded(
      runId,
      stage,
      stage === 'direct' ? label : undefined,
    );
    expect(getRun(h.t.db, runId)).toMatchObject({ status: 'running', stepJobId: jobId });

    await h.drain(stage === 'script' ? QUIET : {});
    expect(getRun(h.t.db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: next,
    });
    const step = getRunStep(h.t.db, stepId)!;
    expect(step).toMatchObject({ status: 'done', createdBy: 'external', sourceLabel: label });
    expect(readDataJson(h.t.dataDir, step.outputPath!)).toEqual(recordedValue(stage));
    // The import is the step's one call; the job made none. (The run's later calls for the role
    // are the Curator's repair requests, which step (e) now makes on every round.)
    expect(modelsOf(runId, ROLE[stage], step.id)).toEqual([`external:${label}`]);
    expect(listRunJobs(h.t.db, runId).find((j) => j.id === jobId)).toMatchObject({
      type: stage,
      status: 'done',
    });
    expect(h.logs(runId)).toContain(`${stage} answered by ${label} (imported, no model call).`);

    if (stage !== 'script') {
      const gate = await h.gate(runId, stage === 'research' ? 'research' : 'beat_sheet');
      // The gate header's and the timeline's "external · <label>".
      expect(gate.subject).toMatchObject({ kind: 'step', id: stepId, externalLabel: label });
      const detail = RunDetailDtoSchema.parse(
        await (await h.app.request(`/api/runs/${runId}`)).json(),
      );
      const timeline = Object.fromEntries(detail.timeline.map((s) => [s.step, s.externalLabel]));
      expect(timeline[stage]).toBe(label);
      expect(timeline.ingest).toBeUndefined();
      return;
    }
    // The script's spec version says who wrote it; later versions are the app's own.
    const [first, ...later] = specRows(runId);
    expect(first).toMatchObject({ version: 1, createdBy: 'external', sourceLabel: 'gemini' });
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((v) => v.createdBy === 'agent' && v.sourceLabel === null)).toBe(true);
  });
});

describe('an imported Director plan', () => {
  it('waits at gate 2, and once approved the in-app Scriptwriter takes it to gate 3', async () => {
    const runId = h.start(ROUND_TRIP.direct.settings);
    await h.drain();
    h.drop('director');
    const { stepId } = await importRecorded(runId, 'direct', 'chatgpt');
    await h.drain();

    const gate = await h.gate(runId, 'beat_sheet');
    expect(gate).toMatchObject({
      status: 'pending',
      waiting: true,
      subject: { kind: 'step', id: stepId },
      content: { plan: recordedValue('direct') },
      checks: [],
      blocking: [],
    });
    const approved = await decided(
      await h.post(runId, 'beat_sheet', { action: 'approve', subjectId: stepId }),
    );
    expect(approved.run).toEqual({ status: 'running', step: 'script' });

    await h.drain(QUIET);
    expect(getRun(h.t.db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_scenes',
    });
    expect(modelsOf(runId, 'director')).toEqual(['external:chatgpt']);
    const scriptwriter = modelsOf(runId, 'scriptwriter');
    expect(scriptwriter.length).toBeGreaterThan(0);
    expect(scriptwriter.some((m) => m.startsWith('external:'))).toBe(false);
    expect(specRows(runId)[0]).toMatchObject({ createdBy: 'agent', sourceLabel: null });
    const scenes = await h.gate(runId, 'scenes');
    expect(scenes.subject).toMatchObject({ kind: 'spec_version' });
    expect(scenes.subject?.externalLabel).toBeUndefined();
  });
});

describe('a run mixing external and in-app stages', () => {
  it('imports research, plans in-app, imports the script and reaches gate 3', async () => {
    const runId = h.start({
      autoApprove: { research: true, beat_sheet: true },
      external: { stages: ['research', 'script'], label: 'claude-web' },
    });
    h.drop('researcher');
    h.drop('scriptwriter');
    await h.drain();
    await importRecorded(runId, 'research');
    // Gate 1 approves itself (the recorded disagreement is approved as the user), the Director
    // plans in-app, gate 2 approves itself, and the script waits for its answer.
    await h.drain();
    await importRecorded(runId, 'script');
    await h.drain(QUIET);

    expect(getRun(h.t.db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_scenes',
    });
    expect(modelsOf(runId, 'researcher')).toEqual(['external:claude-web']);
    // The script came from the chat; the role's other calls are the Curator's repair requests.
    const written = modelsOf(runId, 'scriptwriter').filter((m) => m.startsWith('external:'));
    expect(written).toEqual(['external:claude-web']);
    const director = modelsOf(runId, 'director');
    expect(director.length).toBeGreaterThan(0);
    expect(director.some((m) => m.startsWith('external:'))).toBe(false);
    expect(specRows(runId)[0]).toMatchObject({ createdBy: 'external', sourceLabel: 'claude-web' });
  });
});

describe('the stage job finishing an import', () => {
  it('checks the saved answer again: one that no longer passes fails the run, no model call', async () => {
    const runId = h.start(ROUND_TRIP.direct.settings);
    await h.drain();
    h.drop('director');
    const { stepId } = await importRecorded(runId, 'direct');
    // The saved answer changed on disk after the import was checked.
    writeDataText(h.t.dataDir, `runs/${runId}/direct/answer-${stepId}.txt`, '{"meta": {}}');
    await h.drain();

    expect(getRun(h.t.db, runId)!.status).toBe('failed');
    expect(getRunStep(h.t.db, stepId)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('no longer passes its checks') as unknown,
    });
    expect(modelsOf(runId, 'director')).toEqual(['external:external']);
  });
});
