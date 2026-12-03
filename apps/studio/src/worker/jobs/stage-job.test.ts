import { join } from 'node:path';
import { SettingsSchema } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateAnswer, repairMessage } from '#core/agents/answer.ts';
import { directContract } from '#core/agents/director/contract.ts';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { researchContract } from '#core/agents/researcher/contract.ts';
import { scriptContract } from '#core/agents/scriptwriter/contract.ts';
import {
  describePack,
  PACK_END_LINE,
  packMessages,
  renderPromptPack,
  type PackIdentity,
  type PackSize,
} from '#core/agents/prompt-pack.ts';
import { answerContract, readFrozen, type StageContract } from '#core/agents/stage-contract.ts';
import type { BuiltPrompt, ChatMessage } from '#core/agents/types.ts';
import { readDataJson } from '#core/data-files.ts';
import { enqueueJob, getJob } from '#core/db/repositories/jobs.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { latestDoneStep } from '#core/db/repositories/run-steps.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { createTestDb, type TestDb } from '#core/db/testing.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import type { z } from 'zod';
import { topicDryRunFixtures } from '../agents/fixture-dry-run.ts';
import {
  FIXTURE_TOPIC_IDS,
  fixtureRunSettings,
  fixtureTopic,
  type FixtureTopicId,
} from '../agents/fixture-topics.ts';
import { seedRunWithUploads } from '../agents/researcher/testing.ts';
import { createLlmClient } from '../llm/client.ts';
import { dryRunTransport } from '../llm/dry-run.ts';
import { runNextJob } from '../runner.ts';
import { directJobHandler } from './direct.ts';
import { ingestJobHandler } from './ingest.ts';
import { createJobRegistry, type JobRegistry } from './registry.ts';
import { researchJobHandler } from './research.ts';
import { scriptJobHandler } from './script.ts';

/**
 * P1C.14 E2's acceptance: per fixture topic and stage, the contract's prompt (frozen before the
 * job runs) is the prompt the in-app job sent, its frozen input is the step's input file, and its
 * answer contract judges each recorded answer as the job's `callJson` did (a failed attempt's
 * issues are the next attempt's repair turn). E4's: the check run from the saved context judges
 * them as the in-memory one does, and each stage's prompt pack carries exactly the prompt's
 * messages, ends with the closing line and has the same sha when frozen again; its size per topic
 * and stage is in `__snapshots__/prompt-pack-size.<topic>.json` (review the diff).
 */

const prompts = loadPromptTemplates(join(findWorkspaceRoot(import.meta.dirname), PROMPTS_DIR));
const settings = SettingsSchema.parse({});

let t: TestDb;

beforeEach(() => {
  t = createTestDb();
});

afterEach(() => t.cleanup());

function registry(topic: FixtureTopicId): JobRegistry {
  const llm = createLlmClient({
    db: t.db,
    dataDir: t.dataDir,
    llm: settings.llm,
    transport: dryRunTransport(topicDryRunFixtures(topic)),
  });
  const deps = { db: t.db, dataDir: t.dataDir, llm, prompts };
  return createJobRegistry([
    ingestJobHandler(deps),
    researchJobHandler(deps),
    directJobHandler(deps),
    scriptJobHandler(deps),
  ]);
}

async function runJob(reg: JobRegistry, runId: number, type: string): Promise<void> {
  const job = enqueueJob(t.db, { type, runId });
  await runNextJob({
    db: t.db,
    registry: reg,
    workerId: 'test:1',
    signal: AbortSignal.timeout(20_000),
  });
  expect(getJob(t.db, job.id)!.status).toBe('done');
}

interface CallFiles {
  readonly prompt: { messages: ChatMessage[] };
  readonly response: { content: string | null; finishReason: string | null };
}

function callsOf(runId: number, role: string): CallFiles[] {
  return listRunLlmCalls(t.db, runId)
    .filter((c) => c.role === role)
    .sort((a, b) => a.attempt - b.attempt)
    .map((c) => ({
      prompt: readDataJson(t.dataDir, c.promptPath) as CallFiles['prompt'],
      response: readDataJson(t.dataDir, c.responsePath!) as CallFiles['response'],
    }));
}

/**
 * Freezes the stage, runs its job, and holds the contract to what the job did: the same input and
 * check context saved, the same prompt sent, and the check run from the saved context judging
 * every recorded attempt as the in-memory freeze's check does, and as the job's repair turns did.
 */
async function expectContractMatchesJob<I, P, K, S extends z.ZodType>(
  reg: JobRegistry,
  runId: number,
  contract: StageContract<I, P, K, S>,
): Promise<Omit<PackSize, 'sha'>> {
  const frozen = contract.freezeInput(t, getRun(t.db, runId)!);
  const prompt = contract.prompt(prompts, frozen);
  const again = contract.prompt(prompts, contract.freezeInput(t, getRun(t.db, runId)!));
  const pack = expectPackOf(prompt, { runId, stage: contract.stage, stepId: 1 });
  expect(expectPackOf(again, { runId, stage: contract.stage, stepId: 2 }).sha).toBe(pack.sha);
  await runJob(reg, runId, contract.stage);

  const step = latestDoneStep(t.db, runId, contract.stage)!;
  const saved = readFrozen(t.dataDir, contract, step);
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
  expect(readDataJson(t.dataDir, step.inputPath!)).toEqual(plain(frozen.input));
  expect(plain(saved.context)).toEqual(plain(frozen.context));
  const calls = callsOf(runId, contract.role);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls[0]!.prompt.messages).toEqual(prompt.messages);

  const live = answerContract(contract, frozen);
  const fromSaved = answerContract(contract, saved);
  calls.forEach((call, i) => {
    const final = { final: i === calls.length - 1 };
    const outcome = evaluateAnswer(call.response, fromSaved, final);
    expect(outcome).toEqual(evaluateAnswer(call.response, live, final));
    const next = calls[i + 1];
    if (!next) return expect(outcome.ok).toBe(true);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok)
      expect(next.prompt.messages.at(-1)!.content).toBe(repairMessage(outcome.issues));
  });
  // Sizes only: the research prompt holds its sources' fetch dates, so its sha is per run.
  return { chars: pack.chars, estTokens: pack.estTokens, attach: pack.attach };
}

/** The prompt's pack: its messages read back exactly, the closing line last. */
function expectPackOf(prompt: BuiltPrompt, id: PackIdentity): PackSize {
  const { text, ...size } = renderPromptPack(prompt, id);
  expect(packMessages(text)).toEqual(prompt.messages);
  expect(text.endsWith(`\n${PACK_END_LINE}\n`)).toBe(true);
  expect(describePack(text)).toEqual(size);
  return size;
}

describe('stage contracts', () => {
  it.each(FIXTURE_TOPIC_IDS)('build the in-app prompt and checks for %s', async (id) => {
    const reg = registry(id);
    const topic = fixtureTopic(id);
    const { runId } = seedRunWithUploads(t.db, t.dataDir, topic.topic, topic.sourceFiles, {
      seriesTag: topic.seriesTag,
      settings: fixtureRunSettings(),
    });
    await runNextJob({
      db: t.db,
      registry: reg,
      workerId: 'test:1',
      signal: AbortSignal.timeout(20_000),
    });

    const sizes = {
      research: await expectContractMatchesJob(reg, runId, researchContract),
      direct: await expectContractMatchesJob(reg, runId, directContract),
      script: await expectContractMatchesJob(reg, runId, scriptContract),
    };
    await expect(`${JSON.stringify(sizes, null, 2)}\n`).toMatchFileSnapshot(
      `__snapshots__/prompt-pack-size.${id}.json`,
    );
  });
});
