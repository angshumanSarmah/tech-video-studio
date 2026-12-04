import {
  LlmCallDetailDtoSchema,
  PromptPackDtoSchema,
  StageAnswerCheckDtoSchema,
  type ExternalStage,
  type RunSettingsInput,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateAnswer, MAX_FIX_ISSUES, repairMessage } from '#core/agents/answer.ts';
import { packMessages } from '#core/agents/prompt-pack.ts';
import { answerContract, readFrozen } from '#core/agents/stage-contract.ts';
import { STAGE_CONTRACTS } from '#core/agents/stage-contracts.ts';
import { readDataJson, stagePackPath } from '#core/data-files.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { getRunStep } from '#core/db/repositories/run-steps.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { runCli } from '../cli/cli.ts';
import { cliContext, fakeIo } from '../cli/testing.ts';
import { expectError, Harness } from './harness.ts';

/**
 * P1C.14 E5's acceptance, through the API and the CLI: a chat model's answer to an external
 * stage's frozen pack is checked exactly as the in-app agent's answer (the same issues as
 * `evaluateAnswer` on the same text, from the step's saved input and context); a fenced answer
 * with prose passes; JSON that breaks is placed by line and column, an answer that stops early is
 * called cut off; the fix message is the in-app repair message, capped; every import that is not
 * a check only is an `llm_calls` row (`external:<label>`, $0, the pack and the pasted text); a
 * run not waiting for that answer is a 409. What a passing import hands on is E6's
 * (`external-handoff.test.ts`).
 */

const TOPIC = 'tokenizer';
const SETTINGS: Record<ExternalStage, RunSettingsInput> = {
  research: { external: { stages: ['research'] } },
  direct: { autoApprove: { research: true }, external: { stages: ['direct'] } },
  script: {
    autoApprove: { research: true, beat_sheet: true },
    external: { stages: ['script'], label: 'gemini' },
  },
};
const ROLE = { research: 'researcher', direct: 'director', script: 'scriptwriter' } as const;

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

const stageUrl = (runId: number, stage: ExternalStage) => `/api/runs/${runId}/stages/${stage}`;

async function waitingWithPack(stage: ExternalStage) {
  const runId = h.start(SETTINGS[stage]);
  await h.drain();
  expect(getRun(h.t.db, runId)).toMatchObject({ status: 'awaiting_input', pipelineStep: stage });
  const res = await h.app.request(`${stageUrl(runId, stage)}/prompt-pack`);
  expect(res.status, await res.clone().text()).toBe(200);
  return { runId, pack: PromptPackDtoSchema.parse(await res.json()) };
}

async function importAnswer(runId: number, stage: ExternalStage, body: Record<string, unknown>) {
  const res = await h.app.request(`${stageUrl(runId, stage)}/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return StageAnswerCheckDtoSchema.parse(await res.json());
}

/** The topic's recorded final answer for the stage's role, as JSON text. */
const recorded = (stage: ExternalStage): string => h.recording(ROLE[stage]).at(-1)!.content!;

/** What the in-app client's first attempt would make of the same text. */
function inApp(runId: number, stage: ExternalStage, stepId: number, text: string) {
  const contract = STAGE_CONTRACTS[stage];
  const saved = readFrozen(h.t.dataDir, contract, { runId, id: stepId });
  return evaluateAnswer({ content: text, finishReason: null }, answerContract(contract, saved));
}

describe.each(['research', 'direct', 'script'] as const)('an imported %s answer', (stage) => {
  it('passes fenced with prose around it, and fails as the in-app check does', async () => {
    const { runId, pack } = await waitingWithPack(stage);
    const fenced = `Here is the JSON:\n\`\`\`json\n${recorded(stage)}\n\`\`\`\nAnything else?`;
    const good = await importAnswer(runId, stage, { text: fenced, checkOnly: true });
    expect(good).toMatchObject({ ok: true, stepId: pack.stepId, issues: [], fixMessage: null });
    expect(good.fixes.map((f) => f.kind)).toEqual(['strip_fences', 'strip_prose']);
    expect(good.label).toBe(stage === 'script' ? 'gemini' : 'external');

    // Broken on purpose: the first list's first item loses its fields, a key is unknown.
    const answer = JSON.parse(recorded(stage)) as Record<string, unknown>;
    const broken = JSON.stringify({ ...answer, unexpected: true, [firstListKey(answer)]: [{}] });
    const bad = await importAnswer(runId, stage, { text: broken, checkOnly: true });
    const expected = inApp(runId, stage, pack.stepId, broken);
    expect(expected.ok).toBe(false);
    if (expected.ok) return;
    expect(bad.ok).toBe(false);
    expect(bad.issues).toEqual(expected.issues);
    expect(bad.fixMessage).toBe(repairMessage(expected.issues));
    // A check only records nothing.
    expect(listRunLlmCalls(h.t.db, runId).filter((c) => c.stepId === pack.stepId)).toEqual([]);
    expect(getRun(h.t.db, runId)!.status).toBe('awaiting_input');
  });
});

/** The answer's first array-valued key (`facts`, `script`, or the plan's nested one). */
function firstListKey(answer: Record<string, unknown>): string {
  const key = Object.keys(answer).find((k) => Array.isArray(answer[k]));
  return key ?? 'story';
}

describe('an imported Director answer', () => {
  it('places broken JSON by line and column and says so in the fix message', async () => {
    const { runId } = await waitingWithPack('direct');
    const pretty = JSON.stringify(JSON.parse(recorded('direct')), null, 2);
    const at = pretty.indexOf('",\n') + 2;
    const text = `${pretty.slice(0, at)},${pretty.slice(at)}`;
    const result = await importAnswer(runId, 'direct', { text, checkOnly: true });
    const before = text.slice(0, at).split('\n');
    const place = `line ${before.length}, column ${before.at(-1)!.length + 1}`;
    expect(result.issues).toEqual([
      {
        path: '$',
        code: 'json_syntax',
        message: expect.stringContaining(`${place}, at ","`) as unknown,
      },
    ]);
    expect(result.fixMessage).toContain(place);
  });

  it('calls an answer that stops inside its JSON cut off', async () => {
    const { runId } = await waitingWithPack('direct');
    const full = `\`\`\`json\n${JSON.stringify(JSON.parse(recorded('direct')), null, 2)}\n\`\`\``;
    const text = full.slice(0, Math.floor(full.length / 2));
    const result = await importAnswer(runId, 'direct', { text, checkOnly: true });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: 'answer_cut_off',
        message: expect.stringContaining('cut off') as unknown,
      }),
    ]);
    const lines = text.trimEnd().split('\n');
    expect(result.issues[0]!.message).toContain(`line ${lines.length},`);
  });

  it('caps the fix message at the most issues a chat can act on', async () => {
    const { runId } = await waitingWithPack('direct');
    const plan = JSON.parse(recorded('direct')) as { story: { beats: unknown[] } };
    const beats = Array.from({ length: 20 }, () => ({}));
    const text = JSON.stringify({ ...plan, story: { ...plan.story, beats } });
    const result = await importAnswer(runId, 'direct', { text, checkOnly: true });
    expect(result.issues.length).toBeGreaterThan(MAX_FIX_ISSUES);
    const listed = result.fixMessage!.split('\n').filter((l) => l.startsWith('- $'));
    expect(listed).toHaveLength(MAX_FIX_ISSUES);
    expect(result.fixMessage).toContain(
      `… and ${result.issues.length - MAX_FIX_ISSUES} more issue`,
    );
  });

  it('records every import as a $0 call on the step: the pack, then the pasted text', async () => {
    const { runId, pack } = await waitingWithPack('direct');
    const failed = await importAnswer(runId, 'direct', { text: '{"meta": {}', label: 'chatgpt' });
    expect(failed).toMatchObject({ ok: false, checkOnly: false, label: 'chatgpt' });
    const passed = await importAnswer(runId, 'direct', {
      text: recorded('direct'),
      label: 'chatgpt',
      stepId: pack.stepId,
    });
    expect(passed).toMatchObject({ ok: true, fixMessage: null });

    const calls = listRunLlmCalls(h.t.db, runId).filter((c) => c.stepId === pack.stepId);
    expect(calls.map((c) => [c.id, c.attempt, c.error === null])).toEqual([
      [failed.callId, 0, false],
      [passed.callId, 1, true],
    ]);
    expect(calls[0]).toMatchObject({
      role: 'director',
      model: 'external:chatgpt',
      promptVersion: pack.promptVersion,
      costUsd: 0,
      tokensOut: 0,
      promptPath: stagePackPath(runId, 'direct', pack.stepId),
      error: expect.stringContaining('answer_cut_off') as unknown,
    });
    expect(readDataJson(h.t.dataDir, calls[1]!.responsePath!)).toMatchObject({
      content: recorded('direct'),
    });
    expect(getRunStep(h.t.db, pack.stepId)).toMatchObject({
      status: 'awaiting_input',
      sourceLabel: 'chatgpt',
    });
    expect(h.logs(runId).slice(-2)).toEqual([
      expect.stringMatching(/^direct answer from chatgpt: Invalid output: 1 issue\(s\)/),
      'direct answer from chatgpt passed its checks.',
    ]);

    // The LLM viewer reads the pack as the call's messages; no job made it.
    const res = await h.app.request(`/api/llm-calls/${passed.callId}`);
    const detail = LlmCallDetailDtoSchema.parse(await res.json());
    expect(detail).toMatchObject({ jobId: null, unreadable: [] });
    expect(detail.messages).toEqual(packMessages(pack.text));
    expect(detail.response?.content).toBe(recorded('direct'));
  });

  it('is refused when the run waits for no external answer', async () => {
    const runId = h.start({ autoApprove: { research: true } });
    await h.drain();
    const refused = await expectError(await post(runId, 'direct', { text: '{}' }), 409);
    expect(refused.message).toContain('not waiting for an external direct answer');
  });

  it('is refused before a pack is exported, at another stage, or for a rebuilt pack', async () => {
    const runId = h.start(SETTINGS.direct);
    await h.drain();
    const unexported = await expectError(await post(runId, 'direct', { text: '{}' }), 409);
    expect(unexported.message).toContain('no direct prompt pack yet');
    await expectError(await post(runId, 'script', { text: '{}' }), 409);
    await expectError(await post(runId, 'direct', { text: '  ' }), 400);

    const first = PromptPackDtoSchema.parse(
      await (await h.app.request(`${stageUrl(runId, 'direct')}/prompt-pack`)).json(),
    );
    await h.app.request(`${stageUrl(runId, 'direct')}/prompt-pack/rebuild`, { method: 'POST' });
    const stale = await expectError(
      await post(runId, 'direct', { text: '{}', stepId: first.stepId }),
      409,
    );
    expect(stale.message).toContain('was rebuilt');
  });
});

const post = (runId: number, stage: string, body: unknown) =>
  h.app.request(`/api/runs/${runId}/stages/${stage}/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('studio external <run> import', () => {
  it('exits 1 with the issues and the fix message, 0 on an answer that passes', async () => {
    const { runId } = await waitingWithPack('direct');
    const broken = fakeIo([], '```json\n{"meta": {"title": "x"},\n');
    const args = ['external', String(runId), 'import', '--check-only'];
    expect(await runCli(args, cliContext(h.t, broken, TOPIC))).toBe(1);
    expect(broken.lines[0]).toMatch(/^direct answer from external \(step \d+\) fails its checks/);
    expect(broken.lines).toContain('Fix message (paste it into the same chat):');
    expect(broken.lines.at(-1)).toContain('cut off');
    expect(listRunLlmCalls(h.t.db, runId).filter((c) => c.model.startsWith('external:'))).toEqual(
      [],
    );

    // A passing answer goes to the Director's job (E6), which the CLI's worker runs, calling
    // no model, and the run is followed to gate 2.
    const good = fakeIo([], recorded('direct'));
    const real = ['external', String(runId), 'import', '--label', 'claude-web'];
    expect(await runCli(real, cliContext(h.t, good, TOPIC))).toBe(0);
    expect(good.lines[0]).toMatch(/^direct answer from claude-web \(step \d+\) passes every check/);
    expect(good.lines).toContainEqual(expect.stringMatching(/^Recorded as LLM call \d+\.$/));
    expect(good.lines).toContainEqual(
      expect.stringMatching(/^The direct job \(\d+\) finishes it\.$/),
    );
    expect(getRun(h.t.db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_beat_sheet',
    });
    expect(listRunLlmCalls(h.t.db, runId).filter((c) => c.role === 'director')).toEqual([
      expect.objectContaining({ model: 'external:claude-web' }),
    ]);
  });
});
