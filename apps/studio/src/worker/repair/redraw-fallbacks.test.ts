import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GeneratorBeatInputSchema,
  RepairRequestSchema,
  SettingsSchema,
  validateRenderableVideoSpec,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  directInputPath,
  directPlanPath,
  readDataJson,
  researchInputPath,
  researchNotesPath,
  writeDataJson,
} from '#core/data-files.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import {
  doneBeatSteps,
  finishRunStep,
  setRunStepInput,
  startRunStep,
} from '#core/db/repositories/run-steps.ts';
import { createRun } from '#core/db/repositories/runs.ts';
import { listSeries } from '#core/db/repositories/series.ts';
import { getSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { createTopic } from '#core/db/repositories/topics.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '#core/db/testing.ts';
import { readStepFallbacks } from '#core/services/fallbacks.ts';
import { saveSpecVersion } from '#core/services/spec-versions.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { createLlmClient } from '../llm/client.ts';
import { dryRunTransport, type DryRunResponse } from '../llm/dry-run.ts';
import { makeWav } from '../render/testing.ts';
import type { TtsProvider } from '../tts/provider.ts';
import { repairBeats, type RepairResult } from './repair-beats.ts';

/**
 * reliability-2 run 3's first Curator round (fix A): Generator requests on b5 (a contradicting
 * subtitle) and b6 (a tag on the wrong card, a mislabelled connector). The generate job had split
 * b6 onto a board of its own; the repair redrew it as the continuing beat the plan says it is,
 * every answer failed on `text_too_small` there, and the throw lost b5's valid redraw, so the
 * run stopped at gate 3 with `repair_failed`. Saved: spec v4, the plan's notes and plan, the
 * round's requests and each beat's Generator answers. Trimmed: research prose and chunk text,
 * plan prose and the narration of the beats off b4-b6's boards are placeholders (the checks give
 * the same issues on every answer as on the saved run).
 */
const FixtureSchema = z.object({
  runId: z.number(),
  topic: z.object({ title: z.string(), notes: z.string() }),
  seriesTag: z.string(),
  spec: z.unknown(),
  notes: z.unknown(),
  researchInput: z.unknown(),
  directInput: z.record(z.string(), z.unknown()),
  plan: z.unknown(),
  requests: z.array(RepairRequestSchema),
  answers: z.object({ b5: z.array(z.string()), b6: z.array(z.string()) }),
});

const fixture = FixtureSchema.parse(
  JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'reliability-2', 'run-3.json'), 'utf8'),
  ),
);
const prompts = loadPromptTemplates(join(findWorkspaceRoot(import.meta.dirname), PROMPTS_DIR));
const settings = SettingsSchema.parse({});

let t: TestDb;
beforeEach(() => {
  // The approved library the batch ran with: the core set and the Lucide import.
  t = createTestDb({ assets: 'all' });
});
afterEach(() => t.cleanup());

const answer = (content: string): DryRunResponse => ({
  content,
  servedModel: 'recorded',
  finishReason: 'stop',
  usage: null,
});

/** Narration as the spec was timed: each beat's words and length from its timing layer. */
function specTts(spec: RenderableVideoSpec): TtsProvider {
  const wavDir = join(t.dataDir, 'fake-tts');
  mkdirSync(wavDir, { recursive: true });
  const timing = spec.timing!;
  const byText = new Map(
    spec.script.map((s, i) => {
      const beat = timing.beats[i]!;
      const words = beat.words.map((w) => ({
        text: w.text,
        startSec: w.startSec - beat.startSec,
        endSec: w.endSec - beat.startSec,
      }));
      return [s.narration, { words, durationSec: beat.endSec - beat.startSec }];
    }),
  );
  let n = 0;
  return {
    synthesize(text) {
      const known = byText.get(text);
      if (!known) return Promise.reject(new Error(`No timing for "${text}"`));
      n += 1;
      const wavPath = join(wavDir, `${n}.wav`);
      const ms = Math.round(known.durationSec * 1000);
      writeFileSync(wavPath, makeWav(new Array<number>(ms).fill(1000)));
      return Promise.resolve({ wavPath, ...known, words: [...known.words], cached: true });
    },
    close: () => Promise.resolve(),
  };
}

/** Run 3 as it stood before the round: its notes, plan and spec v4 (`edit`ed, for a variant). */
function seedRun(edit: (spec: RenderableVideoSpec) => RenderableVideoSpec = (s) => s): {
  runId: number;
  specVersionId: number;
  spec: RenderableVideoSpec;
} {
  const topic = createTopic(t.db, fixture.topic);
  const series = listSeries(t.db).find((s) => s.tag === fixture.seriesTag)!;
  const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId: topic.id, seriesId: series.id });
  const research = startRunStep(t.db, { runId: run.id, stage: 'research' });
  const researchInput = researchInputPath(run.id, research.id);
  setRunStepInput(
    t.db,
    research.id,
    writeDataJson(t.dataDir, researchInput, fixture.researchInput),
  );
  const notes = researchNotesPath(run.id, research.id);
  finishRunStep(t.db, research.id, writeDataJson(t.dataDir, notes, fixture.notes));
  const direct = startRunStep(t.db, { runId: run.id, stage: 'direct' });
  const directInput = { ...fixture.directInput, researchStepId: research.id };
  const directPath = directInputPath(run.id, direct.id);
  setRunStepInput(t.db, direct.id, writeDataJson(t.dataDir, directPath, directInput));
  const plan = directPlanPath(run.id, direct.id);
  finishRunStep(t.db, direct.id, writeDataJson(t.dataDir, plan, fixture.plan));
  const spec = edit(validateRenderableVideoSpec(fixture.spec).spec!);
  const saved = saveSpecVersion(t.db, t.dataDir, { runId: run.id, spec, createdBy: 'agent' });
  return { runId: run.id, specVersionId: saved.version.id, spec };
}

/** The round's repair with these Generator answers per beat. */
async function repairWith(
  answers: { b5: string[]; b6: string[] },
  variant: {
    edit?: (spec: RenderableVideoSpec) => RenderableVideoSpec;
    requests?: typeof fixture.requests;
  } = {},
) {
  const { runId, specVersionId, spec } = seedRun(variant.edit);
  const llm = createLlmClient({
    db: t.db,
    dataDir: t.dataDir,
    llm: settings.llm,
    transport: dryRunTransport({
      generator: { b5: answers.b5.map(answer), b6: answers.b6.map(answer) },
    }),
  });
  const result = await repairBeats(
    { db: t.db, dataDir: t.dataDir, llm, prompts, tts: specTts(spec) },
    {
      runId,
      specVersionId,
      requests: variant.requests ?? fixture.requests,
      signal: new AbortController().signal,
      log: () => undefined,
    },
  );
  const saved = getSpecVersion(t.db, result.specVersionId)!;
  const after = readDataJson(t.dataDir, saved.jsonPath) as RenderableVideoSpec;
  return { runId, before: spec, after, result };
}

const sceneOf = (spec: RenderableVideoSpec, beatId: string) =>
  spec.scenes.find((s) => s.beatId === beatId)!;

/** Every beat but `changed` keeps its script and board byte for byte. */
function othersKept(before: RenderableVideoSpec, after: RenderableVideoSpec, changed: string[]) {
  for (const beat of before.story.beats.filter((b) => !changed.includes(b.id))) {
    expect(sceneOf(after, beat.id)).toEqual(sceneOf(before, beat.id));
    expect(after.script.find((s) => s.beatId === beat.id)).toEqual(
      before.script.find((s) => s.beatId === beat.id),
    );
  }
}

const fallbacksOf = (runId: number, result: RepairResult) =>
  readStepFallbacks(t.dataDir, { id: result.stepId, runId, stage: 'repair' }).map((f) => [
    f.code,
    f.path,
  ]);

describe('repairs on reliability-2 run 3 (its saved round)', () => {
  it('as saved: b5 is redrawn and b6 redrawn on its own board, both saved in one version', async () => {
    const { runId, before, after, result } = await repairWith(fixture.answers);
    expect(result.created).toBe(true);
    expect(result.beats).toEqual([
      { beatId: 'b5', script: 'kept', board: 'redrawn' },
      { beatId: 'b6', script: 'kept', board: 'redrawn' },
    ]);
    expect(result.requests?.map((r) => [r.beatId, r.outcome])).toEqual([
      ['b5', 'changed'],
      ['b6', 'changed'],
    ]);
    // b5 on its second answer; b6, checked on its own board, on its second answer too.
    expect(
      listRunLlmCalls(t.db, runId).map((c) => [c.attempt, c.error?.match(/\[(\w+)\]/)?.[1]]),
    ).toEqual([
      [0, 'recover_without_reject'],
      [1, undefined],
      [0, 'text_covered'],
      [1, undefined],
    ]);
    // b6 stays split, marked as the generate job split it, with the reviewer's fixes.
    const b6 = sceneOf(after, 'b6');
    expect(b6.continuesPrevious).toBe(false);
    expect(b6.layoutMode).toBe(sceneOf(before, 'b6').layoutMode);
    expect(b6.fallback).toEqual({ kind: 'split', codes: ['text_too_small'] });
    expect(b6.elements.map((e) => e.id)).toEqual([
      'disk',
      'row',
      'redo',
      'log_reused',
      'copy_back',
    ]);
    expect(b6.elements.find((e) => e.id === 'log_reused')?.props).toMatchObject({
      pin: { to: 'disk' },
    });
    expect(b6.elements.find((e) => e.id === 'copy_back')?.props).toMatchObject({
      label: 'COPY BACK',
    });
    // The Generator saw b6 as the plan has it, as when the generate job drew it.
    const step = doneBeatSteps(t.db, runId, 'generate', 'b6')[0]!;
    const input = GeneratorBeatInputSchema.parse(readDataJson(t.dataDir, step.inputPath!));
    expect(input.reason).toBe('regenerate');
    const prompt = JSON.stringify(
      readDataJson(t.dataDir, listRunLlmCalls(t.db, runId)[2]!.promptPath),
    );
    expect(prompt).toContain('ON SCREEN');
    othersKept(before, after, ['b5', 'b6']);
    expect(fallbacksOf(runId, result)).toEqual([]);
  });

  it('a redraw still invalid after its repairs keeps its board; the rest of the round is saved', async () => {
    const [invalid] = fixture.answers.b5;
    const { runId, before, after, result } = await repairWith({
      b5: [invalid!, invalid!, invalid!],
      b6: fixture.answers.b6,
    });
    expect(result.created).toBe(true);
    const reason: unknown = expect.stringMatching(/^the Generator could not make a valid change: /);
    expect(result.beats).toEqual([
      { beatId: 'b5', script: 'kept', board: 'kept', redrawFailed: reason },
      { beatId: 'b6', script: 'kept', board: 'redrawn' },
    ]);
    expect(result.requests).toEqual([
      expect.objectContaining({ beatId: 'b5', outcome: 'unchanged', reason }),
      expect.objectContaining({ beatId: 'b6', outcome: 'changed' }),
    ]);
    expect(sceneOf(after, 'b5')).toEqual(sceneOf(before, 'b5'));
    expect(sceneOf(after, 'b6')).not.toEqual(sceneOf(before, 'b6'));
    othersKept(before, after, ['b6']);
    expect(fallbacksOf(runId, result)).toEqual([['board_kept_earlier', '$.scenes[4]']]);
  });

  it('a kept_best redraw no better than the board it had keeps that board (fix C)', async () => {
    const [crowded] = fixture.answers.b6;
    const { runId, before, after, result } = await repairWith({
      b5: fixture.answers.b5,
      b6: [crowded!, crowded!, crowded!],
    });
    // The crowded answer leaves text_covered; b6's split board had no blocking issue.
    const reason: unknown = expect.stringMatching(
      /^its redraw kept its best answer \(text_covered\), with 1 blocking issue\(s\) against 0/,
    );
    expect(result.beats).toEqual([
      { beatId: 'b5', script: 'kept', board: 'redrawn' },
      { beatId: 'b6', script: 'kept', board: 'kept', redrawFailed: reason },
    ]);
    expect(sceneOf(after, 'b6')).toEqual(sceneOf(before, 'b6'));
    expect(fallbacksOf(runId, result)).toEqual([['board_kept_earlier', '$.scenes[5]']]);
  });

  it('a kept_best redraw replaces a board with more blocking issues (b6 after b5)', async () => {
    const [crowded] = fixture.answers.b6;
    // b6's board made worse: nothing enters on a word, no motion, no focus. Only b5 is asked
    // for; b6 then fails against b5's new board and is redrawn as its dependent.
    const worse = (spec: RenderableVideoSpec): RenderableVideoSpec => ({
      ...spec,
      scenes: spec.scenes.map((s) => (s.beatId === 'b6' ? { ...s, events: [], focus: [] } : s)),
    });
    const { runId, after, result } = await repairWith(
      { b5: fixture.answers.b5, b6: [crowded!, crowded!, crowded!] },
      { edit: worse, requests: fixture.requests.filter((r) => r.beatId === 'b5') },
    );
    const fallback = { kind: 'kept_best', codes: ['text_covered'] };
    expect(result.beats).toEqual([
      { beatId: 'b5', script: 'kept', board: 'redrawn' },
      { beatId: 'b6', script: 'kept', board: 'redrawn', fallback },
    ]);
    expect(sceneOf(after, 'b6')).toMatchObject({ continuesPrevious: false, fallback });
    expect(fallbacksOf(runId, result)).toEqual([['board_kept_best', '$.scenes[5]']]);
  });
});
