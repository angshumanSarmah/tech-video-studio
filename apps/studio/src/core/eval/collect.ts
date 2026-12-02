import {
  CuratorReportSchema,
  GATE_IDS,
  GenerateOutputSchema,
  RepairOutputSchema,
  validateVideoSpec,
  type RenderableVideoSpec,
  type Stage,
} from '@explainer-studio/shared';
import {
  boardFill,
  boardTexts,
  labelOverlaps,
  thinContinuingBeats,
  type Registries,
} from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import { and, asc, gte, isNull, lt } from 'drizzle-orm';
import type { z } from 'zod';
import { approvedRegistries } from '#core/assets/library.ts';
import { readDataJson } from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import { listRunEventsOfTypes, type StoredEvent } from '#core/db/repositories/events.ts';
import { listRunExports } from '#core/db/repositories/exports.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { listRunLlmCalls } from '#core/db/repositories/llm-calls.ts';
import { stageSteps } from '#core/db/repositories/run-steps.ts';
import { getRunSummary, listPartSummaries, type RunSummary } from '#core/db/repositories/runs.ts';
import { getLatestSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { llmCalls } from '#core/db/schema.ts';
import { readGate } from '#core/services/gates.ts';
import type {
  CallFact,
  GateEventFact,
  JobFact,
  ProbeFacts,
  RunFacts,
  RunStatusFact,
  VideoFacts,
} from './facts.ts';

/**
 * Reads one video's facts for the eval report from the DB and its run folders (`facts.ts`).
 * Read only. `window` bounds the run-less calls (the Asset drafter's) counted with this video:
 * those made while it ran, up to the next video's start.
 */
export interface CollectOptions {
  readonly index: number;
  readonly window: { readonly fromMs: number; readonly toMs: number };
  readonly registries?: Registries;
}

export function collectVideoFacts(
  db: Db,
  dataDir: string,
  rootRunId: number,
  options: CollectOptions,
): VideoFacts {
  const root = getRunSummary(db, rootRunId);
  if (!root) throw new Error(`Run ${rootRunId} not found.`);
  const registries = options.registries ?? approvedRegistries(db, dataDir);
  const runs = [root, ...listPartSummaries(db, rootRunId)].map((run) =>
    runFacts(db, dataDir, run, registries),
  );
  const lastMs = Math.max(
    root.createdAt.getTime(),
    ...runs.flatMap((r) => r.runStatus.map((s) => s.atMs)),
  );
  return {
    index: options.index,
    title: root.topicTitle,
    series: root.seriesName,
    rootRunId,
    runs,
    runlessCalls: runlessCalls(db, options.window.fromMs, options.window.toMs),
    wallMs: lastMs - root.createdAt.getTime(),
  };
}

function runFacts(db: Db, dataDir: string, run: RunSummary, registries: Registries): RunFacts {
  const events = listRunEventsOfTypes(db, run.id, ['run_status', 'gate', 'job_status', 'log']);
  const spec = latestSpec(db, dataDir, run.id);
  const exportRow = listRunExports(db, run.id)[0];
  return {
    id: run.id,
    partIndex: run.partIndex,
    status: run.status,
    pipelineStep: run.pipelineStep,
    lastError: run.lastError,
    createdAtMs: run.createdAt.getTime(),
    autoApprove: run.settings.autoApprove,
    runStatus: events.flatMap(runStatusFact),
    gates: events.flatMap(gateFact),
    warnings: events.flatMap((e) =>
      e.type === 'log' && e.payload.level === 'warn' ? [e.payload.message] : [],
    ),
    jobs: jobFacts(db, run.id, events),
    calls: listRunLlmCalls(db, run.id).map((c) => ({
      role: c.role,
      attempt: c.attempt,
      error: c.error,
      costUsd: c.costUsd,
    })),
    curate: stepOutputs(db, dataDir, run.id, 'curate', CuratorReportSchema),
    generate: stepOutputs(db, dataDir, run.id, 'generate', GenerateOutputSchema),
    repairs: stepOutputs(db, dataDir, run.id, 'repair', RepairOutputSchema),
    gateWarningCodes: gateWarningCodes(db, dataDir, run.id),
    waiting: waitingGate(db, dataDir, run),
    targetSec: spec?.spec.meta.targetLengthSec ?? null,
    rangeSec: {
      min: run.resolvedSettings.video.lengthMinSec,
      max: run.resolvedSettings.video.lengthMaxSec,
    },
    exportSec: exportRow ? exportRow.durationMs / 1000 : null,
    beats: spec ? beatSpans(spec.spec) : [],
    probes: spec ? probes(spec.spec, spec.version, registries) : null,
  };
}

function runStatusFact(e: StoredEvent): RunStatusFact[] {
  if (e.type !== 'run_status') return [];
  return [{ step: e.payload.step ?? null, status: e.payload.status, atMs: e.createdAt.getTime() }];
}

function gateFact(e: StoredEvent): GateEventFact[] {
  if (e.type !== 'gate') return [];
  return [
    {
      gate: e.payload.gate,
      status: e.payload.status,
      decidedBy: e.payload.decidedBy ?? null,
      blocking: e.payload.blocking ?? [],
      action: e.payload.decision?.action ?? null,
      atMs: e.createdAt.getTime(),
    },
  ];
}

/** Each job with when it started running and when it ended, from its `job_status` events. */
function jobFacts(db: Db, runId: number, events: readonly StoredEvent[]): JobFact[] {
  const times = new Map<number, { start: number | null; end: number | null }>();
  for (const e of events) {
    if (e.type !== 'job_status' || e.jobId === null) continue;
    const t = times.get(e.jobId) ?? { start: null, end: null };
    const at = e.createdAt.getTime();
    if (e.payload.status === 'running' && t.start === null) t.start = at;
    if (['done', 'failed', 'cancelled'].includes(e.payload.status)) t.end = at;
    times.set(e.jobId, t);
  }
  return listRunJobs(db, runId).map((job) => ({
    id: job.id,
    type: job.type,
    status: job.status,
    startMs: times.get(job.id)?.start ?? null,
    endMs: times.get(job.id)?.end ?? null,
    error: job.error,
  }));
}

/** Finished whole-stage steps' outputs, oldest first; one that no longer parses is skipped. */
function stepOutputs<S extends z.ZodType>(
  db: Db,
  dataDir: string,
  runId: number,
  stage: Stage,
  schema: S,
): z.output<S>[] {
  return stageSteps(db, runId, stage)
    .filter((s) => s.status === 'done' && s.outputPath)
    .reverse()
    .flatMap((s) => {
      const parsed = schema.safeParse(readDataJson(dataDir, s.outputPath!));
      return parsed.success ? [parsed.data] : [];
    });
}

/** The advisory codes the beat sheet and scenes gates show (variety, topic history). */
function gateWarningCodes(db: Db, dataDir: string, runId: number): string[] {
  return (['beat_sheet', 'scenes'] as const).flatMap((gate) => {
    try {
      return readGate(db, dataDir, runId, gate).warnings.map((w) => w.code);
    } catch {
      return [];
    }
  });
}

function waitingGate(db: Db, dataDir: string, run: RunSummary): RunFacts['waiting'] {
  if (run.status !== 'awaiting_review') return null;
  const gate = GATE_IDS.find((g) => run.pipelineStep === `gate_${g}`);
  if (!gate) return null;
  return { gate, blocking: readGate(db, dataDir, run.id, gate).blocking };
}

function latestSpec(
  db: Db,
  dataDir: string,
  runId: number,
): { spec: RenderableVideoSpec; version: number } | undefined {
  const row = getLatestSpecVersion(db, runId);
  if (!row) return undefined;
  const result = validateVideoSpec(readDataJson(dataDir, row.jsonPath));
  return result.spec
    ? { spec: result.spec as RenderableVideoSpec, version: row.version }
    : undefined;
}

function beatSpans(spec: RenderableVideoSpec): RunFacts['beats'] {
  const timing = spec.timing;
  return spec.story.beats.map((beat) => {
    const i = timing?.beats.findIndex((b) => b.beatId === beat.id) ?? -1;
    const start = timing?.beats[i]?.startSec;
    const end = timing?.beats[i + 1]?.startSec ?? timing?.endSec;
    return {
      beatId: beat.id,
      targetSec: beat.targetSec,
      spanSec: start !== undefined && end !== undefined ? end - start : null,
    };
  });
}

/** The U8 measures on the spec's boards; none before the Generator has drawn them. */
function probes(
  spec: RenderableVideoSpec,
  version: number,
  registries: Registries,
): ProbeFacts | null {
  if (spec.scenes.length === 0 || !spec.timing) return null;
  const theme = getTheme();
  try {
    return {
      specVersion: version,
      fill: boardFill(spec, theme, registries),
      overlaps: labelOverlaps(spec, theme, registries),
      texts: boardTexts(spec, registries),
      thin: thinContinuingBeats(spec, registries),
    };
  } catch {
    // A spec the layout cannot place (a board that never passed validation): nothing to measure.
    return null;
  }
}

function runlessCalls(db: Db, fromMs: number, toMs: number): CallFact[] {
  return db
    .select()
    .from(llmCalls)
    .where(
      and(
        isNull(llmCalls.runId),
        gte(llmCalls.createdAt, new Date(fromMs)),
        lt(llmCalls.createdAt, new Date(toMs)),
      ),
    )
    .orderBy(asc(llmCalls.id))
    .all()
    .map((c) => ({ role: c.role, attempt: c.attempt, error: c.error, costUsd: c.costUsd }));
}
