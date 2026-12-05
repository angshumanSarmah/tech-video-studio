import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  curatorCodeChecks,
  curatorScriptProblems,
  DEFAULT_REGISTRIES,
  type CuratorCheckContext,
} from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  bareSourceNames,
  BeatScriptSchema,
  BeatSceneSchema,
  CuratorIssueSchema,
  DEFAULT_VIDEO_SETTINGS,
  planOfSpec,
  PreviousStatusSchema,
  RepairRequestSchema,
  ResearchNotesSchema,
  SettingsSchema,
  validateRenderableVideoSpec,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readDataJson } from '#core/data-files.ts';
import { createRun } from '#core/db/repositories/runs.ts';
import { listSeries } from '#core/db/repositories/series.ts';
import { getSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { createTopic } from '#core/db/repositories/topics.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '#core/db/testing.ts';
import { saveSpecVersion } from '#core/services/spec-versions.ts';
import { findWorkspaceRoot } from '#core/workspace-root.ts';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import type { ScriptwriterCheckDeps } from '#core/agents/scriptwriter/check.ts';
import { blockingPerBeat, crossBeatBlame, mergeRoundReview } from '../agents/curator/loop.ts';
import { reviseCheck } from '../agents/scriptwriter/revise.ts';
import { createLlmClient } from '../llm/client.ts';
import { dryRunTransport } from '../llm/dry-run.ts';
import { makeWav } from '../render/testing.ts';
import { restoreBeats, type RepairDeps } from '../repair/repair-beats.ts';
import type { TtsProvider } from '../tts/provider.ts';
import { keepBest, worseBeats, type Standing } from './keep-best.ts';

/**
 * reliability-2 run 4's first Curator round (fix C): requests on b1 and b3 (the Generator: a tag
 * on the wrong card) and b2 (the Scriptwriter: a wrong simplification). The round fixed all
 * three, but b2's new narration no longer named "retries with backoff", so `topic_not_defined`
 * stood on b1, the first beat: b1 counted one more blocking issue, and keep-best put the whole
 * b1-b3 board back, losing b2's and b3's fixes (`no_progress`). Saved: spec v4, what v5 changed
 * (b2's script, b1-b3's boards, the timing), the notes, sources and references the checks read,
 * the first review, the second round's story pass, and b2's revision with its request.
 */
const FixtureSchema = z.object({
  runId: z.number(),
  topic: z.object({ title: z.string(), notes: z.string() }),
  seriesTag: z.string(),
  notes: ResearchNotesSchema,
  sources: z.array(z.object({ sourceId: z.number(), title: z.string(), origin: z.string() })),
  references: z.array(z.object({ slug: z.string(), names: z.array(z.unknown()) })),
  recent: z.object({
    combos: z.array(z.string()),
    patterns: z.array(z.string()),
    structures: z.array(z.unknown()),
  }),
  spec: z.unknown(),
  repaired: z.object({
    script: z.array(BeatScriptSchema),
    scenes: z.array(BeatSceneSchema),
    timing: z.unknown(),
  }),
  firstReview: z.array(CuratorIssueSchema),
  secondReview: z.object({
    issues: z.array(CuratorIssueSchema),
    previous: z.array(PreviousStatusSchema),
  }),
  revise: z.object({ request: RepairRequestSchema, answer: z.unknown() }),
});

const fixture = FixtureSchema.parse(
  JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'reliability-2', 'run-4.json'), 'utf8'),
  ),
);
const prompts = loadPromptTemplates(join(findWorkspaceRoot(import.meta.dirname), PROMPTS_DIR));
const v4 = validateRenderableVideoSpec(fixture.spec).spec!;
const v5 = withRepair(v4);
const CHANGED = new Set(['b1', 'b2', 'b3']);
const video = { ...DEFAULT_VIDEO_SETTINGS, explanationLevel: 'beginner' as const };

/** v4 with the round's changes: v5 as the repair saved it. */
function withRepair(spec: RenderableVideoSpec): RenderableVideoSpec {
  const { script, scenes, timing } = fixture.repaired;
  const take = <T extends { beatId: string }>(now: readonly T[], next: readonly T[]) =>
    now.map((item) => next.find((n) => n.beatId === item.beatId) ?? item);
  return validateRenderableVideoSpec({
    ...spec,
    script: take(spec.script, script),
    scenes: take(spec.scenes, scenes),
    timing,
  }).spec!;
}

/** The Curator's check context as run 4's curate job built it. */
const checks: CuratorCheckContext = {
  theme: getTheme(),
  registries: DEFAULT_REGISTRIES,
  notes: fixture.notes,
  topicTitle: fixture.topic.title,
  series: { name: 'System Design', label: 'SYSTEM DESIGN' },
  channelHandle: null,
  video,
  pauses: { beatGapSec: 0, landingSec: 0 },
  recent: fixture.recent as CuratorCheckContext['recent'],
  sourceNames: bareSourceNames(fixture.sources),
  sources: fixture.sources,
  references: fixture.references as CuratorCheckContext['references'],
};
const findings = (spec: RenderableVideoSpec) => curatorCodeChecks(spec, checks);
const scriptCheck = (spec: RenderableVideoSpec) => curatorScriptProblems(spec, checks);

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

/** Narration as each version was timed: a beat's words and length from its timing layer. */
function specTts(...specs: RenderableVideoSpec[]): TtsProvider {
  const wavDir = join(t.dataDir, 'fake-tts');
  mkdirSync(wavDir, { recursive: true });
  const byText = new Map(
    specs.flatMap((spec) =>
      spec.script.map((s, i) => {
        const beat = spec.timing!.beats[i]!;
        const words = beat.words.map((w) => ({
          text: w.text,
          startSec: w.startSec - beat.startSec,
          endSec: w.endSec - beat.startSec,
        }));
        return [s.narration, { words, durationSec: beat.endSec - beat.startSec }] as const;
      }),
    ),
  );
  let n = 0;
  return {
    synthesize(text) {
      const known = byText.get(text);
      if (!known) return Promise.reject(new Error(`No timing for "${text}"`));
      n += 1;
      const wavPath = join(wavDir, `${n}.wav`);
      writeFileSync(
        wavPath,
        makeWav(new Array<number>(Math.round(known.durationSec * 1000)).fill(1000)),
      );
      return Promise.resolve({ wavPath, ...known, words: [...known.words], cached: true });
    },
    close: () => Promise.resolve(),
  };
}

/** Run 4 with v4 and v5 saved, and the standing before and after the round. */
function seedRound(): { runId: number; deps: RepairDeps; before: Standing; after: Standing } {
  const topic = createTopic(t.db, fixture.topic);
  const series = listSeries(t.db).find((s) => s.tag === fixture.seriesTag)!;
  const run = createRun(t.db, { app: TEST_APP_SETTINGS, topicId: topic.id, seriesId: series.id });
  const save = (spec: RenderableVideoSpec) =>
    saveSpecVersion(t.db, t.dataDir, { runId: run.id, spec, createdBy: 'agent' }).version;
  const saved4 = save(v4);
  const saved5 = save(v5);
  const llm = createLlmClient({
    db: t.db,
    dataDir: t.dataDir,
    llm: SettingsSchema.parse({}).llm,
    transport: dryRunTransport({}),
  });
  const deps: RepairDeps = { db: t.db, dataDir: t.dataDir, llm, prompts, tts: specTts(v4, v5) };
  const before: Standing = {
    spec: v4,
    specVersionId: saved4.id,
    version: saved4.version,
    code: findings(v4),
    issues: fixture.firstReview,
    claims: [],
  };
  const after: Standing = {
    spec: v5,
    specVersionId: saved5.id,
    version: saved5.version,
    code: findings(v5),
    issues: mergeRoundReview(fixture.firstReview, fixture.secondReview, CHANGED),
    claims: [],
  };
  return { runId: run.id, deps, before, after };
}

const loaded = (id: number) =>
  readDataJson(t.dataDir, getSpecVersion(t.db, id)!.jsonPath) as RenderableVideoSpec;
const sceneOf = (spec: RenderableVideoSpec, id: string) => spec.scenes.find((s) => s.beatId === id);
const scriptOf = (spec: RenderableVideoSpec, id: string) =>
  spec.script.find((s) => s.beatId === id);

describe('keep-best on reliability-2 run 4 (its saved round)', () => {
  it('blames topic_not_defined on b1 on b2, whose revision dropped the main term', () => {
    const { before, after } = seedRound();
    const fresh = after.code.filter((i) => i.severity === 'blocking');
    expect(fresh.map((i) => [i.code, i.path])).toEqual([
      ['topic_not_defined', '$.script[0].narration'],
    ]);
    const blame = crossBeatBlame({
      before: v4,
      after: v5,
      had: before.code,
      code: after.code,
      check: scriptCheck,
    });
    expect([...blame]).toEqual([['$.script[0].narration topic_not_defined', 'b2']]);
    // Without the blame, b1 came out worse (its new tag issue plus the finding): the old outcome.
    const was = blockingPerBeat(v4, before.code, before.issues);
    const unblamed = blockingPerBeat(v5, after.code, after.issues);
    expect([was.get('b1'), unblamed.get('b1')]).toEqual([1, 2]);
    expect(worseBeats({ before, after, changed: CHANGED, scriptCheck })).toEqual([]);
  });

  it("keeps the round: b2's and b3's fixes stay", async () => {
    const { runId, deps, before, after } = seedRound();
    const result = await keepBest(deps, {
      runId,
      before,
      after,
      changed: CHANGED,
      findings: (spec) => findings(spec),
      scriptCheck,
      signal: new AbortController().signal,
      log: () => undefined,
    });
    expect(result.restored).toEqual([]);
    expect(result.standing.specVersionId).toBe(after.specVersionId);
    for (const id of ['b2', 'b3']) {
      expect(sceneOf(result.standing.spec, id)).toEqual(sceneOf(v5, id));
      expect(scriptOf(result.standing.spec, id)).toEqual(scriptOf(v5, id));
    }
  });

  it("a continuing beat put back alone keeps its parent's new board (b5 on b4's)", async () => {
    const { runId, deps } = seedRound();
    // A round that changed b4's board (its transition) and b5's (its last pulse dropped), leaving
    // every element id as it was: b5 goes back on b4's new board.
    const changed = (spec: RenderableVideoSpec): RenderableVideoSpec => ({
      ...spec,
      scenes: spec.scenes.map((scene) => {
        if (scene.beatId === 'b4') return { ...scene, transitionIn: 'fade' as const };
        if (scene.beatId === 'b5') return { ...scene, events: scene.events.slice(0, -1) };
        return scene;
      }),
    });
    const current = changed(v4);
    const restored = await restoreBeats(deps, {
      runId,
      current,
      best: v4,
      beatIds: ['b5'],
      signal: new AbortController().signal,
    });
    expect(restored.beatIds).toEqual(['b5']);
    const spec = loaded(restored.specVersionId);
    expect(sceneOf(spec, 'b5')).toEqual(sceneOf(v4, 'b5'));
    expect(sceneOf(spec, 'b4')).toEqual(sceneOf(current, 'b4'));
  });

  it('a beat whose put-back would break its board goes back with the whole board', async () => {
    const { runId, deps } = seedRound();
    // b1's redraw renamed its database card (`db` to `inventory_db`): b2's earlier board points
    // at `db`, so it cannot go back alone on b1's new board.
    const restored = await restoreBeats(deps, {
      runId,
      current: v5,
      best: v4,
      beatIds: ['b2'],
      signal: new AbortController().signal,
    });
    expect(restored.beatIds).toEqual(['b1', 'b2', 'b3']);
    const spec = loaded(restored.specVersionId);
    for (const id of ['b1', 'b2', 'b3']) expect(sceneOf(spec, id)).toEqual(sceneOf(v4, id));
  });
});

describe("the Scriptwriter's revise check holds a beat to the cross-beat script rules", () => {
  const deps: ScriptwriterCheckDeps = {
    plan: planOfSpec(v4),
    notes: fixture.notes,
    topicTitle: fixture.topic.title,
    sourceNames: bareSourceNames(fixture.sources),
    sources: fixture.sources,
    references: [],
    level: 'beginner',
    wordsPerSec: video.wordsPerSec,
    pauses: { beatGapSec: 0, landingSec: 0 },
    spec: { id: v4.meta.id, series: v4.meta.series, formatOverride: v4.meta.format },
    hud: { seriesLabel: 'SYSTEM DESIGN', channelHandle: null },
  };

  it("run 4's b2 revision is told it leaves the main term unnamed on b1", () => {
    const issues = reviseCheck(deps, v4.script, fixture.revise.request)(fixture.revise.answer);
    const caused = issues.filter((i) => i.code === 'topic_not_defined');
    expect(caused).toEqual([
      expect.objectContaining({
        path: '$.script[0].narration',
        message: expect.stringMatching(
          /^This revision of beat "b2" breaks a rule on beat "b1": Neither "b1" nor "b2" names "retries with backoff"/,
        ) as unknown,
      }),
    ]);
  });

  it('b2 as it was raises nothing elsewhere', () => {
    const b2 = scriptOf(v4, 'b2')!;
    const issues = reviseCheck(deps, v4.script, fixture.revise.request)({ script: [b2] });
    expect(issues.filter((i) => i.code === 'topic_not_defined')).toEqual([]);
  });
});
