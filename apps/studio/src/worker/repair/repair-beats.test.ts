import { join } from 'node:path';
import { beatCheckWarnings } from '@explainer-studio/renderer/catalog';
import {
  GeneratorOutputSchema,
  remapAnchors,
  sentenceStartIndexes,
  SettingsSchema,
  type GeneratorOutput,
  type RenderableVideoSpec,
  type RepairRequest,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDataJson } from '#core/data-files.ts';
import { enqueueJob, listRunJobs } from '#core/db/repositories/jobs.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { getSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { createTestDb, type TestDb } from '#core/db/testing.ts';
import { readStepFallbacks } from '#core/services/fallbacks.ts';
import { saveSpecVersion } from '#core/services/spec-versions.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import {
  fixtureResponsesDir,
  fixtureRunSettings,
  fixtureTopic,
  type FixtureTopicId,
} from '../agents/fixture-topics.ts';
import {
  fixtureGeneratedSpec,
  recordedBoards,
  recordedScript,
} from '../agents/generator/testing.ts';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { seedRunWithUploads } from '../agents/researcher/testing.ts';
import { DIRECT_JOB_TYPE, directJobHandler } from '../jobs/direct.ts';
import { ingestJobHandler } from '../jobs/ingest.ts';
import { createJobRegistry } from '../jobs/registry.ts';
import { RESEARCH_JOB_TYPE, researchJobHandler } from '../jobs/research.ts';
import { createLlmClient } from '../llm/client.ts';
import {
  dryRunTransport,
  recordedInOrder,
  type DryRunFixtures,
  type DryRunResponse,
} from '../llm/dry-run.ts';
import { runNextJob } from '../runner.ts';
import { repairBeats, type RepairResult } from './repair-beats.ts';
import { fixtureTts, type FixtureTts } from './testing.ts';

const prompts = loadPromptTemplates(join(findWorkspaceRoot(import.meta.dirname), PROMPTS_DIR));
const settings = SettingsSchema.parse({});
const chain = (topic: FixtureTopicId) => ({
  researcher: recordedInOrder(fixtureResponsesDir('researcher', topic), 'researcher'),
  director: recordedInOrder(fixtureResponsesDir('director', topic), 'director'),
});

let t: TestDb;
let tts: FixtureTts;

beforeEach(() => {
  t = createTestDb();
  tts = fixtureTts('rate-limiter', join(t.dataDir, 'fake-tts'));
});

afterEach(() => t.cleanup());

const answer = (value: unknown): DryRunResponse => ({
  content: JSON.stringify(value),
  servedModel: 'recorded',
  finishReason: 'stop',
  usage: null,
});

function client(fixtures: DryRunFixtures, topic: FixtureTopicId = 'rate-limiter') {
  return createLlmClient({
    db: t.db,
    dataDir: t.dataDir,
    llm: settings.llm,
    transport: dryRunTransport({ ...chain(topic), ...fixtures }),
  });
}

/** A fixture topic's run with research and plan replayed, and its finished spec as v1. */
async function fixtureRun(
  topic: FixtureTopicId = 'rate-limiter',
  edit: (spec: RenderableVideoSpec) => void = () => undefined,
): Promise<{ runId: number; specVersionId: number }> {
  const llm = client({}, topic);
  const deps = { db: t.db, dataDir: t.dataDir, llm, prompts, settings };
  const reg = createJobRegistry([
    ingestJobHandler(deps),
    researchJobHandler(deps),
    directJobHandler(deps),
  ]);
  const fixture = fixtureTopic(topic);
  const { runId } = seedRunWithUploads(t.db, t.dataDir, fixture.topic, fixture.sourceFiles, {
    seriesTag: fixture.seriesTag,
    settings: fixtureRunSettings(),
  });
  const next = () =>
    runNextJob({ db: t.db, registry: reg, workerId: 't', signal: new AbortController().signal });
  await next();
  for (const type of [RESEARCH_JOB_TYPE, DIRECT_JOB_TYPE]) {
    enqueueJob(t.db, { type, runId });
    await next();
  }
  expect(listRunJobs(t.db, runId).every((j) => j.status === 'done')).toBe(true);
  const spec = structuredClone(fixtureGeneratedSpec(topic));
  edit(spec);
  const saved = saveSpecVersion(t.db, t.dataDir, { runId, spec, createdBy: 'agent' });
  return { runId, specVersionId: saved.version.id };
}

/** The Scriptwriter's recorded beat with a new narration, as a one-beat answer. */
function revisedBeat(
  beatId: string,
  from: string,
  to: string,
  topic: FixtureTopicId = 'rate-limiter',
): DryRunResponse {
  const beat = recordedScript(topic).script.find((b) => b.beatId === beatId)!;
  expect(beat.narration).toContain(from);
  return answer({ script: [{ ...beat, narration: beat.narration.replace(from, to) }] });
}

const boardRequest = (beatId: string): RepairRequest => ({
  beatId,
  owner: 'generator',
  fields: ['board'],
  issues: [{ code: 'focus_missing', message: '<example-message>' }],
});

const narrationRequest = (beatId: string): RepairRequest => ({
  beatId,
  owner: 'scriptwriter',
  fields: ['narration'],
  issues: [{ code: 'beat_over_target', message: '<example-message>' }],
});

function repair(
  fixtures: DryRunFixtures,
  runId: number,
  specVersionId: number,
  requests: RepairRequest[],
  topic: FixtureTopicId = 'rate-limiter',
) {
  const llm = client(fixtures, topic);
  return repairBeats(
    { db: t.db, dataDir: t.dataDir, llm, prompts, tts: tts.provider },
    { runId, specVersionId, requests, signal: new AbortController().signal, log: () => undefined },
  );
}

const fallbacksOf = (runId: number, result: RepairResult) =>
  readStepFallbacks(t.dataDir, { id: result.stepId, runId, stage: 'repair' }).map((f) => [
    f.code,
    f.path,
  ]);

const generatorPrompt = (runId: number, n = 0) =>
  JSON.stringify(
    readDataJson(
      t.dataDir,
      listRunLlmCalls(t.db, runId).filter((c) => c.role === 'generator')[n]!.promptPath,
    ),
  );

const savedSpec = (id: number) =>
  readDataJson(t.dataDir, getSpecVersion(t.db, id)!.jsonPath) as RenderableVideoSpec;

const roleCalls = (runId: number, role: string) =>
  listRunLlmCalls(t.db, runId).filter((c) => c.role === role).length;

/** Each beat's script and board, for comparing beats a repair should not touch. */
const beatParts = (spec: RenderableVideoSpec, beatId: string) =>
  JSON.stringify([
    spec.script.find((s) => s.beatId === beatId),
    spec.scenes.find((s) => s.beatId === beatId),
  ]);

const TRIM = ['In March twenty twenty-five, Larkspur', 'Larkspur'] as const;

describe('repairBeats', () => {
  it('trims a narration whose anchors all survive: remapped, no Generator call', async () => {
    const { runId, specVersionId } = await fixtureRun();
    const before = savedSpec(specVersionId);
    const result = await repair(
      { scriptwriter: [revisedBeat('beat1', ...TRIM)] },
      runId,
      specVersionId,
      [narrationRequest('beat1')],
    );
    expect(result.beats).toEqual([
      expect.objectContaining({ beatId: 'beat1', script: 'revised', board: 'remapped' }),
    ]);
    expect(roleCalls(runId, 'generator')).toBe(0);
    expect(roleCalls(runId, 'scriptwriter')).toBe(1);
    const after = savedSpec(result.specVersionId);
    expect(after.script[0]?.narration.startsWith('Larkspur Pay checkout failed')).toBe(true);
    // Every anchor moved back by the four words the trim removed.
    const shift = (spec: RenderableVideoSpec) =>
      spec.scenes[0]!.events.map((e) => (e.at.type === 'word' ? e.at.index : -1));
    expect(shift(after)).toEqual(shift(before).map((i) => i - 4));
    for (const beat of before.story.beats.slice(1)) {
      expect(beatParts(after, beat.id)).toBe(beatParts(before, beat.id));
    }
    // Only the changed narration was new to the TTS; the rest were cache hits.
    expect(tts.calls.filter((text) => !before.script.some((s) => s.narration === text))).toEqual([
      after.script[0]?.narration,
    ]);
  });

  it('writes a reworded tag onto the board in place: no Generator call, narration untouched', async () => {
    // Step (e) of the simpler-beginner plan: beat1 draws "too much traffic" and never says
    // "traffic", and the fix is a tag in the words its narration already has.
    const { runId, specVersionId } = await fixtureRun();
    const before = savedSpec(specVersionId);
    const beat = recordedScript('rate-limiter').script[0]!;
    const result = await repair(
      {
        scriptwriter: [
          answer({ script: [{ ...beat, tags: ['checkout failing', 'requests fail'] }] }),
        ],
      },
      runId,
      specVersionId,
      [
        {
          beatId: 'beat1',
          owner: 'scriptwriter',
          fields: ['tags', 'narration'],
          issues: [{ code: 'tag_not_spoken', message: '<example-message>' }],
        },
      ],
    );
    expect(result.beats).toEqual([
      expect.objectContaining({ beatId: 'beat1', script: 'revised', board: 'remapped' }),
    ]);
    expect(roleCalls(runId, 'generator')).toBe(0);
    const after = savedSpec(result.specVersionId);
    expect(after.script[0]?.tags).toEqual(['checkout failing', 'requests fail']);
    // The tag is drawn as written, on the host and in the place the board already gave it.
    const tags = (spec: RenderableVideoSpec) =>
      spec.scenes[0]!.elements.filter((e) => e.primitive === 'tag');
    expect(tags(after).map((e) => e.props['text'])).toEqual(['checkout failing', 'requests fail']);
    expect(tags(after).map((e) => JSON.stringify({ ...e, props: {} }))).toEqual(
      tags(before).map((e) => JSON.stringify({ ...e, props: {} })),
    );
    expect(after.scenes[0]?.events).toEqual(before.scenes[0]?.events);
    // The narration did not change, so nothing was synthesised again.
    expect(after.script[0]?.narration).toBe(before.script[0]?.narration);
    expect(tts.calls.filter((text) => !before.script.some((s) => s.narration === text))).toEqual(
      [],
    );
    for (const other of before.story.beats.slice(1)) {
      expect(beatParts(after, other.id)).toBe(beatParts(before, other.id));
    }
  });

  it('redraws a beat that lost an anchored word, then the later beat its new board broke', async () => {
    const { runId, specVersionId } = await fixtureRun();
    const before = savedSpec(specVersionId);
    const boards = recordedBoards('rate-limiter');
    const result = await repair(
      {
        scriptwriter: [
          revisedBeat(
            'beat3',
            'a client gets twenty-four times its limit.',
            'a client gets far more than its limit.',
          ),
        ],
        generator: {
          beat3: [answer(renamedStore(shiftedBoard(boards.beat3!, 17, 1)))],
          beat4: [answer(renamedStore(boards.beat4!))],
        },
      },
      runId,
      specVersionId,
      [narrationRequest('beat3')],
    );
    expect(result.beats.map((b) => [b.beatId, b.script, b.board, b.lost])).toEqual([
      ['beat3', 'revised', 'redrawn', ['twenty-four']],
      ['beat4', 'kept', 'redrawn', undefined],
    ]);
    expect(roleCalls(runId, 'generator')).toBe(2);
    const after = savedSpec(result.specVersionId);
    expect(after.scenes[2]?.elements.map((e) => e.id)).toContain('shared_store');
    for (const beat of before.story.beats.filter((b) => b.id !== 'beat3' && b.id !== 'beat4')) {
      expect(beatParts(after, beat.id)).toBe(beatParts(before, beat.id));
    }
  });

  it('puts back the narration of a beat that lost an anchor when its board cannot be redrawn', async () => {
    const { runId, specVersionId } = await fixtureRun();
    const before = savedSpec(specVersionId);
    // An event on an element the board does not have: invalid, and no layout fallback applies.
    const broken = shiftedBoard(recordedBoards('rate-limiter').beat3!, 17, 1);
    broken.events.push({ at: { type: 'word', index: 0 }, action: 'pulse', targets: ['ghost'] });
    const result = await repair(
      {
        scriptwriter: [
          revisedBeat(
            'beat3',
            'a client gets twenty-four times its limit.',
            'a client gets far more than its limit.',
          ),
        ],
        generator: { beat3: [answer(broken), answer(broken), answer(broken)] },
      },
      runId,
      specVersionId,
      [narrationRequest('beat3')],
    );
    const reason: unknown = expect.stringMatching(
      /^the Generator could not make a valid change: .*; its narration revision was put back$/,
    );
    expect(result.beats).toEqual([
      {
        beatId: 'beat3',
        script: 'kept',
        board: 'kept',
        lost: ['twenty-four'],
        redrawFailed: reason,
      },
    ]);
    expect(result.requests).toEqual([
      expect.objectContaining({ beatId: 'beat3', outcome: 'unchanged' }),
    ]);
    expect(result.requests?.[0]?.reason).toContain('its narration revision was put back');
    expect(roleCalls(runId, 'generator')).toBe(3);
    const after = savedSpec(result.specVersionId);
    for (const beat of before.story.beats) {
      expect(beatParts(after, beat.id)).toBe(beatParts(before, beat.id));
    }
  });

  describe('a redraw the later beats of its board build on', () => {
    it('is told which ids it must keep', async () => {
      const { runId, specVersionId } = await fixtureRun();
      const boards = recordedBoards('rate-limiter');
      const result = await repair(
        {
          generator: {
            beat3: [answer(renamedStore(boards.beat3!))],
            beat4: [answer(renamedStore(boards.beat4!))],
          },
        },
        runId,
        specVersionId,
        [boardRequest('beat3')],
      );
      // beat4 continues beat3's board and acts on its store, so beat3's redraw is told to keep
      // that id; the ids only beat3 uses are its own to change.
      const prompt = generatorPrompt(runId);
      expect(prompt).toContain('## KEEP (later beats of this board act on these ids');
      expect(prompt).toContain('store_node');
      expect(prompt).toContain('never rename it, drop it, or fold it into another element');
      expect(result.beats.map((b) => [b.beatId, b.board])).toEqual([
        ['beat3', 'redrawn'],
        ['beat4', 'redrawn'],
      ]);
      expect(savedSpec(result.specVersionId).scenes[2]?.elements.map((e) => e.id)).toContain(
        'shared_store',
      );
    });

    it('keeps its earlier board when the redraw still breaks a later beat', async () => {
      // Run #5's failure: the redraw renames the element beat4 points at, and beat4 cannot be
      // redrawn, so its earlier board still names the old id. Nothing is saved, the finding
      // stays on beat3, and the repair returns instead of failing the run.
      const { runId, specVersionId } = await fixtureRun();
      const before = savedSpec(specVersionId);
      const boards = recordedBoards('rate-limiter');
      const stale = answer(boards.beat4!);
      const result = await repair(
        {
          generator: {
            beat3: [answer(renamedStore(boards.beat3!))],
            beat4: [stale, stale, stale],
          },
        },
        runId,
        specVersionId,
        [boardRequest('beat3')],
      );
      expect(result.beats).toEqual([
        {
          beatId: 'beat3',
          script: 'kept',
          board: 'kept',
          redrawFailed: expect.stringMatching(
            /^its redraw left beat beat4 \[unknown_reference, unknown_element\] with nothing to point at$/,
          ) as unknown,
        },
        {
          beatId: 'beat4',
          script: 'kept',
          board: 'kept',
          redrawFailed: expect.stringMatching(
            /^the Generator could not make a valid change: /,
          ) as unknown,
        },
      ]);
      expect(result.requests).toEqual([
        expect.objectContaining({
          beatId: 'beat3',
          outcome: 'unchanged',
          reason: expect.stringContaining('its redraw left beat beat4') as unknown,
        }),
      ]);
      expect(fallbacksOf(runId, result)).toEqual([
        ['board_kept_earlier', '$.scenes[2]'],
        ['board_kept_earlier', '$.scenes[3]'],
      ]);
      const after = savedSpec(result.specVersionId);
      for (const beat of before.story.beats) {
        expect(beatParts(after, beat.id)).toBe(beatParts(before, beat.id));
      }
    });
  });

  it('resumes after a crash, reusing the finished revision, and reruns as a no-op', async () => {
    const { runId, specVersionId } = await fixtureRun();
    const trimmed = recordedScript('rate-limiter').script[0]!.narration.replace(...TRIM);
    tts.failOnce(trimmed);
    const fixtures = { scriptwriter: [revisedBeat('beat1', ...TRIM)] };
    await expect(
      repair(fixtures, runId, specVersionId, [narrationRequest('beat1')]),
    ).rejects.toThrow('TTS crashed');
    expect(roleCalls(runId, 'scriptwriter')).toBe(1);
    const resumed = await repair(fixtures, runId, specVersionId, [narrationRequest('beat1')]);
    expect(roleCalls(runId, 'scriptwriter')).toBe(1);
    expect(resumed.created).toBe(true);
    const again = await repair(fixtures, runId, specVersionId, [narrationRequest('beat1')]);
    expect(roleCalls(runId, 'scriptwriter')).toBe(1);
    expect(again.created).toBe(false);
    expect(again.version).toBe(resumed.version);
  });

  describe('a remapped board that gains a warning', () => {
    beforeEach(() => {
      tts = fixtureTts('tokenizer', join(t.dataDir, 'fake-tts'));
    });

    it('is drawn again once, with the warning as feedback', async () => {
      const { runId, specVersionId } = await fixtureRun('tokenizer');
      const result = await repair(
        {
          scriptwriter: [revisedBeat('b7', ...B7_REWRITE, 'tokenizer')],
          generator: { b7: [answer(remappedB7({ clearCard: true }))] },
        },
        runId,
        specVersionId,
        [narrationRequest('b7')],
        'tokenizer',
      );
      expect(result.beats).toEqual([
        expect.objectContaining({ beatId: 'b7', script: 'revised', board: 'redrawn' }),
      ]);
      const calls = listRunLlmCalls(t.db, runId).filter((c) => c.role === 'generator');
      expect(calls).toHaveLength(1);
      expect(JSON.stringify(readDataJson(t.dataDir, calls[0]!.promptPath))).toContain(
        '$.events[1].at: This change happens during the final beat',
      );
      expect(beatCheckWarnings(savedSpec(result.specVersionId))).toEqual([]);
    });

    it('keeps the remapped board when the redraw cannot clear it: the warning goes to the gate', async () => {
      const { runId, specVersionId } = await fixtureRun('tokenizer');
      const unfixed = answer(remappedB7({ clearCard: false }));
      const result = await repair(
        {
          scriptwriter: [revisedBeat('b7', ...B7_REWRITE, 'tokenizer')],
          generator: { b7: [unfixed, unfixed, unfixed] },
        },
        runId,
        specVersionId,
        [narrationRequest('b7')],
        'tokenizer',
      );
      expect(result.beats).toEqual([
        expect.objectContaining({ beatId: 'b7', script: 'revised', board: 'remapped' }),
      ]);
      expect(roleCalls(runId, 'generator')).toBe(3);
      expect(beatCheckWarnings(savedSpec(result.specVersionId)).map((w) => w.code)).toEqual([
        'events_under_ending_card',
      ]);
    });

    it('is not drawn again for a warning it already had', async () => {
      const { runId, specVersionId } = await fixtureRun('tokenizer', (spec) => {
        // An event on "Paris", in the last sentence: the warning is there before the repair.
        spec.scenes[6]!.events[1]!.at = { type: 'word', index: 23 };
      });
      expect(beatCheckWarnings(savedSpec(specVersionId)).map((w) => w.code)).toEqual([
        'events_under_ending_card',
      ]);
      const result = await repair(
        { scriptwriter: [revisedBeat('b7', 'So Corrowby counts', 'Corrowby counts', 'tokenizer')] },
        runId,
        specVersionId,
        [narrationRequest('b7')],
        'tokenizer',
      );
      expect(result.beats).toEqual([
        expect.objectContaining({ beatId: 'b7', script: 'revised', board: 'remapped' }),
      ]);
      expect(roleCalls(runId, 'generator')).toBe(0);
    });
  });
});

/** The live tokenizer run's b7 fix: board events move into the sentence the ending card covers. */
const B7_REWRITE = [
  ', and writes budgets in tokens per language. That reply with Paris now fits.',
  '. Prompt and reply budgets are written in tokens, with cost reports per language.',
] as const;

/**
 * The recorded b7 board with its anchors moved onto the rewritten narration (what the repair's
 * remap makes), and with `clearCard` its events in the last sentence moved to the word before it
 * (a good redraw).
 */
function remappedB7({ clearCard }: { clearCard: boolean }): GeneratorOutput {
  const board = recordedBoards('tokenizer').b7!;
  const spec = fixtureGeneratedSpec('tokenizer');
  const before = spec.script[6]!.narration;
  const after = before.replace(...B7_REWRITE);
  const remap = remapAnchors(spec.scenes[6]!, before, after);
  if (!remap.ok) throw new Error('b7 lost an anchor');
  const lastSentence = sentenceStartIndexes(after).at(-1) ?? 0;
  const events = remap.scene.events.map((e) =>
    clearCard && e.at.type === 'word' && e.at.index >= lastSentence
      ? { ...e, at: { ...e.at, index: lastSentence - 1 } }
      : e,
  );
  return GeneratorOutputSchema.parse({ ...board, events, patterns: remap.scene.patterns });
}

/** The recorded board with word anchors from `from` on moved by `by` (a narration grew). */
function shiftedBoard(board: GeneratorOutput, from: number, by: number): GeneratorOutput {
  const copy = structuredClone(board);
  for (const event of copy.events) {
    if (event.at.type === 'word' && event.at.index > from) event.at.index += by;
  }
  return copy;
}

/** The board with the shared store's element renamed: what the next beat of the board uses. */
function renamedStore(board: GeneratorOutput): GeneratorOutput {
  const json = JSON.stringify(board).replaceAll('"store_node"', '"shared_store"');
  return JSON.parse(json) as GeneratorOutput;
}
