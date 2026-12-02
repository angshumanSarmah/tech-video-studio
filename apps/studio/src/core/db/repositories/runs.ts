import {
  resolveRunSettings,
  ResolvedRunSettingsSchema,
  RunSettingsSchema,
  StepRequestsSchema,
  type GateId,
  type PipelineStepId,
  type StepRequests,
  type ResolvedRunSettings,
  type RunSettings,
  type RunSettingsSource,
  type RunSettingsInput,
  type RunStatus,
  type Stage,
} from '@explainer-studio/shared';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { Db, Executor } from '../client.ts';
import { exports, jobs, llmCalls, runSources, runs, series, sources, topics } from '../schema.ts';

type RunRow = typeof runs.$inferSelect;

export type Run = Omit<RunRow, 'settings' | 'resolvedSettings' | 'stepRequests'> & {
  readonly settings: RunSettings;
  readonly resolvedSettings: ResolvedRunSettings;
  readonly stepRequests: StepRequests;
};

export interface NewRun {
  readonly topicId: number;
  readonly seriesId: number;
  readonly settings?: RunSettingsInput;
  /** The app settings as they are now: the run's snapshot resolves from them, once. */
  readonly app: RunSettingsSource;
  /** A part of a multi-part video (P1C.9). */
  readonly part?: { readonly parentRunId: number; readonly index: number; readonly count: number };
  /** Use this snapshot as it is instead of resolving one (a part takes its parent's). */
  readonly snapshot?: ResolvedRunSettings;
  /** Where the orchestrator starts the run (default `ingest`; a part starts at `script`). */
  readonly pipelineStep?: PipelineStepId;
}

/** Settings JSON can be hand-edited on disk, so it is validated on read as well as write. */
function toRun(row: RunRow): Run {
  return {
    ...row,
    settings: RunSettingsSchema.parse(row.settings),
    resolvedSettings: ResolvedRunSettingsSchema.parse(row.resolvedSettings),
    stepRequests: StepRequestsSchema.parse(row.stepRequests),
  };
}

/** Inserts a run with its settings snapshot (`RunSettingsConflictError` when they conflict). */
export function createRun(db: Executor, input: NewRun): Run {
  const settings = RunSettingsSchema.parse(input.settings ?? {});
  const row = db
    .insert(runs)
    .values({
      topicId: input.topicId,
      seriesId: input.seriesId,
      settings,
      resolvedSettings: input.snapshot ?? resolveRunSettings(settings, input.app),
      ...(input.pipelineStep ? { pipelineStep: input.pipelineStep } : {}),
      ...(input.part
        ? {
            parentRunId: input.part.parentRunId,
            partIndex: input.part.index,
            partCount: input.part.count,
          }
        : {}),
    })
    .returning()
    .get();
  return toRun(row);
}

export function getRun(db: Executor, id: number): Run | undefined {
  const row = db.select().from(runs).where(eq(runs.id, id)).get();
  return row && toRun(row);
}

/** Statuses a run never leaves. */
export const TERMINAL_RUN_STATUSES = ['done', 'failed', 'cancelled'] as const satisfies RunStatus[];

/**
 * Sets the status of a run that has not finished yet. Returns the updated run, or undefined when
 * the run is unknown or already terminal (nothing changed).
 */
export function setActiveRunStatus(db: Executor, id: number, status: RunStatus): Run | undefined {
  const row = db
    .update(runs)
    .set({ status })
    .where(and(eq(runs.id, id), notInArray(runs.status, TERMINAL_RUN_STATUSES)))
    .returning()
    .get();
  return row && toRun(row);
}

/** A failed run made active again (resumed); undefined when it was not failed. */
export function reopenFailedRun(db: Executor, id: number): Run | undefined {
  const row = db
    .update(runs)
    .set({ status: 'running' })
    .where(and(eq(runs.id, id), eq(runs.status, 'failed')))
    .returning()
    .get();
  return row && toRun(row);
}

/** The gate that waits for a review once even with auto-approve on (`resume --only`), or none. */
export function setHoldGate(db: Executor, id: number, gate: GateId | null): void {
  db.update(runs).set({ holdGate: gate }).where(eq(runs.id, id)).run();
}

/**
 * A run made active again for a rerun (`rerunRun`): failed or done back to running. Undefined
 * when it was cancelled (that is final).
 */
export function restartRun(db: Executor, id: number): Run | undefined {
  const row = db
    .update(runs)
    .set({ status: 'running' })
    .where(and(eq(runs.id, id), notInArray(runs.status, ['cancelled'])))
    .returning()
    .get();
  return row && toRun(row);
}

/** Moves the orchestrator's cursor: the step the run is in, and the job that step queued. */
export function setPipelineStep(
  db: Executor,
  id: number,
  step: PipelineStepId,
  stepJobId: number | null,
): void {
  db.update(runs).set({ pipelineStep: step, stepJobId }).where(eq(runs.id, id)).run();
}

/** Replaces a run's overrides and its settings snapshot (P1C.9: only between jobs). */
export function setRunSettings(
  db: Executor,
  id: number,
  settings: RunSettings,
  snapshot: ResolvedRunSettings,
): Run | undefined {
  const row = db
    .update(runs)
    .set({
      settings: RunSettingsSchema.parse(settings),
      resolvedSettings: ResolvedRunSettingsSchema.parse(snapshot),
    })
    .where(eq(runs.id, id))
    .returning()
    .get();
  return row && toRun(row);
}

/** Replaces the extra payloads a gate decision left for the run's next jobs. */
export function setStepRequests(db: Executor, id: number, requests: StepRequests): void {
  db.update(runs)
    .set({ stepRequests: StepRequestsSchema.parse(requests) })
    .where(eq(runs.id, id))
    .run();
}

/** Records the stage of the job a run is running (`current_stage`). */
export function setCurrentStage(db: Executor, id: number, stage: Stage): void {
  db.update(runs).set({ currentStage: stage }).where(eq(runs.id, id)).run();
}

/** A multi-part video's parts, by part number. */
export function listPartRuns(db: Executor, parentRunId: number): Run[] {
  return db
    .select()
    .from(runs)
    .where(eq(runs.parentRunId, parentRunId))
    .orderBy(asc(runs.partIndex))
    .all()
    .map(toRun);
}

/** Runs in any of these statuses, oldest first. */
export function listRunsByStatus(db: Executor, statuses: readonly RunStatus[]): Run[] {
  return db
    .select()
    .from(runs)
    .where(inArray(runs.status, [...statuses]))
    .orderBy(asc(runs.id))
    .all()
    .map(toRun);
}

/**
 * A run plus what lists show beside it: why it failed (the error of its newest failed job) while
 * it is failed, else null; its topic's title, its series and what its own LLM calls cost.
 */
export type RunSummary = Run & {
  readonly lastError: string | null;
  readonly topicTitle: string;
  readonly seriesName: string;
  readonly seriesLabel: string;
  readonly seriesAccent: string;
  readonly costUsd: number;
  /** The run's export (its finished video), else null: one row per run, refreshed on rerun. */
  readonly exportId: number | null;
};

/**
 * Error of the run's newest failed job, only while the run is failed: a run that was resumed
 * past it (or rerun) has no error, and the old one stays on its timeline's failed attempt. A
 * correlated subquery, so a run list stays one query. Built with the query builder, which
 * qualifies columns in `where`; inside a raw `sql` template, `jobs.run_id = runs.id` would render
 * unqualified and compare the job with itself.
 */
function lastErrorOf(db: Executor) {
  const newestFailed = db
    .select({ error: jobs.error })
    .from(jobs)
    .where(and(eq(jobs.runId, runs.id), eq(jobs.status, 'failed'), eq(runs.status, 'failed')))
    .orderBy(desc(jobs.id))
    .limit(1);
  return sql<string | null>`(${newestFailed})`;
}

/** What the run's own LLM calls cost, as a correlated subquery (see `lastErrorOf`). */
function costOf(db: Executor) {
  const spent = db
    .select({ total: sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)` })
    .from(llmCalls)
    .where(eq(llmCalls.runId, runs.id));
  return sql<number>`(${spent})`;
}

/** The run's newest export, as a correlated subquery (see `lastErrorOf`). */
function exportOf(db: Executor) {
  const newest = db
    .select({ id: exports.id })
    .from(exports)
    .where(eq(exports.runId, runs.id))
    .orderBy(desc(exports.id))
    .limit(1);
  return sql<number | null>`(${newest})`;
}

function selectSummaries(db: Executor) {
  return db
    .select({
      ...getTableColumns(runs),
      lastError: lastErrorOf(db),
      topicTitle: topics.title,
      seriesName: series.name,
      seriesLabel: series.label,
      seriesAccent: series.accentColour,
      costUsd: costOf(db),
      exportId: exportOf(db),
    })
    .from(runs)
    .innerJoin(topics, eq(topics.id, runs.topicId))
    .innerJoin(series, eq(series.id, runs.seriesId));
}

type SummaryRow = RunRow & Omit<RunSummary, keyof Run>;

function toRunSummary(row: SummaryRow): RunSummary {
  const {
    lastError,
    topicTitle,
    seriesName,
    seriesLabel,
    seriesAccent,
    costUsd,
    exportId,
    ...run
  } = row;
  return {
    ...toRun(run),
    lastError,
    topicTitle,
    seriesName,
    seriesLabel,
    seriesAccent,
    costUsd: Number(costUsd),
    exportId: exportId === null ? null : Number(exportId),
  };
}

export function getRunSummary(db: Executor, id: number): RunSummary | undefined {
  const row = selectSummaries(db).where(eq(runs.id, id)).get();
  return row && toRunSummary(row);
}

/** A multi-part video's parts, by part number. */
export function listPartSummaries(db: Executor, parentRunId: number): RunSummary[] {
  return selectSummaries(db)
    .where(eq(runs.parentRunId, parentRunId))
    .orderBy(asc(runs.partIndex))
    .all()
    .map(toRunSummary);
}

/** Newest first. */
export function listRuns(db: Executor): RunSummary[] {
  return selectSummaries(db).orderBy(desc(runs.id)).all().map(toRunSummary);
}

/** An exported run anchors variety memory (usage history), so it can never be deleted. */
export class RunHasExportsError extends Error {
  constructor(readonly runId: number) {
    super(`Run ${runId} has exports and cannot be deleted`);
    this.name = 'RunHasExportsError';
  }
}

/**
 * Deletes a run that never exported; its steps, gates, specs and usage history cascade. Returns
 * false for an unknown id. The `exports` FK is `restrict`, so the DB enforces this too.
 */
export function deleteRun(db: Db, id: number): boolean {
  return db.transaction((tx) => {
    const exported = tx.select({ id: exports.id }).from(exports).where(eq(exports.runId, id)).get();
    if (exported) throw new RunHasExportsError(id);
    return tx.delete(runs).where(eq(runs.id, id)).run().changes > 0;
  });
}

export interface RunSourceVersion {
  readonly sourceId: number;
  readonly contentHash: string;
}

/**
 * Pins the current version of every extracted source of the run's topic to the run. Sources
 * already pinned keep their original hash, so a later re-fetch never changes what the run used,
 * except those in `repin`: the ones this run fetched again (a gate's re-fetch), which pin their
 * new text.
 */
export function recordRunSources(
  db: Db,
  runId: number,
  repin: readonly number[] = [],
): RunSourceVersion[] {
  return db.transaction((tx) => {
    const run = tx.select({ topicId: runs.topicId }).from(runs).where(eq(runs.id, runId)).get();
    if (!run) throw new Error(`Run ${runId} not found`);
    const current = tx
      .select({ sourceId: sources.id, contentHash: sources.contentHash })
      .from(sources)
      .where(and(eq(sources.topicId, run.topicId), isNotNull(sources.contentHash)))
      .all()
      .filter((s): s is RunSourceVersion => s.contentHash !== null);
    if (current.length > 0) {
      tx.insert(runSources)
        .values(current.map((s) => ({ runId, ...s })))
        .onConflictDoNothing()
        .run();
      for (const s of current.filter((c) => repin.includes(c.sourceId))) {
        tx.update(runSources)
          .set({ contentHash: s.contentHash })
          .where(and(eq(runSources.runId, runId), eq(runSources.sourceId, s.sourceId)))
          .run();
      }
    }
    return listRunSources(tx, runId);
  });
}

export function listRunSources(db: Executor, runId: number): RunSourceVersion[] {
  return db
    .select({ sourceId: runSources.sourceId, contentHash: runSources.contentHash })
    .from(runSources)
    .where(eq(runSources.runId, runId))
    .orderBy(runSources.sourceId)
    .all();
}
