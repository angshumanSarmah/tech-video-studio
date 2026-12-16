import {
  generatorCatalogueBlock,
  iconDrift,
  withIconSwaps,
  withRegistryChecks,
  type Registries,
} from '@explainer-studio/renderer/catalog';
import {
  PROGRESS_DONE_PCT,
  boardFallbackCode,
  failureReason,
  type BoardFallback,
  boardFallbackMessage,
  onlyLayoutCodes,
  type StepFallback,
  type TagFix,
  tagFixFallbacks,
  SpecIdSchema,
  validateVideoSpec,
  type BeatScene,
  type GenerateInput,
  type GenerateOutput,
  type GenerateWarning,
  type IconSwapRecord,
  type LogLevel,
  type MissingPrimitiveRequest,
  type ResearchNotes,
  type SpecError,
  type Stage,
  type ResolvedRunSettings,
  type VideoSpec,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { recordMissingAssets, prepareRenderAssets } from '#core/assets/render-assets.ts';
import { approvedRegistries } from '#core/assets/library.ts';
import {
  generateInputPath,
  generateOutputPath,
  readDataJson,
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
import { NotFoundError } from '#core/errors.ts';
import { latestDirection } from '#core/services/direction.ts';
import { researchOfStep } from '#core/services/research-notes.ts';
import { pinnedSpecVersion, saveSpecVersion } from '#core/services/spec-versions.ts';
import { activeStyleRules } from '#core/services/style-rules.ts';
import { writeStepFallbacks } from '#core/services/fallbacks.ts';
import { drawBeat, type BeatResult, type BeatStepContext } from '../agents/generator/beat-step.ts';
import { spliceBoards } from '../agents/generator/board.ts';
import { generatorSceneCheck } from '../agents/generator/check.ts';
import { keptIds } from '../agents/generator/kept-ids.ts';
import { splitBoardOf } from '../agents/generator/own-board.ts';
import {
  beatDependency,
  beatDependents,
  createWarmUp,
  visibleScenes,
} from '../agents/generator/schedule.ts';
import type { PromptTemplates } from '#core/agents/prompts/templates.ts';
import { styleRulesSection } from '#core/agents/sections.ts';
import { blockingIssues, formatIssues } from '#core/agents/answer.ts';
import { LlmOutputInvalidError, type LlmClient } from '../llm/client.ts';
import type { OutputIssue } from '#core/agents/types.ts';
import { defineJobHandler, type JobContext, type JobHandler } from './handler.ts';

export const GENERATE_JOB_TYPE = 'generate' satisfies Stage;

export interface GenerateJobDeps {
  readonly db: Db;
  readonly dataDir: string;
  readonly llm: LlmClient;
  readonly prompts: PromptTemplates;
}

const PayloadSchema = z.strictObject({
  specVersionId: z.number().int().positive(),
  /** Regenerate this beat only (a gate's request), then what it breaks. */
  beatId: SpecIdSchema.optional(),
  /** The reviewer's note: for the regenerated beat, or with `redraw` for every beat. */
  feedback: z.string().trim().min(1).optional(),
  /**
   * Draw every beat again, reusing no finished beat step (a gate's regenerate of the
   * Generator, P1C.9); without it a rerun reuses the beats whose input did not change.
   */
  redraw: z.boolean().default(false),
});
type Ctx = JobContext<z.output<typeof PayloadSchema>>;

/** Everything a job reads, loaded once. */
interface GenerateJob {
  readonly spec: VideoSpec;
  readonly specVersion: number;
  readonly notes: ResearchNotes;
  readonly registries: Registries;
  readonly input: GenerateInput;
}

/** What the job knows about each beat as it goes. */
interface BeatRecord {
  stepId: number | null;
  outcome: GenerateOutput['beats'][number]['outcome'];
  retried: boolean;
  requests: readonly MissingPrimitiveRequest[];
  /** A layout fallback the draw took. */
  fallback?: BoardFallback;
  /** Tags code snapped to the script or removed on the board (`settleScriptTags`). */
  tagFixes?: readonly TagFix[];
}

interface Boards {
  readonly scenes: (BeatScene | undefined)[];
  readonly records: Map<number, BeatRecord>;
  /** Beats drawn or reused in this job: the only ones the post-pass may retry. */
  readonly touched: Set<number>;
  /** Beats whose redraw failed and kept their earlier board (repairs only), with why. */
  readonly failed: Map<number, string>;
}

/**
 * The Generator (P1C.7): draws every beat's board of a pinned spec version and saves the spec
 * with its scene layer as the run's next version. Beats of a `continuesPrevious` chain (and a
 * `semantic_zoom` beat after its board) run in order, independent chains in parallel under the
 * LLM client's `llm.maxConcurrent`, after one warm-up call that caches the shared prefix. Each
 * beat attempt is its own `run_steps` row (`beat_id`); one with the same input hash is reused,
 * so a resumed job pays only for what it had not finished. A post-pass runs the checks across
 * boards and retries each offending beat once; what is left goes to gate 3 as warnings in the
 * job's output. With `beatId`, only that beat is drawn again, then the later beats of its chain
 * that no longer pass.
 */
export function generateJobHandler(deps: GenerateJobDeps): JobHandler {
  return defineJobHandler({
    type: GENERATE_JOB_TYPE,
    description: 'Draw each beat’s board (scene JSON) and save the spec with its scene layer.',
    payloadSchema: PayloadSchema,
    run: (ctx) => generate(deps, ctx),
  });
}

async function generate(deps: GenerateJobDeps, ctx: Ctx): Promise<void> {
  const runId = ctx.job.runId;
  if (runId === null) throw new Error('A generate job needs a run.');
  const run = getRun(deps.db, runId);
  if (!run) throw new NotFoundError('run', runId);
  if (failInterruptedSteps(deps.db, runId, GENERATE_JOB_TYPE) > 0) {
    ctx.log('warn', 'An earlier Generator attempt was interrupted; finished beats are reused.');
  }
  const step = startRunStep(deps.db, { runId, stage: GENERATE_JOB_TYPE });
  try {
    const job = prepare(deps, run, ctx);
    setRunStepInput(
      deps.db,
      step.id,
      writeDataJson(deps.dataDir, generateInputPath(runId, step.id), job.input),
    );
    ctx.progress(5, 'Spec and notes loaded');
    const c = beatContext(deps, ctx, run, job);
    const boards = ctx.payload.beatId
      ? await regenerate(c, job, ctx, ctx.payload.beatId)
      : await drawAll(c, job, ctx);
    const { warnings, iconSwaps } = await postPass(c, job, boards, ctx);
    const output = save(deps, runId, job, boards, { warnings, iconSwaps }, step.id);
    writeStepFallbacks(deps.dataDir, step, stepFallbacks(job, output));
    finishRunStep(
      deps.db,
      step.id,
      writeDataJson(deps.dataDir, generateOutputPath(runId, step.id), output),
    );
    ctx.log('info', summarize(output));
    ctx.progress(PROGRESS_DONE_PCT, 'Boards ready');
  } catch (error) {
    failRunStep(deps.db, step.id, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

function prepare(deps: GenerateJobDeps, run: Run, ctx: Ctx): GenerateJob {
  const runId = run.id;
  const pinned = pinnedSpecVersion(deps.db, runId, ctx.payload.specVersionId);
  const spec = scriptedSpec(readDataJson(deps.dataDir, pinned.jsonPath), pinned.version);
  if (!spec.timing) ctx.log('warn', 'The spec has no timing yet: word times are estimated.');
  const direction = latestDirection(deps.db, deps.dataDir, runId);
  if (!direction) throw new Error('The run has no finished plan: run the Director first.');
  const researchStepId = direction.input.researchStepId;
  const research = researchOfStep(deps.db, deps.dataDir, researchStepId);
  if (!research) {
    throw new Error(`The plan's research step ${researchStepId} has no finished notes.`);
  }
  return {
    spec,
    specVersion: pinned.version,
    notes: research.notes,
    registries: libraryRegistries(deps, ctx),
    input: {
      specVersionId: pinned.id,
      beatId: ctx.payload.beatId ?? null,
      feedback: ctx.payload.feedback ?? null,
      ...(ctx.payload.redraw ? { redraw: true } : {}),
      directStepId: direction.step.id,
      researchStepId,
      model: run.resolvedSettings.llm.models.generator,
      styleRules: activeStyleRules(deps.db, 'generator'),
    },
  };
}

/** The spec with its script (validated); the Generator draws for that script. */
function scriptedSpec(raw: unknown, version: number): VideoSpec {
  const result = validateVideoSpec(raw);
  if (!result.ok)
    throw new Error(`Spec v${version} is invalid:\n${formatSpecIssues(result.errors)}`);
  if (!result.spec.script?.length) throw new Error(`Spec v${version} has no script to draw.`);
  return result.spec;
}

/** The registries with the DB's approved assets: the list the prompt shows and checks use. */
function libraryRegistries(deps: GenerateJobDeps, ctx: Ctx): Registries {
  return assetRegistries(deps.db, deps.dataDir, ctx.log);
}

function beatContext(deps: GenerateJobDeps, ctx: Ctx, run: Run, job: GenerateJob): BeatStepContext {
  const runId = run.id;
  const styleRules = styleRulesSection(job.input.styleRules);
  return {
    db: deps.db,
    dataDir: deps.dataDir,
    llm: deps.llm,
    prompts: deps.prompts,
    variables: run.resolvedSettings.video,
    catalogue: generatorCatalogueBlock(job.registries),
    ...(styleRules ? { styleRules } : {}),
    model: job.input.model,
    runId,
    notes: job.notes,
    registries: job.registries,
    warmUp: createWarmUp(),
    layoutFallback: true,
    signal: ctx.signal,
    log: ctx.log,
  };
}

function emptyBoards(spec: VideoSpec): Boards {
  return {
    scenes: spec.story.beats.map(() => undefined),
    records: new Map(),
    touched: new Set(),
    failed: new Map(),
  };
}

function record(boards: Boards, index: number, result: BeatResult, retried = false): void {
  boards.scenes[index] = result.scene;
  boards.touched.add(index);
  boards.records.set(index, {
    stepId: result.stepId,
    outcome: result.reused ? 'reused' : 'generated',
    retried,
    requests: result.output.missingPrimitiveRequests,
    ...(result.fallback ? { fallback: result.fallback } : {}),
    ...(result.output.tagFixes?.length ? { tagFixes: result.output.tagFixes } : {}),
  });
}

/**
 * Every beat: each waits for the beat it depends on; independent chains start together (the
 * client's semaphore and the warm-up decide when they call). A failed beat fails the job once
 * every other beat has settled, so finished beats are saved for the resumed job.
 */
async function drawAll(c: BeatStepContext, job: GenerateJob, ctx: Ctx): Promise<Boards> {
  const { spec } = job;
  const boards = emptyBoards(spec);
  const total = spec.story.beats.length;
  const done: Promise<void>[] = [];
  for (let i = 0; i < total; i += 1) {
    const dependency = beatDependency(spec, i);
    const ready = dependency === undefined ? Promise.resolve() : done[dependency];
    done[i] = (ready ?? Promise.resolve()).then(async () => {
      const result = await drawBeat(c, {
        spec,
        scenes: visibleScenes(spec, i, boards.scenes),
        beatIndex: i,
        reason: 'generate',
        ...redrawOptions(job, ctx),
      });
      record(boards, i, result);
      const beatId = spec.story.beats[i]?.id ?? String(i);
      const pct = 5 + Math.round((boards.records.size / total) * 75);
      ctx.progress(pct, `Beat ${beatId} ${result.reused ? 'reused' : 'drawn'}`);
    });
  }
  const failure = (await Promise.allSettled(done)).find((r) => r.status === 'rejected');
  if (failure) throw failure.reason;
  return boards;
}

/** A whole redraw's feedback for every beat, and a salt so no earlier beat step is reused. */
function redrawOptions(job: GenerateJob, ctx: Ctx): { feedback?: string; salt?: string } {
  if (!job.input.redraw) return {};
  return {
    ...(job.input.feedback ? { feedback: job.input.feedback } : {}),
    salt: `job-${ctx.job.id}`,
  };
}

/**
 * One beat again (a gate's request, with its feedback): the rest come from the pinned spec.
 * The later beats of its chain are checked against the new board and drawn again only when
 * they no longer pass.
 */
async function regenerate(
  c: BeatStepContext,
  job: GenerateJob,
  ctx: Ctx,
  beatId: string,
): Promise<Boards> {
  const { spec } = job;
  const index = spec.story.beats.findIndex((b) => b.id === beatId);
  if (index < 0) throw new Error(`Spec v${job.specVersion} has no beat "${beatId}".`);
  const boards = pinnedBoards(job);
  const result = await drawBeat(c, {
    spec,
    scenes: visibleScenes(spec, index, boards.scenes),
    beatIndex: index,
    reason: 'regenerate',
    ...(job.input.feedback ? { feedback: job.input.feedback } : {}),
    salt: `job-${ctx.job.id}`,
    ...ownBoard(spec, boards.scenes, index),
    ...keep(spec, boards.scenes, index),
  });
  record(boards, index, result);
  ctx.progress(40, `Beat ${beatId} drawn again`);
  await redrawBrokenDependents(c, spec, boards, index);
  return boards;
}

/**
 * After beat `index` got a new board (a regenerate, or a post-pass retry): each later beat of
 * its chain is checked against it, in order, and redrawn (`revalidate`) only when it no longer
 * passes. A redrawn beat's own later beats are checked against the redrawn board.
 */
async function redrawBrokenDependents(
  c: BeatStepContext,
  spec: VideoSpec,
  boards: Boards,
  index: number,
  keepOnFailure = false,
): Promise<void> {
  const beatId = spec.story.beats[index]?.id ?? String(index);
  for (const j of beatDependents(spec, index)) {
    const issues = blockingIssues(boardCheck(c, spec, boards, j, false));
    if (issues.length === 0) continue;
    const later = spec.story.beats[j]?.id ?? String(j);
    c.log('info', `Beat ${later} no longer fits beat ${beatId}'s new board (${codes(issues)}).`);
    const draw = () =>
      drawBeat(c, {
        spec,
        scenes: visibleScenes(spec, j, boards.scenes),
        beatIndex: j,
        reason: 'revalidate',
        ...ownBoard(spec, boards.scenes, j),
        ...keep(spec, boards.scenes, j),
      });
    const result = keepOnFailure ? await keptOnFailure(c, boards, j, later, draw) : await draw();
    if (!result) continue;
    if (keepOnFailure && !keptBestIsBetter(c, spec, boards, j, result, issues.length)) continue;
    record(boards, j, result);
  }
}

/**
 * In a repair, a redraw that ended in a layout fallback (`kept_best`) replaces the board in place
 * only when it leaves fewer blocking issues than that board had (`before`), as `betterThan` holds
 * a post-pass retry to; otherwise the earlier board stays, recorded as `failed` with why.
 */
function keptBestIsBetter(
  c: BeatStepContext,
  spec: VideoSpec,
  boards: Boards,
  index: number,
  result: BeatResult,
  before: number,
): boolean {
  const fallback = result.scene.fallback;
  if (fallback?.kind !== 'kept_best') return true;
  const trial = { scenes: [...boards.scenes] };
  trial.scenes[index] = result.scene;
  const after = blockingIssues(boardCheck(c, spec, trial, index, false)).length;
  if (after < before) return true;
  const beatId = spec.story.beats[index]?.id ?? String(index);
  const reason =
    `its redraw kept its best answer (${fallback.codes.join(', ')}), with ${after} blocking ` +
    `issue(s) against ${before} on the board it had`;
  boards.failed.set(index, reason);
  c.log('warn', `Beat ${beatId}: the redraw is no better; its earlier board is kept (${reason}).`);
  return false;
}

/**
 * A redraw in a repair: when the Generator's answer is still invalid after its repairs (and no
 * layout fallback applies), the beat keeps the board it had and the reason is recorded, so the
 * rest of the repair is saved (reliability-2 fix A). Any other error is thrown.
 */
async function keptOnFailure(
  c: BeatStepContext,
  boards: Boards,
  index: number,
  beatId: string,
  draw: () => Promise<BeatResult>,
): Promise<BeatResult | undefined> {
  try {
    return await draw();
  } catch (error) {
    if (!(error instanceof LlmOutputInvalidError)) throw error;
    const reason = failureReason(error.message);
    boards.failed.set(index, reason);
    c.log(
      'warn',
      `Beat ${beatId}: the redraw still failed; its earlier board is kept (${reason}).`,
    );
    return undefined;
  }
}

/**
 * The ids a redraw of this beat must keep: the ones the later beats of its board already act on
 * (`keptIds`). Empty while those beats are not drawn yet (the first pass over a video).
 */
function keep(
  spec: VideoSpec,
  scenes: readonly (BeatScene | undefined)[],
  index: number,
): { keepIds?: string[] } {
  const ids = keptIds(spec, scenes, index);
  return ids.length > 0 ? { keepIds: ids } : {};
}

/** The beat's board when code split it onto its own board: a redraw keeps it there. */
function ownBoard(
  spec: VideoSpec,
  scenes: readonly (BeatScene | undefined)[],
  index: number,
): { ownBoard?: BeatScene } {
  const split = splitBoardOf(spec, scenes, index);
  return split ? { ownBoard: split } : {};
}

// --- For the Curator's repairs (`repair/repair-beats.ts`) ----------------------------------------

/** What a repair's redraws did: every board, the beats drawn, their fallbacks and failures. */
export interface Redrawn {
  readonly scenes: BeatScene[];
  readonly drawn: number[];
  /** Layout fallbacks the drawn beats took, by beat index. */
  readonly fallbacks: Map<number, BoardFallback>;
  /** Tags code fixed on the drawn beats' boards, by beat index. */
  readonly tagFixes: Map<number, readonly TagFix[]>;
  /** Beats whose redraw still failed and kept their earlier board, with why, by beat index. */
  readonly failed: Map<number, string>;
}

/**
 * One beat drawn again on a spec held in memory (the repair's interim spec: no version is saved
 * here), with `feedback`, then the later beats of its board (and a following semantic zoom)
 * checked against it and redrawn when they no longer pass. `salt` makes a new request call the
 * model while a resumed one reuses its finished steps. A board code split onto its own board
 * stays there (`ownBoard`); a draw still invalid after its repairs, or one that ended in
 * `kept_best` with no fewer blocking issues than the board it had (`keptBestIsBetter`), keeps
 * that board (`failed`; then its later beats are not redrawn). Returns every board and what was
 * drawn.
 */
export async function redrawBeat(
  c: BeatStepContext,
  req: {
    readonly spec: VideoSpec;
    readonly scenes: readonly BeatScene[];
    readonly index: number;
    readonly feedback?: string;
    readonly salt: string;
    /**
     * The board a `kept_best` answer is compared with, where it stood (default: the beat's board
     * in `scenes` on `spec`; a placeholder's caller passes the board it replaced).
     */
    readonly earlier?: { readonly spec: VideoSpec; readonly scenes: readonly BeatScene[] };
  },
): Promise<Redrawn> {
  const boards = boardsOf(req.scenes);
  const beatId = req.spec.story.beats[req.index]?.id ?? String(req.index);
  const result = await keptOnFailure(c, boards, req.index, beatId, () =>
    drawBeat(c, {
      spec: req.spec,
      scenes: visibleScenes(req.spec, req.index, boards.scenes),
      beatIndex: req.index,
      reason: 'regenerate',
      ...(req.feedback ? { feedback: req.feedback } : {}),
      salt: req.salt,
      ...ownBoard(req.spec, boards.scenes, req.index),
      ...keep(req.spec, boards.scenes, req.index),
    }),
  );
  if (!result) return drawnBoards(boards);
  const earlier = req.earlier ?? req;
  const before = beatBoardIssues(c, earlier.spec, earlier.scenes, req.index).length;
  if (!keptBestIsBetter(c, req.spec, boards, req.index, result, before)) {
    return drawnBoards(boards);
  }
  record(boards, req.index, result);
  await redrawBrokenDependents(c, req.spec, boards, req.index, true);
  return drawnBoards(boards);
}

/**
 * After a beat's board changed without a call (its anchors remapped): the later beats of its
 * board are checked against it and redrawn when they no longer pass (each kept as it was when
 * its redraw fails).
 */
export async function redrawDependents(
  c: BeatStepContext,
  req: { readonly spec: VideoSpec; readonly scenes: readonly BeatScene[]; readonly index: number },
): Promise<Redrawn> {
  const boards = boardsOf(req.scenes);
  await redrawBrokenDependents(c, req.spec, boards, req.index, true);
  return drawnBoards(boards);
}

/** A beat's blocking issues on its board as it stands (its ancestors' boards visible). */
export function beatBoardIssues(
  c: BeatStepContext,
  spec: VideoSpec,
  scenes: readonly BeatScene[],
  index: number,
): OutputIssue[] {
  return blockingIssues(boardCheck(c, spec, { scenes: [...scenes] }, index, false));
}

function boardsOf(scenes: readonly BeatScene[]): Boards {
  const records = new Map<number, BeatRecord>(
    scenes.map((_, i) => [i, { stepId: null, outcome: 'kept', retried: false, requests: [] }]),
  );
  return { scenes: [...scenes], records, touched: new Set(), failed: new Map() };
}

function drawnBoards(boards: Boards): Redrawn {
  const scenes = boards.scenes.flatMap((s) => (s ? [s] : []));
  const drawn = [...boards.touched].sort((a, b) => a - b);
  const fallbacks = new Map(
    drawn.flatMap((i) => {
      const fallback = boards.records.get(i)?.fallback;
      return fallback ? [[i, fallback] as const] : [];
    }),
  );
  const tagFixes = new Map(
    drawn.flatMap((i) => {
      const fixes = boards.records.get(i)?.tagFixes;
      return fixes?.length ? [[i, fixes] as const] : [];
    }),
  );
  return { scenes, drawn, fallbacks, tagFixes, failed: new Map(boards.failed) };
}

/**
 * The Generator's beat context outside a `generate` job (the Curator's repairs): layout
 * fallbacks on, as in the job.
 */
export function generatorStepContext(
  deps: GenerateJobDeps,
  args: {
    readonly runId: number;
    /** The run's settings snapshot: prompt variables and the Generator's model. */
    readonly settings: ResolvedRunSettings;
    readonly notes: ResearchNotes;
    readonly registries: Registries;
    /** The Generator's active style rules, as the caller read them (else read now). */
    readonly styleRules?: readonly string[];
    readonly signal: AbortSignal;
    readonly log: (level: LogLevel, message: string) => void;
  },
): BeatStepContext {
  const styleRules = styleRulesSection(args.styleRules ?? activeStyleRules(deps.db, 'generator'));
  return {
    db: deps.db,
    dataDir: deps.dataDir,
    llm: deps.llm,
    prompts: deps.prompts,
    variables: args.settings.video,
    catalogue: generatorCatalogueBlock(args.registries),
    ...(styleRules ? { styleRules } : {}),
    model: args.settings.llm.models.generator,
    runId: args.runId,
    notes: args.notes,
    registries: args.registries,
    warmUp: createWarmUp(),
    layoutFallback: true,
    signal: args.signal,
    log: args.log,
  };
}

/** The registries with the DB's approved assets, as the Generator draws with. */
export function assetRegistries(
  db: Db,
  dataDir: string,
  log: (level: LogLevel, message: string) => void,
): Registries {
  return approvedRegistries(db, dataDir, (p) =>
    log('warn', `Asset ${p.id} is left out of the Generator's list: ${p.message}`),
  );
}

/** The pinned spec's boards, every beat `kept`; it must have one per beat. */
function pinnedBoards(job: GenerateJob): Boards {
  const boards = emptyBoards(job.spec);
  const byId = new Map((job.spec.scenes ?? []).map((s) => [s.beatId, s]));
  job.spec.story.beats.forEach((beat, i) => {
    const scene = byId.get(beat.id);
    if (!scene) {
      throw new Error(
        `Spec v${job.specVersion} has no board for beat "${beat.id}": generate the whole video first.`,
      );
    }
    boards.scenes[i] = scene;
    boards.records.set(i, { stepId: null, outcome: 'kept', retried: false, requests: [] });
  });
  return boards;
}

/** A beat's issues with every board in place (`crossBoard`: also the checks across boards). */
function boardCheck(
  c: BeatStepContext,
  spec: VideoSpec,
  boards: Pick<Boards, 'scenes'>,
  index: number,
  crossBoard: boolean,
): OutputIssue[] {
  const scene = boards.scenes[index];
  if (!scene) return [];
  const scenes = crossBoard ? boards.scenes : visibleScenes(spec, index, boards.scenes);
  return generatorSceneCheck(
    {
      spec,
      scenes,
      beatIndex: index,
      notes: c.notes,
      registries: c.registries,
      crossBoard,
    },
    scene,
  );
}

/**
 * With every board in place: each beat drawn in this job that now fails a check (across boards,
 * or one that needed the next board, such as a draw cut short) gets one retry with its issues as
 * feedback, in beat order; the later beats of its chain are then re-checked against the new
 * board and redrawn only when they fail (`redrawBrokenDependents`, as for a regenerate). A retry
 * that still fails keeps the earlier board. Returns every issue left on every board, for gate 3.
 */
async function postPass(
  c: BeatStepContext,
  job: GenerateJob,
  boards: Boards,
  ctx: Ctx,
): Promise<{ warnings: GenerateWarning[]; iconSwaps: IconSwapRecord[] }> {
  const before = allIssues(c, job, boards);
  let changed = false;
  for (let index = 0; index < job.spec.story.beats.length; index += 1) {
    if (!boards.touched.has(index)) continue;
    const found = changed
      ? boardCheck(c, job.spec, boards, index, true)
      : (before.get(index) ?? []);
    const issues = blockingIssues(found);
    if (issues.length === 0 || crowdedByLaterFallback(job, boards, index, issues)) continue;
    const beatId = job.spec.story.beats[index]?.id ?? String(index);
    ctx.log('warn', `Beat ${beatId} fails across boards (${codes(issues)}): one retry.`);
    changed = true;
    try {
      const result = await drawBeat(c, {
        spec: job.spec,
        scenes: visibleScenes(job.spec, index, boards.scenes),
        checkScenes: boards.scenes,
        beatIndex: index,
        reason: 'retry',
        feedback: formatIssues(issues),
        crossBoard: true,
        ...ownBoard(job.spec, boards.scenes, index),
        ...keep(job.spec, boards.scenes, index),
      });
      if (!betterThan(c, job, boards, index, result, issues.length)) {
        ctx.log(
          'warn',
          `Beat ${beatId}: the retry is no better; its board goes to the gate as is.`,
        );
        continue;
      }
      record(boards, index, result, true);
    } catch (error) {
      if (!(error instanceof LlmOutputInvalidError)) throw error;
      ctx.log('warn', `Beat ${beatId}: the retry still failed; its board goes to the gate as is.`);
      continue;
    }
    await redrawBrokenDependents(c, job.spec, boards, index);
  }
  const iconSwaps = await unifyIcons(c, job, boards, ctx);
  ctx.progress(90, 'Checked across boards');
  const after = changed || iconSwaps.length > 0 ? allIssues(c, job, boards) : before;
  const warnings = [...after].flatMap(([index, issues]) =>
    issues.map((issue) => warningOf(job.spec.story.beats[index]?.id ?? String(index), issue)),
  );
  return { warnings, iconSwaps };
}

/**
 * Icon drift (P1C.12, `iconDrift`): one thing drawn with different icons on beats drawn in this
 * job takes the id used most across every board (the earliest beat's on a tie), in code. The
 * changed beats' checks run again; a beat whose swap leaves a new issue on its board is drawn
 * again once, told which icon to use (a failed redraw keeps the swapped board).
 */
async function unifyIcons(
  c: BeatStepContext,
  job: GenerateJob,
  boards: Boards,
  ctx: Ctx,
): Promise<IconSwapRecord[]> {
  const beats = job.spec.story.beats;
  const touched = new Set([...boards.touched].flatMap((i) => beats[i]?.id ?? []));
  const spec = spliceBoards({ spec: job.spec, scenes: boards.scenes });
  const swaps = iconDrift(spec, c.registries, { beatIds: touched });
  if (swaps.length === 0) return [];
  const changed = [...new Set(swaps.map((s) => beats.findIndex((b) => b.id === s.beatId)))];
  const before = new Map(changed.map((i) => [i, boardCheck(c, job.spec, boards, i, true)]));
  const swapped = withIconSwaps(spec, swaps, c.registries);
  for (const i of changed) boards.scenes[i] = swapped.scenes?.[i];
  for (const s of swaps) {
    ctx.log(
      'info',
      `Beat ${s.beatId}: "${s.title}" drawn as "${s.to}", as elsewhere (was "${s.from}").`,
    );
  }
  const redrawn = new Set<string>();
  for (const i of changed) {
    const known = new Set((before.get(i) ?? []).map(issueKey));
    const added = blockingIssues(boardCheck(c, job.spec, boards, i, true)).filter(
      (issue) => !known.has(issueKey(issue)),
    );
    if (added.length === 0) continue;
    const beatId = beats[i]?.id ?? String(i);
    const told = swaps
      .filter((s) => s.beatId === beatId)
      .map((s) => `Draw "${s.title}" with the asset "${s.to}", as the other beats do.`);
    ctx.log('warn', `Beat ${beatId}: the icon swap left ${codes(added)}: drawn again.`);
    try {
      const result = await drawBeat(c, {
        spec: job.spec,
        scenes: visibleScenes(job.spec, i, boards.scenes),
        checkScenes: boards.scenes,
        beatIndex: i,
        reason: 'retry',
        feedback: [...told, formatIssues(added)].join('\n'),
        crossBoard: true,
        ...ownBoard(job.spec, boards.scenes, i),
        ...keep(job.spec, boards.scenes, i),
      });
      const left = blockingIssues(boardCheck(c, job.spec, boards, i, true)).length;
      if (!betterThan(c, job, boards, i, result, left)) {
        ctx.log(
          'warn',
          `Beat ${beatId}: the redraw is no better; the swapped board goes to the gate.`,
        );
        continue;
      }
      record(boards, i, result, true);
      redrawn.add(beatId);
    } catch (error) {
      if (!(error instanceof LlmOutputInvalidError)) throw error;
      ctx.log('warn', `Beat ${beatId}: the redraw failed; the swapped board goes to the gate.`);
    }
  }
  return swaps.map(({ beatId, path, title, from, to }) => ({
    beatId,
    path,
    title,
    from,
    to,
    redrawn: redrawn.has(beatId),
  }));
}

/**
 * A board whose only failing issues are layout codes while a later beat of its chain holds a
 * board kept by a layout fallback (`kept_best`): that beat crowds the board and is retried
 * itself, so this one is not.
 */
function crowdedByLaterFallback(
  job: GenerateJob,
  boards: Boards,
  index: number,
  issues: readonly OutputIssue[],
): boolean {
  if (!onlyLayoutCodes(issues.map((i) => i.code))) return false;
  return beatDependents(job.spec, index).some(
    (j) => boards.scenes[j]?.fallback?.kind === 'kept_best',
  );
}

/**
 * Whether a retry's board replaces the one in place. A retry the model answered cleanly always
 * does; one kept by a layout fallback (`kept_best`) only when it leaves fewer blocking issues
 * than the `before` the board in place has, so a retry never makes a board worse.
 */
function betterThan(
  c: BeatStepContext,
  job: GenerateJob,
  boards: Boards,
  index: number,
  result: BeatResult,
  before: number,
): boolean {
  if (result.scene.fallback?.kind !== 'kept_best') return true;
  const trial = { scenes: [...boards.scenes] };
  trial.scenes[index] = result.scene;
  return blockingIssues(boardCheck(c, job.spec, trial, index, true)).length < before;
}

const issueKey = (issue: OutputIssue) => `${issue.path} ${issue.code ?? ''}`;

function allIssues(c: BeatStepContext, job: GenerateJob, boards: Boards) {
  return new Map(job.spec.story.beats.map((_, i) => [i, boardCheck(c, job.spec, boards, i, true)]));
}

function warningOf(beatId: string, issue: OutputIssue): GenerateWarning {
  return {
    beatId,
    path: issue.path,
    code: issue.code ?? null,
    message: issue.message,
    soft: issue.soft ?? false,
  };
}

const codes = (issues: readonly OutputIssue[]) =>
  [...new Set(issues.map((i) => i.code ?? 'issue'))].join(', ');

/** Saves the spec with its boards, records missing assets and sums this job's calls. */
function save(
  deps: GenerateJobDeps,
  runId: number,
  job: GenerateJob,
  boards: Boards,
  { warnings, iconSwaps }: { warnings: GenerateWarning[]; iconSwaps: IconSwapRecord[] },
  jobStepId: number,
): GenerateOutput {
  const spec = assembledSpec(job, boards);
  const saved = saveSpecVersion(deps.db, deps.dataDir, {
    runId,
    spec,
    createdBy: 'agent',
    note: versionNote(job, boards),
  });
  recordMissingAssets(
    deps.dataDir,
    runId,
    prepareRenderAssets(deps.db, deps.dataDir, runId, spec).missing,
  );
  return {
    specVersionId: saved.version.id,
    version: saved.version.version,
    beats: job.spec.story.beats.map((beat, i) => {
      const r = boards.records.get(i);
      return {
        beatId: beat.id,
        stepId: r?.stepId ?? null,
        outcome: r?.outcome ?? 'kept',
        retried: r?.retried ?? false,
      };
    }),
    warnings,
    fallbacks: boardFallbacks(job, boards),
    tagFixes: boardTagFixes(job, boards),
    iconSwaps,
    usage: jobUsage(deps.db, runId, jobStepId),
  };
}

/** The boards this job drew (or reused) that a layout fallback kept, in beat order. */
function boardFallbacks(job: GenerateJob, boards: Boards): GenerateOutput['fallbacks'] {
  return job.spec.story.beats.flatMap((beat, i) => {
    const fallback = boards.scenes[i]?.fallback;
    const drawn = boards.records.get(i)?.outcome !== 'kept';
    return fallback && drawn ? [{ beatId: beat.id, ...fallback }] : [];
  });
}

/** The tags code fixed on the boards this job drew (or reused), in beat order. */
function boardTagFixes(job: GenerateJob, boards: Boards): GenerateOutput['tagFixes'] {
  return job.spec.story.beats.flatMap((beat, i) => {
    const fixes = boards.records.get(i)?.tagFixes ?? [];
    return fixes.length > 0 ? [{ beatId: beat.id, fixes: [...fixes] }] : [];
  });
}

/** The job's fallbacks as step fallbacks: the eval report counts them, as the Researcher's. */
function stepFallbacks(job: GenerateJob, output: GenerateOutput): StepFallback[] {
  const path = (beatId: string) =>
    `$.scenes[${job.spec.story.beats.findIndex((b) => b.id === beatId)}]`;
  return [
    ...output.fallbacks.map(({ beatId, kind, codes }) => ({
      code: boardFallbackCode(kind),
      path: path(beatId),
      message: boardFallbackMessage(beatId, kind, codes),
    })),
    ...output.tagFixes.flatMap(({ beatId, fixes }) => tagFixFallbacks(beatId, path(beatId), fixes)),
  ];
}

/** The pinned spec with every board and the beats' missing-primitive requests; no errors. */
function assembledSpec(job: GenerateJob, boards: Boards): VideoSpec {
  const spec = spliceBoards({ spec: job.spec, scenes: boards.scenes });
  const requests = uniqueRequests([
    ...spec.story.missingPrimitiveRequests,
    ...[...boards.records.values()].flatMap((r) => r.requests),
  ]);
  const withRequests = { ...spec, story: { ...spec.story, missingPrimitiveRequests: requests } };
  const result = withRegistryChecks(validateVideoSpec(withRequests), withRequests, job.registries);
  if (!result.ok) {
    throw new Error(`The spec with its boards is invalid:\n${formatSpecIssues(result.errors)}`);
  }
  return result.spec;
}

function uniqueRequests(requests: readonly MissingPrimitiveRequest[]): MissingPrimitiveRequest[] {
  const seen = new Map(requests.map((r) => [`${r.name}\u0000${r.fallbackUsed}`, r]));
  return [...seen.values()];
}

function versionNote(job: GenerateJob, boards: Boards): string {
  const drawn = [...boards.records.entries()]
    .filter(([, r]) => r.outcome === 'generated')
    .map(([i]) => job.spec.story.beats[i]?.id);
  const what = job.input.beatId
    ? `beat ${job.input.beatId} regenerated (drawn: ${drawn.join(', ') || 'none'})`
    : `${job.spec.story.beats.length} boards (${drawn.length} drawn)`;
  return `Boards from v${job.specVersion}: ${what}.`;
}

/** This job's Generator calls: every beat step it started has a larger id than its own step. */
function jobUsage(db: Db, runId: number, jobStepId: number): GenerateOutput['usage'] {
  const calls = listRunLlmCalls(db, runId).filter(
    (call) => call.role === 'generator' && call.stepId !== null && call.stepId > jobStepId,
  );
  return {
    calls: calls.length,
    costUsd: calls.reduce((sum, call) => sum + call.costUsd, 0),
    inCached: calls.reduce((sum, call) => sum + call.tokensInCached, 0),
    inUncached: calls.reduce((sum, call) => sum + call.tokensInUncached, 0),
    out: calls.reduce((sum, call) => sum + call.tokensOut, 0),
  };
}

/** One log line: beats by outcome, the version, cost and cache hits, warnings left. */
export function summarize(output: GenerateOutput): string {
  const count = (outcome: string) => output.beats.filter((b) => b.outcome === outcome).length;
  const retried = output.beats.filter((b) => b.retried).length;
  const { calls, costUsd, inCached, inUncached, out } = output.usage;
  const input = inCached + inUncached;
  const hit = input > 0 ? Math.round((inCached / input) * 100) : 0;
  const n = (v: number) => v.toLocaleString('en-US');
  return (
    `Generator: ${output.beats.length} boards (${count('generated')} drawn, ` +
    `${count('reused')} reused, ${count('kept')} kept, ${retried} retried), spec v${output.version}. ` +
    `${calls} calls, $${costUsd.toFixed(4)}; cache hit ${n(inCached)} of ${n(input)} input ` +
    `tokens (${hit}%), ${n(out)} output. ${output.warnings.length} warnings for gate 3` +
    (output.fallbacks.length > 0 ? `, ${output.fallbacks.length} layout fallback(s).` : '.')
  );
}

function formatSpecIssues(issues: readonly SpecError[]): string {
  return issues.map((e) => `  ${e.path} [${e.code}] ${e.message}`).join('\n');
}
