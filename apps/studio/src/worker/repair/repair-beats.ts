import { withRegistryChecks, type Registries } from '@explainer-studio/renderer/catalog';
import { referenceNamesToAvoid } from '#core/services/reference-retrieval.ts';
import type { ReferenceNames } from '@explainer-studio/shared';
import {
  bareSourceNames,
  boardFallbackCode,
  tagFixFallbacks,
  boardFallbackMessage,
  failedRequestOutcomes,
  measuredBeatLengths,
  planOfSpec,
  remapAnchors,
  remapScriptTags,
  requestOutcomes,
  ScriptwriterOutputSchema,
  validateRenderableVideoSpec,
  validateVideoSpec,
  VALIDITY_CHECK_CODES,
  wordBudgets,
  type BeatScene,
  type BeatScript,
  type DirectorPlan,
  type LlmUsage,
  type LogLevel,
  type RenderableVideoSpec,
  type RepairOutput,
  type RepairRequest,
  type ResearchInput,
  type ResearchNotes,
  type SpecError,
  type StepFallback,
  type StoryBeat,
  type TimingSettings,
  type VideoSpec,
} from '@explainer-studio/shared';
import { z } from 'zod';
import {
  readDataJson,
  repairInputPath,
  repairOutputPath,
  writeDataJson,
} from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import {
  failInterruptedSteps,
  failRunStep,
  finishRunStep,
  setRunStepInput,
  startRunStep,
} from '#core/db/repositories/run-steps.ts';
import { getRun, type Run } from '#core/db/repositories/runs.ts';
import { getSeries, seriesChannelHandle } from '#core/db/repositories/series.ts';
import { getTopic } from '#core/db/repositories/topics.ts';
import { NotFoundError } from '#core/errors.ts';
import { latestDirection } from '#core/services/direction.ts';
import { runPart, type RunPart } from '#core/services/parts.ts';
import { researchOfStep } from '#core/services/research-notes.ts';
import { pinnedSpecVersion, saveSpecVersion } from '#core/services/spec-versions.ts';
import { activeStyleRules } from '#core/services/style-rules.ts';
import { writeStepFallbacks } from '#core/services/fallbacks.ts';
import type { BeatStepContext } from '../agents/generator/beat-step.ts';
import { placeholderScene } from '../agents/generator/board.ts';
import { beatAncestors, beatDependents } from '../agents/generator/schedule.ts';
import { buildPrompt } from '#core/agents/prompt-builder.ts';
import { type PromptVariables } from '#core/agents/prompt-variables.ts';
import type { PromptTemplates } from '#core/agents/prompts/templates.ts';
import { styleRulesSection } from '#core/agents/sections.ts';
import type { ScriptwriterCheckDeps } from '#core/agents/scriptwriter/check.ts';
import type { ScriptwriterMessage } from '#core/agents/scriptwriter/input.ts';
import { reviseCheck, reviseUserMessage, spliceRevision } from '../agents/scriptwriter/revise.ts';
import {
  assetRegistries,
  beatBoardIssues,
  generatorStepContext,
  redrawBeat,
  redrawDependents,
  type Redrawn,
} from '../jobs/generate.ts';
import { formatIssues } from '#core/agents/answer.ts';
import type { LlmClient } from '../llm/client.ts';
import type { OutputIssue } from '#core/agents/types.ts';
import { synthesizeScript, timedSpec } from '../timing/narrate.ts';
import { timeNarration, type NarratedBeat } from '../timing/step.ts';
import { type TtsOptions } from '../tts/options.ts';
import type { TtsProvider } from '../tts/provider.ts';
import { inputHash, subStep, type StepScope } from './steps.ts';

/**
 * Repairing single beats of a finished spec (P1C.8 step 8; the Curator's repair loop and a gate's
 * "regenerate beat N" use it). In order:
 * 1. each Scriptwriter request: the beat revised in beat mode (`scriptwriter/revise.ts`), only
 *    its allowed fields taken (`repair_scope`);
 * 2. narration: every beat synthesised (unchanged beats are cache hits);
 * 3. each beat whose narration changed: its board's anchors remapped onto the new words
 *    (`remapAnchors`); a beat that lost an anchored word gets a placeholder board for now;
 * 4. boards, on an interim spec timed without its new boards' holds: a beat whose script tags
 *    were reworded has them rewritten on its board in place (`remapScriptTags`, so a
 *    `tag_not_spoken` fix costs no Generator call); a beat whose anchors could not move, with a
 *    Generator request, or whose board then fails its checks is drawn again (the regenerate
 *    path), then the later beats of its board that no longer pass; a remapped board's later
 *    beats are checked the same way. Generator requests' issues are its feedback;
 * 5. the spec re-timed (landing holds from the final boards) and saved as one version.
 * Beats not named keep their script and board byte for byte. One `run_steps` row for the repair
 * (stage `repair`) and one per sub-step (`steps.ts`): a repair run again with the same requests
 * reuses every finished step (and the Generator's beat steps), so a crash costs only the
 * unfinished part. Intermediate states live in step files; only the final spec is a version.
 */

export interface RepairDeps {
  readonly db: Db;
  readonly dataDir: string;
  readonly llm: LlmClient;
  readonly prompts: PromptTemplates;
  readonly tts: TtsProvider;
}

export interface RepairArgs {
  readonly runId: number;
  readonly specVersionId: number;
  readonly requests: readonly RepairRequest[];
  /** The gate decision this repair carries out (a person's beat regenerate), recorded in its input. */
  readonly decisionEventId?: number;
  readonly signal: AbortSignal;
  readonly log: (level: LogLevel, message: string) => void;
}

export interface RepairResult extends RepairOutput {
  /** The repair's own `run_steps` row. */
  readonly stepId: number;
}

/** Everything a repair reads, loaded once. */
interface RepairContext {
  readonly run: Run;
  readonly spec: RenderableVideoSpec;
  readonly version: number;
  readonly plan: DirectorPlan;
  readonly notes: ResearchNotes;
  readonly research: ResearchInput;
  readonly variables: PromptVariables;
  readonly pauses: TimingSettings;
  readonly ttsOptions: TtsOptions;
  readonly registries: Registries;
  readonly topic: { readonly title: string; readonly notes: string | null };
  readonly series: { readonly name: string; readonly label: string; readonly tag: string };
  readonly channelHandle: string | null;
  /** The active style rules of the repair's two agents, read once (P1C.10). */
  readonly styleRules: { readonly scriptwriter: string[]; readonly generator: string[] };
  /** Every ready reference's names to avoid (P1C.11): the originality check. */
  readonly references: readonly ReferenceNames[];
}

export async function repairBeats(deps: RepairDeps, args: RepairArgs): Promise<RepairResult> {
  const run = getRun(deps.db, args.runId);
  if (!run) throw new NotFoundError('run', args.runId);
  if (failInterruptedSteps(deps.db, run.id, 'repair') > 0) {
    args.log('warn', 'An earlier repair was interrupted; its finished steps are reused.');
  }
  const parent = startRunStep(deps.db, { runId: run.id, stage: 'repair' });
  try {
    const ctx = prepare(deps, run, args);
    setRunStepInput(
      deps.db,
      parent.id,
      writeDataJson(deps.dataDir, repairInputPath(run.id, parent.id), {
        specVersionId: args.specVersionId,
        version: ctx.version,
        requests: args.requests,
        styleRules: ctx.styleRules,
        ...(args.decisionEventId !== undefined ? { decisionEventId: args.decisionEventId } : {}),
      }),
    );
    const output = await repair(deps, args, ctx, parent.id);
    writeStepFallbacks(deps.dataDir, parent, repairFallbacks(ctx.spec, output));
    finishRunStep(
      deps.db,
      parent.id,
      writeDataJson(deps.dataDir, repairOutputPath(run.id, parent.id), output),
    );
    args.log('info', summarize(output, ctx.version));
    return { ...output, stepId: parent.id };
  } catch (error) {
    failRunStep(deps.db, parent.id, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

function prepare(deps: RepairDeps, run: Run, args: RepairArgs): RepairContext {
  const pinned = pinnedSpecVersion(deps.db, run.id, args.specVersionId);
  const validated = validateRenderableVideoSpec(readDataJson(deps.dataDir, pinned.jsonPath));
  if (!validated.ok)
    throw new Error(`Spec v${pinned.version} is not renderable: repair needs boards.`);
  const direction = latestDirection(deps.db, deps.dataDir, run.id);
  if (!direction) throw new Error('The run has no finished plan.');
  const research = researchOfStep(deps.db, deps.dataDir, direction.input.researchStepId);
  if (!research) throw new Error("The plan's research step has no finished notes.");
  const topic = getTopic(deps.db, run.topicId);
  if (!topic) throw new NotFoundError('topic', run.topicId);
  const series = getSeries(deps.db, run.seriesId);
  if (!series) throw new NotFoundError('series', run.seriesId);
  return {
    run,
    spec: validated.spec,
    version: pinned.version,
    plan: planOfSpec(validated.spec),
    notes: research.notes,
    research: research.input,
    variables: run.resolvedSettings.video,
    pauses: run.resolvedSettings.timing,
    ttsOptions: run.resolvedSettings.tts,
    registries: assetRegistries(deps.db, deps.dataDir, args.log),
    topic: { title: topic.title, notes: topic.notes },
    series: { name: series.name, label: series.label, tag: series.tag },
    channelHandle: seriesChannelHandle(deps.db, series.id),
    styleRules: {
      scriptwriter: activeStyleRules(deps.db, 'scriptwriter'),
      generator: activeStyleRules(deps.db, 'generator'),
    },
    references: referenceNamesToAvoid(deps.db, deps.dataDir),
  };
}

type Outcome = RepairOutput['beats'][number];

async function repair(
  deps: RepairDeps,
  args: RepairArgs,
  ctx: RepairContext,
  parentId: number,
): Promise<RepairOutput> {
  const scope: StepScope = { db: deps.db, dataDir: deps.dataDir, runId: ctx.run.id };
  const before = ctx.spec.script;
  let script: BeatScript[] = [...before];
  for (const req of args.requests.filter((r) => r.owner === 'scriptwriter')) {
    script = await revise(deps, args, ctx, scope, req, script);
  }
  const narrated = await narrate(deps, args, ctx, scope, script);
  const changed = new Set(
    script.filter((s, i) => s.narration !== before[i]?.narration).map((s) => s.beatId),
  );
  const remaps = await remapBoards(scope, ctx, script, changed);
  const interim = interimSpec(ctx, script, narrated, remaps);
  const outcomes = new Map<string, Outcome>();
  const boards = await redrawBoards(deps, args, ctx, interim, remaps, outcomes, script);
  const sound = soundBoards(ctx, { script, scenes: boards.scenes, outcomes }, args.log);
  const scenes = sound.scenes;
  const putBack = new Set([...boards.putBack, ...sound.putBack]);
  // A beat whose board was kept while its words changed keeps the words it was drawn for: its
  // anchors are on them (lost anchors the Generator could not redraw, or a board put back here).
  if (putBack.size > 0) {
    script = script.map((s, i) => (putBack.has(s.beatId) ? (before[i] ?? s) : s));
  }
  const timedOn =
    putBack.size > 0
      ? await synthesizeScript(deps.tts, script, ctx.ttsOptions, args.signal)
      : narrated;
  let final;
  try {
    final = timedSpec(
      deps.dataDir,
      ctx.run.id,
      { ...ctx.spec, script, scenes },
      timedOn,
      ctx.pauses,
    );
  } catch (error) {
    // The last guard (`soundBoards` is the usual one): a repair never fails its run on a video it
    // cannot save. Nothing is saved and every request goes to the gate unchanged, as when an
    // agent cannot answer, so the run carries on to curate and the gate with its findings.
    const reason = error instanceof Error ? error.message : String(error);
    args.log('warn', `The repaired video could not be saved, so nothing was: ${reason}`);
    return {
      specVersionId: args.specVersionId,
      version: ctx.version,
      created: false,
      beats: [],
      usage: repairUsage(deps.db, ctx.run.id, parentId),
      requests: failedRequestOutcomes(args.requests, reason),
    };
  }
  const saved = saveSpecVersion(deps.db, deps.dataDir, {
    runId: ctx.run.id,
    spec: final.spec,
    createdBy: 'agent',
    note: versionNote(ctx.version, outcomes),
  });
  return {
    specVersionId: saved.version.id,
    version: saved.version.version,
    created: saved.created,
    beats: outcomesOf(before, script, outcomes),
    usage: repairUsage(deps.db, ctx.run.id, parentId),
    requests: requestOutcomes(args.requests, ctx.spec, { script, scenes }, failures(outcomes)),
  };
}

/** Beats whose board could not be redrawn, with why. */
function failures(outcomes: ReadonlyMap<string, Outcome>): Map<string, string> {
  return new Map(
    [...outcomes.values()].flatMap((o) => (o.redrawFailed ? [[o.beatId, o.redrawFailed]] : [])),
  );
}

// --- 1. The Scriptwriter, one beat at a time ---------------------------------------------------

async function revise(
  deps: RepairDeps,
  args: RepairArgs,
  ctx: RepairContext,
  scope: StepScope,
  req: RepairRequest,
  script: BeatScript[],
): Promise<BeatScript[]> {
  const budgets = wordBudgets(ctx.plan, ctx.variables.wordsPerSec, ctx.pauses);
  const part = partOf(deps, ctx);
  const base: ScriptwriterMessage = {
    topic: ctx.topic,
    series: { name: ctx.series.name },
    level: ctx.variables.explanationLevel,
    format: ctx.spec.meta.format,
    plan: ctx.plan,
    notes: ctx.notes,
    research: ctx.research,
    budgets,
    ...part,
  };
  const measured = measuredBeatLengths(ctx.spec).find((b) => b.beatId === req.beatId);
  const styleRules = styleRulesSection(ctx.styleRules.scriptwriter);
  const prompt = buildPrompt(deps.prompts, {
    role: 'scriptwriter',
    variables: ctx.variables,
    ...(styleRules ? { styleRules } : {}),
    input: reviseUserMessage(base, script, req, measured),
  });
  const model = ctx.run.resolvedSettings.llm.models.scriptwriter;
  const hash = inputHash({ model, versions: prompt.versions, messages: prompt.messages, req });
  const step = await subStep(
    scope,
    {
      beatId: req.beatId,
      kind: 'script',
      hash,
      // The part-before version it read: a recap revised from it is no longer stale.
      input: { ...req, ...previousVersion(part.part) },
      output: ScriptwriterOutputSchema,
    },
    async (stepId) =>
      (
        await deps.llm.callJson({
          role: 'scriptwriter',
          prompt,
          schema: ScriptwriterOutputSchema,
          runId: ctx.run.id,
          stepId,
          check: reviseCheck(checkDeps(ctx), script, req),
          signal: args.signal,
          log: args.log,
        })
      ).value,
  );
  const revised = step.value.script[0];
  if (!revised) throw new Error(`The Scriptwriter returned no beat ${req.beatId}.`);
  if (step.reused)
    args.log('info', `Beat ${req.beatId}: the revision from step ${step.stepId} is reused.`);
  return spliceRevision(script, req, revised);
}

/** A part run's revisions see the part context its script was written with. */
function partOf(deps: RepairDeps, ctx: RepairContext): { part?: RunPart } {
  const part = runPart(deps.db, deps.dataDir, ctx.run);
  return part ? { part } : {};
}

function previousVersion(part: RunPart | undefined): { previousSpecVersionId?: number } {
  return part?.previous ? { previousSpecVersionId: part.previous.specVersionId } : {};
}

function checkDeps(ctx: RepairContext): ScriptwriterCheckDeps {
  return {
    plan: ctx.plan,
    notes: ctx.notes,
    topicTitle: ctx.topic.title,
    sourceNames: bareSourceNames(ctx.research.sources),
    sources: ctx.research.sources,
    references: ctx.references,
    level: ctx.variables.explanationLevel,
    wordsPerSec: ctx.variables.wordsPerSec,
    pauses: { beatGapSec: ctx.pauses.beatGapSec, landingSec: ctx.pauses.landingSec },
    spec: {
      id: ctx.spec.meta.id,
      series: ctx.spec.meta.series,
      formatOverride: ctx.spec.meta.format,
      ...(ctx.spec.story.ending.seriesNumber !== undefined
        ? { seriesNumber: ctx.spec.story.ending.seriesNumber }
        : {}),
      ...(ctx.spec.meta.part ? { part: ctx.spec.meta.part } : {}),
    },
    hud: { seriesLabel: ctx.series.label, channelHandle: ctx.channelHandle },
  };
}

// --- 2. Narration -------------------------------------------------------------------------------

const NarratedSchema = z.strictObject({
  durationSec: z.number(),
  words: z.number().int(),
});

/** Every beat synthesised (cache hits for unchanged ones); a step per changed narration. */
async function narrate(
  deps: RepairDeps,
  args: RepairArgs,
  ctx: RepairContext,
  scope: StepScope,
  script: readonly BeatScript[],
): Promise<NarratedBeat[]> {
  const beats = await synthesizeScript(deps.tts, script, ctx.ttsOptions, args.signal);
  for (const [i, beat] of script.entries()) {
    if (beat.narration === ctx.spec.script[i]?.narration) continue;
    const narrated = beats[i];
    if (!narrated) continue;
    const { voice, speed } = ctx.ttsOptions;
    await subStep(
      scope,
      {
        beatId: beat.beatId,
        kind: 'narrate',
        hash: inputHash({ text: beat.narration, voice, speed }),
        input: { text: beat.narration, voice, speed },
        output: NarratedSchema,
      },
      () => ({ durationSec: narrated.durationSec, words: narrated.words.length }),
    );
  }
  return beats;
}

// --- 3. Anchors ---------------------------------------------------------------------------------

const RemapSchema = z.union([
  z.strictObject({ ok: z.literal(true), scene: z.unknown(), moved: z.number().int() }),
  z.strictObject({
    ok: z.literal(false),
    lost: z.array(
      z.strictObject({ path: z.array(z.union([z.string(), z.number()])), word: z.string() }),
    ),
  }),
]);

type Remap =
  | { ok: true; scene: BeatScene; moved: number }
  | { ok: false; lost: { path: (string | number)[]; word: string }[] };

/** Each changed beat's board on its new words, or the anchored words it lost. */
async function remapBoards(
  scope: StepScope,
  ctx: RepairContext,
  script: readonly BeatScript[],
  changed: ReadonlySet<string>,
): Promise<Map<string, Remap>> {
  const out = new Map<string, Remap>();
  for (const [i, beat] of script.entries()) {
    if (!changed.has(beat.beatId)) continue;
    const scene = ctx.spec.scenes[i];
    const oldNarration = ctx.spec.script[i]?.narration ?? '';
    if (!scene) continue;
    const step = await subStep(
      scope,
      {
        beatId: beat.beatId,
        kind: 'remap',
        hash: inputHash({ oldNarration, newNarration: beat.narration, scene }),
        input: { oldNarration, newNarration: beat.narration },
        output: RemapSchema,
      },
      () => remapAnchors(scene, oldNarration, beat.narration),
    );
    out.set(beat.beatId, step.value as Remap);
  }
  return out;
}

/**
 * The spec the boards are drawn on: the new script, remapped boards (placeholders where the
 * anchors were lost), timed on the new narration without the new boards' landing holds.
 */
function interimSpec(
  ctx: RepairContext,
  script: BeatScript[],
  narrated: readonly NarratedBeat[],
  remaps: ReadonlyMap<string, Remap>,
): VideoSpec {
  const scenes = ctx.spec.story.beats.map((beat, i) => {
    const remap = remaps.get(beat.id);
    const scene = ctx.spec.scenes[i]!;
    if (!remap) return scene;
    return remap.ok ? remap.scene : placeholderOf(beat, scene);
  });
  const spec: VideoSpec = { ...ctx.spec, script, scenes };
  const timed = timeNarration(spec, narrated, ctx.pauses);
  return {
    ...spec,
    timing: { audioFile: ctx.spec.timing?.audioFile ?? 'pending.wav', ...timed.timing },
  };
}

/**
 * A placeholder for a board whose anchors were lost. A board code split onto its own board keeps
 * that (`continuesPrevious`, layout mode, mark), so its redraw stays there (`splitBoardOf`).
 */
function placeholderOf(beat: StoryBeat, scene: BeatScene): BeatScene {
  const { layoutMode, fallback, continuesPrevious } = scene;
  return {
    ...placeholderScene(beat),
    continuesPrevious,
    ...(layoutMode ? { layoutMode } : {}),
    ...(fallback ? { fallback } : {}),
  };
}

// --- 4. Boards ----------------------------------------------------------------------------------

/** The boards after every redraw, and the beats whose narration revision is put back. */
interface RedrawnBoards {
  readonly scenes: BeatScene[];
  readonly putBack: ReadonlySet<string>;
}

async function redrawBoards(
  deps: RepairDeps,
  args: RepairArgs,
  ctx: RepairContext,
  spec: VideoSpec,
  remaps: ReadonlyMap<string, Remap>,
  outcomes: Map<string, Outcome>,
  script: readonly BeatScript[],
): Promise<RedrawnBoards> {
  const c: BeatStepContext = generatorStepContext(deps, {
    runId: ctx.run.id,
    settings: ctx.run.resolvedSettings,
    notes: ctx.notes,
    registries: ctx.registries,
    styleRules: ctx.styleRules.generator,
    signal: args.signal,
    log: args.log,
  });
  const salt = `repair-${inputHash({ specVersionId: args.specVersionId, requests: args.requests })}`;
  const beats = spec.story.beats;
  let scenes = [...(spec.scenes ?? [])];
  const putBack = new Set<string>();
  const update = (j: number, change: Partial<Outcome>) => {
    const id = beats[j]?.id;
    if (id) outcomes.set(id, { ...(outcomes.get(id) ?? base(id)), ...change });
  };
  const record = (after: Redrawn) => {
    scenes = after.scenes;
    for (const j of after.drawn) update(j, { board: 'redrawn' });
    for (const [j, fallback] of after.fallbacks) update(j, { fallback });
    for (const [j, fixes] of after.tagFixes) update(j, { tagFixes: [...fixes] });
    for (const [j, reason] of after.failed) update(j, { redrawFailed: reason });
  };
  const scriptChanged = new Set(
    script
      .filter((s, i) => JSON.stringify(s) !== JSON.stringify(ctx.spec.script[i]))
      .map((s) => s.beatId),
  );
  for (const [i, beat] of beats.entries()) {
    const remap = remaps.get(beat.id);
    const generator = args.requests.filter((r) => r.owner === 'generator' && r.beatId === beat.id);
    if (!remap && generator.length === 0 && !scriptChanged.has(beat.id)) continue;
    // A reworded tag is written onto the board the Scriptwriter's revision kept, so the board
    // keeps its hosts and places and the Generator is not called (the simpler-beginner plan,
    // step e). The layout still runs on the new words below, so a tag that no longer fits is
    // redrawn like any board the repair broke.
    if (generator.length === 0) {
      const retagged = remapTags(ctx, { scenes, index: i, script });
      if (retagged) {
        scenes[i] = retagged.scene;
        update(i, { board: 'remapped' });
        args.log(
          'info',
          `Beat ${beat.id}: ${retagged.changed} tag(s) rewritten on its board, no redraw.`,
        );
      }
    }
    const feedback = [
      ...(remap && !remap.ok
        ? [
            `The narration changed and these anchored words are gone: ${remap.lost.map((l) => `"${l.word}"`).join(', ')}. Draw the board for the new narration.`,
          ]
        : []),
      ...generator.flatMap((r) => r.issues.map((i) => `- [${i.code}] ${i.message}`)),
    ];
    if (feedback.length === 0) {
      const gained = gainedIssues(c, ctx, { spec, scenes, index: i });
      const after = await keptOrRedrawn(c, { spec, scenes, index: i, gained, salt });
      if (remap?.ok) update(i, { board: 'remapped' });
      record(after);
      continue;
    }
    const after = await redrawBeat(c, {
      spec,
      scenes,
      index: i,
      feedback: feedback.join('\n'),
      salt,
      // A placeholder stands in for a board whose anchors were lost: compare with that board.
      ...(remap && !remap.ok ? { earlier: { spec: ctx.spec, scenes: ctx.spec.scenes } } : {}),
    });
    record(after);
    if (remap && !remap.ok) {
      update(i, { lost: remap.lost.map((l) => l.word) });
      const reason = after.failed.get(i);
      if (reason) {
        // The placeholder goes: the beat keeps its board and, below, the words it was drawn for.
        scenes[i] = ctx.spec.scenes[i]!;
        putBack.add(beat.id);
        update(i, { redrawFailed: `${reason}; its narration revision was put back` });
      }
    }
  }
  return { scenes, putBack };
}

/**
 * The beat's board with its script tags rewritten in place, when its tags were reworded and the
 * board can take the swap (`remapScriptTags`): the tag stays on its host, in its place, with its
 * events. `undefined` when nothing changed or the swap is not unambiguous (a tag added or
 * dropped), where the board is drawn again as before.
 */
function remapTags(
  ctx: RepairContext,
  now: {
    readonly scenes: readonly BeatScene[];
    readonly index: number;
    readonly script: readonly BeatScript[];
  },
): { readonly scene: BeatScene; readonly changed: number } | undefined {
  const { index } = now;
  const before = ctx.spec.script[index]?.tags;
  const after = now.script[index]?.tags;
  const scene = now.scenes[index];
  if (!before || !after || !scene) return undefined;
  const swapped = remapScriptTags(scene, before, after);
  if (!swapped) return undefined;
  const changed = after.filter((text, k) => text !== before[k]).length;
  return { scene: swapped, changed };
}

const base = (beatId: string): Outcome => ({ beatId, script: 'kept', board: 'kept' });

const issueKey = (issue: OutputIssue) => `${issue.code ?? ''}|${issue.path}`;

/**
 * The issues a beat's board has on the repaired narration that it did not have before the
 * repair that the Generator repairs on: what the new words broke, not what was already accepted.
 */
function gainedIssues(
  c: BeatStepContext,
  ctx: RepairContext,
  now: { readonly spec: VideoSpec; readonly scenes: readonly BeatScene[]; readonly index: number },
): OutputIssue[] {
  const had = new Set(beatBoardIssues(c, ctx.spec, ctx.spec.scenes, now.index).map(issueKey));
  return beatBoardIssues(c, now.spec, now.scenes, now.index).filter((i) => !had.has(issueKey(i)));
}

/**
 * A board that kept its drawing (anchors remapped, or a script change around it): when it gained
 * issues it is drawn once more with them as feedback; if the Generator cannot clear them, the
 * board stays as it was and the issues go to the gate (the Curator's code checks find them
 * again). Then the later beats of its board that no longer pass are redrawn.
 */
async function keptOrRedrawn(
  c: BeatStepContext,
  req: {
    readonly spec: VideoSpec;
    readonly scenes: readonly BeatScene[];
    readonly index: number;
    readonly gained: readonly OutputIssue[];
    readonly salt: string;
  },
): Promise<Redrawn> {
  const { spec, scenes, index } = req;
  if (req.gained.length === 0) return redrawDependents(c, { spec, scenes, index });
  const feedback = `The narration changed and the board no longer passes:\n${formatIssues(req.gained)}`;
  const redrawn = await redrawBeat(c, { spec, scenes, index, feedback, salt: req.salt });
  if (!redrawn.failed.has(index)) return redrawn;
  const after = await redrawDependents(c, { spec, scenes, index });
  return { ...after, failed: new Map([...redrawn.failed, ...after.failed]) };
}

// --- 5. Result ----------------------------------------------------------------------------------

function outcomesOf(
  before: readonly BeatScript[],
  after: readonly BeatScript[],
  boards: ReadonlyMap<string, Outcome>,
): Outcome[] {
  return after.flatMap((beat, i) => {
    const old = before[i];
    const revised = JSON.stringify(beat) !== JSON.stringify(old);
    const board = boards.get(beat.beatId);
    if (!revised && !board) return [];
    return [
      {
        ...(board ?? base(beat.beatId)),
        beatId: beat.beatId,
        script: revised ? 'revised' : 'kept',
        ...(old && old.narration !== beat.narration
          ? { narration: { before: old.narration, after: beat.narration } }
          : {}),
      },
    ];
  });
}

/** This repair's calls: the Scriptwriter's and the Generator's, on steps after its own row. */
function repairUsage(db: Db, runId: number, parentId: number): LlmUsage {
  const calls = listRunLlmCalls(db, runId).filter(
    (c) =>
      (c.role === 'scriptwriter' || c.role === 'generator') &&
      c.stepId !== null &&
      c.stepId > parentId,
  );
  const sum = (pick: (c: (typeof calls)[number]) => number) =>
    calls.reduce((t, c) => t + pick(c), 0);
  return {
    calls: calls.length,
    costUsd: sum((c) => c.costUsd),
    inCached: sum((c) => c.tokensInCached),
    inUncached: sum((c) => c.tokensInUncached),
    out: sum((c) => c.tokensOut),
    reasoning: sum((c) => c.tokensReasoning),
  };
}

function versionNote(version: number, outcomes: ReadonlyMap<string, Outcome>): string {
  const boards = [...outcomes.values()].map((o) => `${o.beatId} ${boardLabel(o)}`).join(', ');
  return `Repaired from v${version}${boards ? `: boards ${boards}` : ''}.`;
}

/** "redrawn", "redrawn (split)", "kept (redraw failed)". */
export function boardLabel(beat: Outcome): string {
  const notes = [
    ...(beat.fallback ? [beat.fallback.kind] : []),
    ...(beat.redrawFailed ? ['redraw failed'] : []),
  ];
  return notes.length > 0 ? `${beat.board} (${notes.join(', ')})` : beat.board;
}

/**
 * The repair's fallbacks as step fallbacks (the eval report counts them): each layout fallback
 * a redraw took, each tag it fixed, and each board kept because its redraw failed.
 */
function repairFallbacks(spec: VideoSpec, output: RepairOutput): StepFallback[] {
  return output.beats.flatMap((beat) => {
    const path = `$.scenes[${spec.story.beats.findIndex((b) => b.id === beat.beatId)}]`;
    const { fallback, redrawFailed } = beat;
    return [
      ...tagFixFallbacks(beat.beatId, path, beat.tagFixes ?? []),
      ...(fallback
        ? [
            {
              code: boardFallbackCode(fallback.kind),
              path,
              message: boardFallbackMessage(beat.beatId, fallback.kind, fallback.codes),
            },
          ]
        : []),
      ...(redrawFailed
        ? [
            {
              code: 'board_kept_earlier' as const,
              path,
              message:
                `Beat ${beat.beatId}'s board could not be redrawn in a repair and was kept as ` +
                `it was: ${redrawFailed}.`,
            },
          ]
        : []),
    ];
  });
}

function summarize(output: RepairOutput, version: number): string {
  const beats = output.beats
    .map((b) => `${b.beatId} (script ${b.script}, board ${boardLabel(b)})`)
    .join(', ');
  const saved = output.created ? `saved v${output.version}` : `unchanged, kept v${output.version}`;
  return (
    `Repair of v${version}: ${beats || 'nothing changed'}; ${saved}; ` +
    `${output.usage.calls} call(s), $${output.usage.costUsd.toFixed(4)}.`
  );
}

// --- Sound boards: a repair never saves a broken spec -----------------------------------------

/**
 * With every board in place: a redrawn board that leaves the video invalid where the version the
 * repair started from was sound — a later beat of its own board whose events, focus or props
 * name an element the redraw renamed or dropped (`unknown_element`), or any other validity
 * problem (`VALIDITY_CHECK_CODES`) — is put back as it was. The beat keeps its finding for the
 * gate, recorded as the `board_kept_earlier` fallback, and the rest of the round is still saved,
 * so a repair's validation error never fails the run. Redrawn boards only: a remapped board is
 * the one that fits the new words, and the board it replaced is not. A beat put back whose
 * narration also changed goes back with its words (`putBack`), since its old board is anchored
 * to them.
 */
function soundBoards(
  ctx: RepairContext,
  now: {
    readonly script: readonly BeatScript[];
    readonly scenes: readonly BeatScene[];
    readonly outcomes: Map<string, Outcome>;
  },
  log: (level: LogLevel, message: string) => void,
): { scenes: BeatScene[]; putBack: Set<string> } {
  const beats = ctx.spec.story.beats;
  const scenes = [...now.scenes];
  const putBack = new Set<string>();
  const left = new Set(
    beats.flatMap((beat, i) => (now.outcomes.get(beat.id)?.board === 'redrawn' ? [i] : [])),
  );
  while (left.size > 0) {
    const issues = newValidityIssues(ctx.spec, { ...ctx.spec, script: [...now.script], scenes });
    if (issues.length === 0) break;
    const broken = brokenIndexes(issues);
    const blamed = [...left].filter((i) => boardOf(ctx.spec, i).some((j) => broken.has(j)));
    for (const i of blamed.length > 0 ? blamed : [...left]) {
      left.delete(i);
      const beat = beats[i]!;
      scenes[i] = ctx.spec.scenes[i]!;
      if (now.script[i]?.narration !== ctx.spec.script[i]?.narration) putBack.add(beat.id);
      const reason = keptReason(ctx, issues, i);
      now.outcomes.set(beat.id, {
        ...keptOutcome(now.outcomes.get(beat.id) ?? base(beat.id)),
        redrawFailed: reason,
      });
      log('warn', `Beat ${beat.id}: ${reason}; its earlier board is kept.`);
    }
  }
  return { scenes, putBack };
}

/** A beat's board: the beats it continues, itself, and the beats that continue it. */
const boardOf = (spec: VideoSpec, index: number): number[] => [
  ...beatAncestors(spec, index),
  index,
  ...beatDependents(spec, index),
];

/** Why beat `index`'s board went back: the beats of its board the redraw broke, and how. */
function keptReason(ctx: RepairContext, issues: readonly SpecError[], index: number): string {
  const board = new Set(boardOf(ctx.spec, index));
  const mine = issues.filter((issue) => {
    const j = sceneIndexOf(issue);
    return j !== undefined && board.has(j) && j !== index;
  });
  const named = (list: readonly SpecError[]) => {
    const byBeat = new Map<string, Set<string>>();
    for (const issue of list) {
      const key = beatOfIssue(ctx, issue);
      const codes = byBeat.get(key) ?? new Set<string>();
      byBeat.set(key, codes.add(issue.code));
    }
    return [...byBeat].map(([beat, codes]) => `${beat} [${[...codes].join(', ')}]`).join(', ');
  };
  return mine.length > 0
    ? `its redraw left ${named(mine)} with nothing to point at`
    : `its redraw left the video invalid (${named(issues)})`;
}

function beatOfIssue(ctx: RepairContext, issue: SpecError): string {
  const index = sceneIndexOf(issue);
  const beat = index === undefined ? undefined : ctx.spec.story.beats[index];
  return beat ? `beat ${beat.id}` : issue.path;
}

/** The board a kept-earlier beat reports: its drawing and every note about the redraw are gone. */
function keptOutcome(outcome: Outcome): Outcome {
  const { beatId, script, narration, lost } = outcome;
  return {
    beatId,
    script,
    board: 'kept',
    ...(narration ? { narration } : {}),
    ...(lost ? { lost } : {}),
  };
}

// --- Keep-best: putting beats back -----------------------------------------------------------

/**
 * Beats put back as they were in an earlier version (`best`), and the spec re-timed and saved as
 * the run's next version. The Curator's loop does this for a beat a round left with more
 * blocking issues than before. Only those beats go back (`restoredBeatIds`): a continuing beat
 * put back keeps its parent's new board, and the rest of its board keeps theirs (reliability-2
 * fix C), unless that leaves a board broken.
 */
export async function restoreBeats(
  deps: RepairDeps,
  args: {
    readonly runId: number;
    readonly current: VideoSpec;
    readonly best: VideoSpec;
    readonly beatIds: readonly string[];
    readonly signal: AbortSignal;
  },
): Promise<{ specVersionId: number; version: number; beatIds: string[] }> {
  const run = getRun(deps.db, args.runId);
  if (!run) throw new NotFoundError('run', args.runId);
  const ids = restoredBeatIds(args.current, args.best, args.beatIds);
  const spec = withBeatsFrom(args.current, args.best, ids);
  const options = run.resolvedSettings.tts;
  const pauses = run.resolvedSettings.timing;
  const narrated = await synthesizeScript(deps.tts, spec.script ?? [], options, args.signal);
  const timed = timedSpec(deps.dataDir, run.id, spec, narrated, pauses);
  const saved = saveSpecVersion(deps.db, deps.dataDir, {
    runId: run.id,
    spec: timed.spec,
    createdBy: 'agent',
    note: `Restored ${ids.join(', ')} as they were before the last repair round.`,
  });
  return { specVersionId: saved.version.id, version: saved.version.version, beatIds: ids };
}

/**
 * The beats to put back: those asked for, alone, when the spec they make is sound; a beat whose
 * board that breaks (a validation error or a validity code, `VALIDITY_CHECK_CODES`, on a beat of
 * its board the current spec does not have: an element the other version's board no longer
 * declares) goes back with its whole board (its ancestors and dependents share one layout).
 * In beat order.
 */
export function restoredBeatIds(
  current: VideoSpec,
  best: VideoSpec,
  beatIds: readonly string[],
): string[] {
  const beats = current.story.beats;
  const indexes = beatIds.map((id) => beats.findIndex((b) => b.id === id)).filter((i) => i >= 0);
  const broken = brokenBoards(current, withBeatsFrom(current, best, beatIds));
  const group = new Set<number>();
  for (const i of indexes) {
    const board = [...beatAncestors(current, i), i, ...beatDependents(current, i)];
    for (const j of board.some((j) => broken.has(j)) ? board : [i]) group.add(j);
  }
  return [...group].sort((a, b) => a - b).map((i) => beats[i]!.id);
}

/** `current` with these beats' script and board taken from `best`. */
function withBeatsFrom(current: VideoSpec, best: VideoSpec, ids: readonly string[]): VideoSpec {
  const pick = <T extends { beatId: string }>(now: readonly T[], before: readonly T[]) =>
    now.map((item) =>
      ids.includes(item.beatId) ? (before.find((b) => b.beatId === item.beatId) ?? item) : item,
    );
  return {
    ...current,
    script: pick(current.script ?? [], best.script ?? []),
    scenes: pick(current.scenes ?? [], best.scenes ?? []),
  };
}

/** Indexes of beats whose board `candidate` breaks where `current` does not. */
const brokenBoards = (current: VideoSpec, candidate: VideoSpec): Set<number> =>
  brokenIndexes(newValidityIssues(current, candidate));

/** Validity issues `candidate` has that `current` does not. */
function newValidityIssues(current: VideoSpec, candidate: VideoSpec): SpecError[] {
  const known = new Set(validityIssues(current).map((i) => `${i.path} ${i.code}`));
  return validityIssues(candidate).filter((i) => !known.has(`${i.path} ${i.code}`));
}

/** The beats these issues point at (`$.scenes[n]`); issues elsewhere name no beat. */
const brokenIndexes = (issues: readonly SpecError[]): Set<number> =>
  new Set(issues.flatMap((i) => (sceneIndexOf(i) === undefined ? [] : [sceneIndexOf(i)!])));

function sceneIndexOf(issue: SpecError): number | undefined {
  const index = /^\$\.scenes\[(\d+)\]/.exec(issue.path)?.[1];
  return index === undefined ? undefined : Number(index);
}

const isValidityCode = (code: string) => (VALIDITY_CHECK_CODES as readonly string[]).includes(code);

/** Errors and validity warnings, on estimated timing (a put-back beat's words are not timed yet). */
function validityIssues(spec: VideoSpec) {
  const untimed: VideoSpec = { ...spec };
  delete untimed.timing;
  const result = withRegistryChecks(validateVideoSpec(untimed), untimed);
  return [...result.errors, ...result.warnings.filter((w) => isValidityCode(w.code))];
}
