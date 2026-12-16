import { createHash } from 'node:crypto';
import type { Registries } from '@explainer-studio/renderer/catalog';
import {
  GeneratorBeatInputSchema,
  GeneratorBeatOutputSchema,
  GeneratorOutputSchema,
  type BeatScene,
  type BeatStepReason,
  type BoardFallback,
  type GeneratorBeatInput,
  type GeneratorBeatOutput,
  type GeneratorOutput,
  type LogLevel,
  type ResearchNotes,
  type VideoSpec,
} from '@explainer-studio/shared';
import {
  beatSceneInputPath,
  beatSceneOutputPath,
  readDataJson,
  writeDataJson,
} from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import {
  doneBeatSteps,
  failRunStep,
  finishRunStep,
  setRunStepInput,
  startRunStep,
} from '#core/db/repositories/run-steps.ts';
import { LlmOutputInvalidError, type LlmClient } from '#worker/llm/client.ts';
import type { BuiltPrompt } from '#core/agents/types.ts';
import { buildPrompt } from '#core/agents/prompt-builder.ts';
import type { PromptVariables } from '#core/agents/prompt-variables.ts';
import type { PromptTemplates } from '#core/agents/prompts/templates.ts';
import { generatorCheck, type GeneratorCheckDeps, type ScenePlacement } from './check.ts';
import { generatorUserMessage } from './input.ts';
import {
  answerBoard,
  boardFallback,
  placedBoard,
  recordingCheck,
  type CheckedAnswer,
  type ChosenFallback,
} from './layout-fallback.ts';
import { ownBoardPlacement } from './own-board.ts';

/**
 * One Generator beat attempt (P1C.7): build the beat's prompt, reuse a finished step with the
 * same input hash, else call the model (after the job's warm-up call) with `generatorCheck`,
 * swap near-identical asset ids, and write the beat's input and board files on its own
 * `run_steps` row (stage `generate`, `beat_id`).
 */

export interface BeatStepContext {
  readonly db: Db;
  readonly dataDir: string;
  readonly llm: LlmClient;
  readonly prompts: PromptTemplates;
  readonly variables: PromptVariables;
  /** `generatorCatalogueBlock(registries)`, built once per job. */
  readonly catalogue: string;
  readonly styleRules?: string;
  /** The Generator's model (`settings.llm.models.generator`), part of the input hash. */
  readonly model: string;
  readonly runId: number;
  readonly notes: ResearchNotes;
  readonly registries: Registries;
  readonly warmUp: <T>(call: () => Promise<T>) => Promise<T>;
  /**
   * Keep a board that still fails on layout codes only after the last repair, split onto a fresh
   * board or as it is (`chooseLayoutFallback`), instead of failing the beat. The generate job and
   * the Curator's repairs set it.
   */
  readonly layoutFallback?: boolean;
  readonly signal: AbortSignal;
  readonly log: (level: LogLevel, message: string) => void;
}

export interface BeatRequest {
  readonly spec: VideoSpec;
  /** The boards this beat may see (`visibleScenes`): they shape its prompt. */
  readonly scenes: readonly (BeatScene | undefined)[];
  /** The boards its answer is checked against; default `scenes` (the post-pass passes all). */
  readonly checkScenes?: readonly (BeatScene | undefined)[];
  readonly beatIndex: number;
  readonly reason: BeatStepReason;
  readonly feedback?: string;
  /** Mixed into the hash so a regenerate calls the model again (the job id). */
  readonly salt?: string;
  /** Check across boards too (the post-pass retry). */
  readonly crossBoard?: boolean;
  /**
   * The board this draw replaces, when code split it onto a board of its own (`splitBoardOf`):
   * the answer goes onto its own board again (`own-board.ts`) and keeps the split's mark.
   */
  readonly ownBoard?: BeatScene;
  /**
   * Ids a later beat of this board acts on (`keptIds`): the answer must keep them. Part of the
   * prompt, so it is part of the input hash too.
   */
  readonly keepIds?: readonly string[];
}

export interface BeatResult {
  readonly stepId: number;
  readonly scene: BeatScene;
  readonly output: GeneratorBeatOutput;
  /** A finished step with the same input was reused: no call was made. */
  readonly reused: boolean;
  /** A layout fallback this draw took (not one it reused or carried over). */
  readonly fallback?: BoardFallback;
}

export async function drawBeat(c: BeatStepContext, req: BeatRequest): Promise<BeatResult> {
  const beat = req.spec.story.beats[req.beatIndex];
  if (!beat) throw new Error(`No story beat at index ${req.beatIndex}.`);
  const prompt = beatPrompt(c, req);
  const input: GeneratorBeatInput = {
    beatId: beat.id,
    beatIndex: req.beatIndex,
    reason: req.reason,
    inputHash: inputHash(c.model, prompt, req),
    model: c.model,
    promptVersion: prompt.versions.role,
    feedback: req.feedback ?? null,
  };
  const reused = reusableStep(c, input);
  if (reused) return { ...reused, reused: true };
  return callBeat(c, req, prompt, input);
}

function beatPrompt(c: BeatStepContext, req: BeatRequest): BuiltPrompt {
  const message = generatorUserMessage({
    spec: req.spec,
    scenes: req.scenes,
    beatIndex: req.beatIndex,
    notes: c.notes,
    registries: c.registries,
    ...(req.keepIds?.length ? { keepIds: req.keepIds } : {}),
    ...(req.feedback ? { feedback: req.feedback } : {}),
  });
  return buildPrompt(c.prompts, {
    role: 'generator',
    variables: c.variables,
    catalogue: c.catalogue,
    ...(c.styleRules ? { styleRules: c.styleRules } : {}),
    input: message,
  });
}

/** What decides the answer: model, prompt versions and messages, the check, a regenerate's salt. */
export function inputHash(model: string, prompt: BuiltPrompt, req: BeatRequest): string {
  const key = {
    model,
    versions: prompt.versions,
    messages: prompt.messages,
    check: req.crossBoard ? 'cross-board' : 'beat',
    salt: req.salt ?? null,
    ...(req.ownBoard ? { ownBoard: true } : {}),
  };
  return createHash('sha256').update(JSON.stringify(key)).digest('hex');
}

/** The newest finished step of this beat with the same input hash, if any. */
function reusableStep(
  c: BeatStepContext,
  input: GeneratorBeatInput,
): Omit<BeatResult, 'reused'> | undefined {
  for (const step of doneBeatSteps(c.db, c.runId, 'generate', input.beatId)) {
    if (!step.inputPath || !step.outputPath) continue;
    const before = GeneratorBeatInputSchema.safeParse(readDataJson(c.dataDir, step.inputPath));
    if (!before.success || before.data.inputHash !== input.inputHash) continue;
    const output = GeneratorBeatOutputSchema.safeParse(readDataJson(c.dataDir, step.outputPath));
    if (output.success) return { stepId: step.id, scene: output.data.scene, output: output.data };
  }
  return undefined;
}

/** The model's answer, or (when the last repair failed on layout codes only) a fallback's. */
async function askBeat(
  c: BeatStepContext,
  prompt: BuiltPrompt,
  input: GeneratorBeatInput,
  stepId: number,
  boards: GeneratorCheckDeps,
  place: ScenePlacement | undefined,
): Promise<{ value: GeneratorOutput; fallback?: ChosenFallback }> {
  const answers: CheckedAnswer[] = [];
  const check = generatorCheck(boards, place);
  try {
    const result = await c.warmUp(() =>
      c.llm.callJson({
        role: 'generator',
        prompt,
        schema: GeneratorOutputSchema,
        runId: c.runId,
        stepId,
        check: c.layoutFallback ? recordingCheck(check, answers) : check,
        replayKey: input.beatId,
        beatId: input.beatId,
        signal: c.signal,
        log: (level, message) => c.log(level, `Beat ${input.beatId}: ${message}`),
      }),
    );
    return { value: result.value };
  } catch (error) {
    if (!(error instanceof LlmOutputInvalidError) || !c.layoutFallback) throw error;
    const fallback = boardFallback(boards, answers, place);
    if (!fallback) throw error;
    logFallback(c, input.beatId, fallback);
    return { value: fallback.value, fallback };
  }
}

function logFallback(c: BeatStepContext, beatId: string, chosen: ChosenFallback): void {
  const codes = chosen.fallback.codes.join(', ');
  const message =
    chosen.fallback.kind === 'split'
      ? `moved onto a fresh board, carrying ${chosen.carried?.length ?? 0} element(s) ` +
        `(${chosen.carried?.join(', ') || 'none'}): it did not fit its board (${codes}).`
      : `the best attempt is kept with ${codes} for the post-pass and the Curator to try again.`;
  c.log('warn', `Beat ${beatId}: the last repair still failed on layout only; ${message}`);
}

/** An answer as the beat's board (`answerBoard`), its settling notes logged. */
function boardOutput(
  c: BeatStepContext,
  boards: GeneratorCheckDeps,
  value: GeneratorOutput,
): GeneratorBeatOutput {
  const { output, notes } = answerBoard(boards, value);
  const beatId = output.scene.beatId;
  for (const note of notes) c.log('warn', `Beat ${beatId}: ${note}`);
  return output;
}

async function callBeat(
  c: BeatStepContext,
  req: BeatRequest,
  prompt: BuiltPrompt,
  input: GeneratorBeatInput,
): Promise<BeatResult> {
  const step = startRunStep(c.db, { runId: c.runId, stage: 'generate', beatId: input.beatId });
  try {
    const inputPath = beatSceneInputPath(c.runId, input.beatId, step.id);
    setRunStepInput(c.db, step.id, writeDataJson(c.dataDir, inputPath, input));
    const boards: GeneratorCheckDeps = {
      spec: req.spec,
      scenes: req.checkScenes ?? req.scenes,
      beatIndex: req.beatIndex,
      notes: c.notes,
      registries: c.registries,
      ...(req.crossBoard ? { crossBoard: true } : {}),
    };
    const place = req.ownBoard ? ownBoardPlacement(boards) : undefined;
    const answer = await askBeat(c, prompt, input, step.id, boards, place);
    const scene =
      answer.fallback?.scene ?? ownBoardScene(boards, answer.value, place, req.ownBoard);
    const output = { ...boardOutput(c, boards, answer.value), ...(scene ? { scene } : {}) };
    for (const s of output.swaps) {
      c.log('info', `Beat ${input.beatId}: asset "${s.from}" read as "${s.to}" (${s.path}).`);
    }
    const outputPath = beatSceneOutputPath(c.runId, input.beatId, step.id);
    finishRunStep(c.db, step.id, writeDataJson(c.dataDir, outputPath, output));
    const fallback = answer.fallback?.fallback;
    return {
      stepId: step.id,
      scene: output.scene,
      output,
      reused: false,
      ...(fallback ? { fallback } : {}),
    };
  } catch (error) {
    failRunStep(c.db, step.id, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

/**
 * A clean answer for a beat that stays on its own board: placed there, with the split's mark
 * of the board it replaces (the beat is still off the board the plan gave it). Undefined when
 * the beat is drawn as the plan has it.
 */
function ownBoardScene(
  boards: GeneratorCheckDeps,
  value: GeneratorOutput,
  place: ScenePlacement | undefined,
  replaced: BeatScene | undefined,
): BeatScene | undefined {
  if (!place || !replaced) return undefined;
  const scene = placedBoard(boards, value, place);
  const kept = replaced.fallback && scene.continuesPrevious === false;
  return kept ? { ...scene, fallback: replaced.fallback } : scene;
}
