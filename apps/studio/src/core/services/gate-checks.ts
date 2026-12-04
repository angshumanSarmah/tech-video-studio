import {
  sourceQuality,
  type SourceThinReason,
  citableChunks,
  researchGateFindings,
  researchNotesProblems,
  SourceChunksFileSchema,
  topicMatchMessage,
  type DirectorInput,
  type ResearchInput,
  type ResearchSourceStat,
  type SpecError,
} from '@explainer-studio/shared';
import { planCheckDeps, planIssues, splitPlanIssues } from '../checks/plan.ts';
import { readFileSync } from 'node:fs';
import { readDataJson, resolveDataPath, sourceChunksPath, sourceTextPath } from '../data-files.ts';
import type { Executor } from '../db/client.ts';
import type { Run } from '../db/repositories/runs.ts';
import {
  getSource,
  listTopicSources,
  sourceOrigin,
  type Source,
} from '../db/repositories/sources.ts';
import { OrchestratorStateError } from '../errors.ts';
import {
  directCheckContext,
  directContract,
  type DirectCheckContext,
} from '../agents/director/contract.ts';
import { readSavedContext } from '../agents/stage-contract.ts';
import { latestDirection, type RunDirection } from './direction.ts';
import { readStepFallbacks } from './fallbacks.ts';
import { latestResearch, researchOfStep, type RunResearch } from './research-notes.ts';

/**
 * The checks of gates 1 and 2 (P1C.9 step 9), shared by the orchestrator (what blocks
 * auto-approve) and the gate view (what it shows). Research: the notes' own checks, then thin
 * research and sources that disagree, as the run's `research.disagreementBlocks` says
 * (`researchGateFindings`). Beat sheet: the Director's checks
 * (`planIssues`), the advisory ones as warnings with the earlier topics close to this one. An
 * agent's answer passes its own checks to finish its step, so these block mostly a user's
 * edit, and research that is thin or disputed.
 */

export interface ResearchReview {
  readonly research: RunResearch;
  readonly sources: ResearchSourceStat[];
  /** The notes' check findings (citations, numbers), then thin research and disagreements. */
  readonly blocking: SpecError[];
  /**
   * Never blocking: disagreements the run's rule leaves advisory, many and thin sources, then the
   * step's fallbacks (a number dropped on the Researcher's last attempt).
   */
  readonly warnings: SpecError[];
  /** The notes' check findings alone (the gate's `checks`). */
  readonly checks: SpecError[];
}

export function researchReview(
  db: Executor,
  dataDir: string,
  run: Run,
): ResearchReview | undefined {
  const research = latestResearch(db, dataDir, run.id);
  if (!research) return undefined;
  const sources = researchSourceStats(db, dataDir, run, research.input);
  const checks = researchNotesProblems(research.notes, citableChunks(research.input));
  const findings = researchGateFindings(research.notes, sources, run.resolvedSettings.research);
  return {
    research,
    sources,
    checks,
    blocking: [...checks, ...findings.blocking],
    warnings: [...findings.warnings, ...fallbackWarnings(dataDir, research.step)],
  };
}

/** What the step's agent left undone by code (`number_dropped`): advisory, never blocking. */
function fallbackWarnings(dataDir: string, step: RunResearch['step']): SpecError[] {
  return readStepFallbacks(dataDir, step).map(({ path, code, message }) => ({
    path,
    code,
    message,
  }));
}

/**
 * Each source the research step read (its pinned version's length and chunks, and how many
 * chunks were sent), then each of the topic's sources that failed, with why.
 */
export function researchSourceStats(
  db: Executor,
  dataDir: string,
  run: Run,
  input: ResearchInput,
): ResearchSourceStat[] {
  const read = input.sources.map((s): ResearchSourceStat => {
    const source = getSource(db, s.sourceId);
    const file = SourceChunksFileSchema.parse(
      readDataJson(dataDir, sourceChunksPath(run.topicId, s.sourceId, s.contentHash)),
    );
    return {
      ...describe(source, s.sourceId, s.origin),
      title: s.title,
      extractedAt: s.fetchedAt,
      read: {
        chars: file.chunks.at(-1)?.end ?? 0,
        chunks: file.chunks.length,
        sentChunks: s.chunks.length,
        ...qualityOf(dataDir, run.topicId, s),
        omittedChunks: omittedOf(input, s.sourceId),
        textPath: sourceTextPath(run.topicId, s.sourceId, s.contentHash),
      },
    };
  });
  const readIds = new Set(input.sources.map((s) => s.sourceId));
  const failed = listTopicSources(db, run.topicId)
    .filter((s) => s.status === 'failed' && !readIds.has(s.id))
    .map((s): ResearchSourceStat => ({
      ...describe(s, s.id, sourceOrigin(s)),
      extractedAt: s.extractedAt?.toISOString() ?? null,
      read: null,
    }));
  return [...read, ...failed];
}

/** The source's chunks the token budget left out of the step, in source order. */
function omittedOf(input: ResearchInput, sourceId: number) {
  return input.omittedChunks
    .filter((c) => c.sourceId === sourceId)
    .map((c) => ({ id: c.id, tokens: c.tokens }));
}

function describe(source: Source | undefined, sourceId: number, origin: string) {
  return {
    sourceId,
    kind: source?.kind ?? 'url',
    origin: source ? sourceOrigin(source) : origin,
    title: source?.title ?? null,
    titleDerived: source?.titleDerived ?? false,
    status: source?.status ?? 'extracted',
    error: source?.error ?? null,
    errorCode: source?.errorCode ?? null,
  } as const;
}

export interface BeatSheetReview {
  readonly direction: RunDirection;
  /** Every plan issue. */
  readonly issues: SpecError[];
  /** The plan issues that keep the gate from approving itself. */
  readonly blocking: SpecError[];
  /**
   * Never blocking (P1C.10): advisory plan issues (`hook_repeated`), then earlier topics close
   * to this run's, as the Director read them (`topic_similar`).
   */
  readonly warnings: SpecError[];
}

export function beatSheetReview(
  db: Executor,
  dataDir: string,
  run: Run,
): BeatSheetReview | undefined {
  const direction = latestDirection(db, dataDir, run.id);
  if (!direction) return undefined;
  const context = beatSheetContext(db, dataDir, run, direction);
  const deps = planDeps(context, direction.input);
  const issues = planIssues(direction.plan, deps);
  const { blocking, warnings } = splitPlanIssues(issues, deps.video.explanationLevel);
  return {
    direction,
    issues,
    blocking,
    warnings: [...warnings, ...similarTopicWarnings(direction.input)],
  };
}

/** `topic_similar`: one per earlier topic the Director's memory found close to this one. */
function similarTopicWarnings(input: DirectorInput): SpecError[] {
  return (input.memory.similarTopics ?? []).map((match) => ({
    path: '$.meta.title',
    code: 'topic_similar',
    message: topicMatchMessage(match),
  }));
}

/**
 * The beat-sheet checks' context (P1C.14): the Director step's saved check context, what its own
 * check read when the step was frozen (a gate edit's step has its own copy). A step frozen before
 * saved contexts (E4) has none: its context is read from the run as it is now.
 */
export function beatSheetContext(
  db: Executor,
  dataDir: string,
  run: Run,
  direction: RunDirection,
): DirectCheckContext {
  return (
    readSavedContext(dataDir, directContract, direction.step) ??
    liveBeatSheetContext(db, dataDir, run, direction.input)
  );
}

function liveBeatSheetContext(
  db: Executor,
  dataDir: string,
  run: Run,
  input: DirectorInput,
): DirectCheckContext {
  const research = researchOfStep(db, dataDir, input.researchStepId);
  if (!research) {
    throw new OrchestratorStateError(`Research step ${input.researchStepId} is not finished.`);
  }
  return directCheckContext({ db, dataDir }, run, research);
}

/** The beat-sheet checks' deps: a Director step's input with its check context. */
export function planDeps(context: DirectCheckContext, input: DirectorInput) {
  return planCheckDeps({ ...context, input });
}

/** How much the pinned version's text says (`sourceQuality`), for `source_thin`. */
function qualityOf(
  dataDir: string,
  topicId: number,
  s: { sourceId: number; contentHash: string },
): { substantiveChars: number; thin: SourceThinReason[]; pointsAtImage: boolean } {
  const text = readFileSync(
    resolveDataPath(dataDir, sourceTextPath(topicId, s.sourceId, s.contentHash)),
    'utf8',
  );
  const quality = sourceQuality(text);
  return {
    substantiveChars: quality.substantiveChars,
    thin: [...quality.thin],
    pointsAtImage: quality.pointsAtImage,
  };
}
