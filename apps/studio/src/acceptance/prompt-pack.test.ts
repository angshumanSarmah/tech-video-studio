import { join } from 'node:path';
import { PromptPackDtoSchema, type RunSettingsInput } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateAnswer } from '#core/agents/answer.ts';
import { directContract } from '#core/agents/director/contract.ts';
import { PACK_END_LINE, packMessages } from '#core/agents/prompt-pack.ts';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { answerContract, readFrozen } from '#core/agents/stage-contract.ts';
import { readDataText, stageContextPath, stagePackPath } from '#core/data-files.ts';
import { getRunStep } from '#core/db/repositories/run-steps.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import { runCli } from '../cli/cli.ts';
import { cliContext, fakeIo } from '../cli/testing.ts';
import { expectError, Harness } from './harness.ts';

/**
 * P1C.14 E4's acceptance, through the API and the CLI: a run waiting for an external Director
 * exports its prompt pack (the in-app prompt's messages, the closing line last), frozen as a step
 * `awaiting_input` with its input and check context saved; exporting again gives the same pack;
 * a rebuild, a switch back to the in-app agent and a cancel each skip the frozen step; the check
 * read from the saved context accepts the recorded Director answer.
 */

const TOPIC = 'tokenizer';
const EXTERNAL_DIRECT = {
  autoApprove: { research: true },
  external: { stages: ['direct'] },
} satisfies RunSettingsInput;
const prompts = loadPromptTemplates(join(findWorkspaceRoot(import.meta.dirname), PROMPTS_DIR));

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

const packUrl = (runId: number, stage = 'direct') =>
  `/api/runs/${runId}/stages/${stage}/prompt-pack`;

async function getPack(runId: number) {
  const res = await h.app.request(packUrl(runId));
  expect(res.status, await res.clone().text()).toBe(200);
  return PromptPackDtoSchema.parse(await res.json());
}

async function rebuild(runId: number) {
  const res = await h.app.request(`${packUrl(runId)}/rebuild`, { method: 'POST' });
  expect(res.status, await res.clone().text()).toBe(200);
  return PromptPackDtoSchema.parse(await res.json());
}

const post = (path: string, body?: unknown) =>
  h.app.request(path, {
    method: 'POST',
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });

async function waitingAtDirect(): Promise<number> {
  const runId = h.start(EXTERNAL_DIRECT);
  await h.drain();
  expect(getRun(h.t.db, runId)).toMatchObject({ status: 'awaiting_input', pipelineStep: 'direct' });
  return runId;
}

const stepStatus = (id: number) => getRunStep(h.t.db, id)!.status;

describe('the prompt pack of an external Director', () => {
  it('is the in-app prompt, frozen once, checked against what was saved', async () => {
    const runId = await waitingAtDirect();
    const expected = directContract.prompt(
      prompts,
      directContract.freezeInput(h.t, getRun(h.t.db, runId)!),
    );

    const pack = await getPack(runId);
    expect(packMessages(pack.text)).toEqual(expected.messages);
    expect(pack.text.endsWith(`\n${PACK_END_LINE}\n`)).toBe(true);
    expect(pack).toMatchObject({ runId, stage: 'direct', promptVersion: expected.versions.role });
    expect(readDataText(h.t.dataDir, stagePackPath(runId, 'direct', pack.stepId))).toBe(pack.text);
    expect(getRunStep(h.t.db, pack.stepId)).toMatchObject({
      stage: 'direct',
      status: 'awaiting_input',
      createdBy: 'external',
      sourceLabel: 'external',
      inputPath: directContract.inputPath(runId, pack.stepId),
    });
    expect(() =>
      readDataText(h.t.dataDir, stageContextPath(runId, 'direct', pack.stepId)),
    ).not.toThrow();

    // Exported again: the same step, text and sha.
    expect(await getPack(runId)).toEqual(pack);

    // The check from the saved context accepts the Director's recorded (final) answer.
    const saved = readFrozen(h.t.dataDir, directContract, { runId, id: pack.stepId });
    const answer = h.recording('director').at(-1)!;
    const outcome = evaluateAnswer(
      { content: answer.content, finishReason: 'stop' },
      answerContract(directContract, saved),
      { final: true },
    );
    expect(outcome.ok, outcome.ok ? '' : JSON.stringify(outcome.issues)).toBe(true);
    // Nothing ran: the run still waits.
    expect(h.jobs(runId)).toEqual(['ingest', 'research']);
    expect(getRun(h.t.db, runId)!.status).toBe('awaiting_input');
  });

  it('is rebuilt as a new step; the frozen one is skipped, and so is it on a switch to in-app', async () => {
    const runId = await waitingAtDirect();
    const first = await getPack(runId);
    const second = await rebuild(runId);
    expect(second.stepId).not.toBe(first.stepId);
    expect(second.sha).toBe(first.sha);
    expect(stepStatus(first.stepId)).toBe('skipped');
    expect(stepStatus(second.stepId)).toBe('awaiting_input');
    expect(h.logs(runId).at(-1)).toBe(`direct prompt pack rebuilt: step ${second.stepId}.`);
    expect(await getPack(runId)).toEqual(second);

    const res = await post(`/api/runs/${runId}/stages/direct/mode`, { external: false });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(stepStatus(second.stepId)).toBe('skipped');
    await h.drain();
    expect(getRun(h.t.db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_beat_sheet',
    });
    await expectError(await h.app.request(packUrl(runId)), 409);
  });

  it('is skipped when the run is cancelled; refused for a stage the run is not waiting at', async () => {
    const runId = await waitingAtDirect();
    await expectError(await h.app.request(packUrl(runId, 'script')), 409);
    await expectError(await h.app.request(packUrl(runId, 'generate')), 400);
    await expectError(await h.app.request(packUrl(9999)), 404);

    const pack = await getPack(runId);
    expect((await post(`/api/runs/${runId}/cancel`)).status).toBe(200);
    expect(stepStatus(pack.stepId)).toBe('skipped');
    await expectError(await h.app.request(packUrl(runId)), 409);
  });
});

describe('studio external <run> export', () => {
  it('prints the summary and the path, or the pack itself with --out -', async () => {
    const runId = await waitingAtDirect();
    const io = fakeIo();
    expect(await runCli(['external', String(runId), 'export'], cliContext(h.t, io, TOPIC))).toBe(0);
    const pack = await getPack(runId);
    expect(io.lines).toEqual([
      expect.stringContaining(
        `Run ${runId} · direct · ${pack.promptVersion} · step ${pack.stepId}`,
      ),
      expect.stringContaining(`sha ${pack.sha}`),
      pack.attach
        ? 'Long: attach the file to a new chat rather than paste it.'
        : 'Paste it into a new chat as one message.',
      `Pack: ${join(h.t.dataDir, stagePackPath(runId, 'direct', pack.stepId))}`,
    ]);

    const piped = fakeIo();
    const args = ['external', String(runId), 'export', '--stage', 'direct', '--out', '-'];
    expect(await runCli(args, cliContext(h.t, piped, TOPIC))).toBe(0);
    expect(piped.lines).toEqual([pack.text.trimEnd()]);
    expect(piped.errors[1]).toContain(`sha ${pack.sha}`);

    const rebuilt = fakeIo();
    const again = ['external', String(runId), 'export', '--rebuild'];
    expect(await runCli(again, cliContext(h.t, rebuilt, TOPIC))).toBe(0);
    expect(stepStatus(pack.stepId)).toBe('skipped');
  });

  it('says what to do when the run waits for no external answer', async () => {
    const runId = h.start({ autoApprove: { research: true } });
    await h.drain();
    const io = fakeIo();
    expect(await runCli(['external', String(runId), 'export'], cliContext(h.t, io, TOPIC))).toBe(1);
    expect(io.errors.join('\n')).toContain('not waiting for an external answer');
  });
});
