import { join } from 'node:path';
import { SettingsSchema } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateAnswer, repairMessage } from '#core/agents/answer.ts';
import { directContract } from '#core/agents/director/contract.ts';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { researchContract } from '#core/agents/researcher/contract.ts';
import { scriptContract } from '#core/agents/scriptwriter/contract.ts';
import { answerContract, type StageContract } from '#core/agents/stage-contract.ts';
import type { ChatMessage } from '#core/agents/types.ts';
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
 * issues are the next attempt's repair turn).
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

/** Freezes the stage, runs its job, and holds the contract to what the job did. */
async function expectContractMatchesJob<I, C, S extends z.ZodType>(
  reg: JobRegistry,
  runId: number,
  contract: StageContract<I, C, S>,
): Promise<void> {
  const frozen = contract.freezeInput(t, getRun(t.db, runId)!);
  const prompt = contract.prompt(prompts, frozen);
  await runJob(reg, runId, contract.stage);

  const step = latestDoneStep(t.db, runId, contract.stage)!;
  expect(readDataJson(t.dataDir, step.inputPath!)).toEqual(
    JSON.parse(JSON.stringify(frozen.input)),
  );
  const calls = callsOf(runId, contract.role);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls[0]!.prompt.messages).toEqual(prompt.messages);

  const answers = answerContract(contract, frozen);
  calls.forEach((call, i) => {
    const outcome = evaluateAnswer(call.response, answers, { final: i === calls.length - 1 });
    const next = calls[i + 1];
    if (!next) return expect(outcome.ok).toBe(true);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok)
      expect(next.prompt.messages.at(-1)!.content).toBe(repairMessage(outcome.issues));
  });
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

    await expectContractMatchesJob(reg, runId, researchContract);
    await expectContractMatchesJob(reg, runId, directContract);
    await expectContractMatchesJob(reg, runId, scriptContract);
  });
});
