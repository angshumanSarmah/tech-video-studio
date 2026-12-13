import {
  CuratorReportSchema,
  GATE_IDS,
  GenerateOutputSchema,
  RepairOutputSchema,
  validateVideoSpec,
  type RenderableVideoSpec,
  type ExplanationLevel,
  type Stage,
  type VideoSpec,
} from '@explainer-studio/shared';
import {
  boardFill,
  boardTexts,
  exampleLiterals,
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
import { runFallbacks } from '#core/services/fallbacks.ts';
import { readGate } from '#core/services/gates.ts';
import { latestResearch } from '#core/services/research-notes.ts';
import { beginnerClarity } from './clarity.ts';
import type {
  CallFact,
  ClarityFacts,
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
  // A part has no research step of its own: the glossary is the video's, read from its root run.
  const glossary = researchGlossary(db, dataDir, rootRunId);
  const runs = [root, ...listPartSummaries(db, rootRunId)].map((run) =>
    runFacts(db, dataDir, run, registries, glossary),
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

function runFacts(
  db: Db,
  dataDir: string,
  run: RunSummary,
  registries: Registries,
  glossary: Glossary | undefined,
): RunFacts {
  const events = listRunEventsOfTypes(db, run.id, ['run_status', 'gate', 'job_status', 'log']);
  const spec = latestSpec(db, dataDir, run.id);
  const measured = specProbes(spec, registries);
  const clear = clarityOf(spec, measured.probes, {
    glossary,
    topicTitle: run.topicTitle,
    level: run.resolvedSettings.video.explanationLevel,
  });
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
    fallbacks: fallbacksOf(db, dataDir, run.id),
    gateWarningCodes: gateWarningCodes(db, dataDir, run.id),
    waiting: waitingGate(db, dataDir, run),
    targetSec: spec?.kind === 'spec' ? (spec.spec.meta.targetLengthSec ?? null) : null,
    rangeSec: {
      min: run.resolvedSettings.video.lengthMinSec,
      max: run.resolvedSettings.video.lengthMaxSec,
    },
    exportSec: exportRow ? exportRow.durationMs / 1000 : null,
    beats: spec?.kind === 'spec' ? beatSpans(spec.spec) : [],
    probes: measured.probes,
    probeGap: measured.gap,
    clarity: clear.clarity,
    clarityGap: clear.gap,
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

/** Finished whole-stage steps' outputs, oldest first; one that is gone or no longer parses is skipped. */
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
      const parsed = schema.safeParse(readJsonOrUndefined(dataDir, s.outputPath!));
      return parsed.success ? [parsed.data] : [];
    });
}

/** The run's fallbacks by stage; none when a file cannot be read (the report never stops). */
function fallbacksOf(db: Db, dataDir: string, runId: number): RunFacts['fallbacks'] {
  try {
    return runFallbacks(db, dataDir, runId).map((f) => ({ stage: f.stage, code: f.fallback.code }));
  } catch {
    return [];
  }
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
  try {
    return { gate, blocking: readGate(db, dataDir, run.id, gate).blocking };
  } catch (error) {
    // The report is read only: a gate it cannot read is a fact to show, not a reason to stop.
    return { gate, blocking: [`gate could not be read: ${(error as Error).message}`] };
  }
}

/**
 * The run's latest spec version, at whatever stage it was saved (before the Generator it has no
 * `scenes`; before TTS no `timing`), or why there is none to read.
 */
export type LatestSpec =
  | { readonly kind: 'spec'; readonly spec: VideoSpec; readonly version: number }
  | { readonly kind: 'unreadable'; readonly version: number; readonly reason: string };

function latestSpec(db: Db, dataDir: string, runId: number): LatestSpec | undefined {
  const row = getLatestSpecVersion(db, runId);
  if (!row) return undefined;
  const json = readJsonOrUndefined(dataDir, row.jsonPath);
  if (json === undefined) {
    return {
      kind: 'unreadable',
      version: row.version,
      reason: `spec v${row.version} file missing`,
    };
  }
  const result = validateVideoSpec(json);
  return result.spec
    ? { kind: 'spec', spec: result.spec, version: row.version }
    : {
        kind: 'unreadable',
        version: row.version,
        reason: `spec v${row.version} does not validate`,
      };
}

function readJsonOrUndefined(dataDir: string, path: string): unknown {
  try {
    return readDataJson(dataDir, path);
  } catch {
    return undefined;
  }
}

function beatSpans(spec: VideoSpec): RunFacts['beats'] {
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

/** A spec the U8 probes can measure: script, boards and timing all present. */
type DrawnSpec = RenderableVideoSpec & { readonly timing: NonNullable<VideoSpec['timing']> };

function drawnSpec(spec: VideoSpec): DrawnSpec | string {
  if (!spec.script) return 'no script yet';
  if (!spec.scenes || spec.scenes.length === 0) return 'no boards yet';
  if (!spec.timing) return 'no timing yet';
  return spec as DrawnSpec;
}

/**
 * The U8 measures on the latest spec's boards, or why there are none (`gap`): no spec, a spec
 * from before the Generator or TTS, one that does not validate, or boards the layout cannot place.
 */
export function specProbes(
  latest: LatestSpec | undefined,
  registries: Registries,
): { readonly probes: ProbeFacts | null; readonly gap: string | null } {
  if (!latest) return { probes: null, gap: 'no spec yet' };
  if (latest.kind === 'unreadable') return { probes: null, gap: latest.reason };
  const spec = drawnSpec(latest.spec);
  if (typeof spec === 'string') return { probes: null, gap: `spec v${latest.version}: ${spec}` };
  const theme = getTheme();
  try {
    return {
      probes: {
        specVersion: latest.version,
        fill: boardFill(spec, theme, registries),
        overlaps: labelOverlaps(spec, theme, registries),
        texts: boardTexts(spec, registries),
        thin: thinContinuingBeats(spec, registries),
      },
      gap: null,
    };
  } catch (error) {
    return {
      probes: null,
      gap: `spec v${latest.version}: layout failed (${(error as Error).message})`,
    };
  }
}

type Glossary = readonly { readonly term: string; readonly plainMeaning: string }[];

/** The video's research glossary, from its newest finished research step; none before it. */
function researchGlossary(db: Db, dataDir: string, runId: number): Glossary | undefined {
  try {
    return latestResearch(db, dataDir, runId)?.notes.glossary;
  } catch {
    return undefined;
  }
}

/** What `beginnerClarity` needs from the run, apart from the spec and the boards. */
interface ClarityRun {
  readonly glossary: Glossary | undefined;
  readonly topicTitle: string;
  readonly level: ExplanationLevel;
}

/**
 * The beginner-clarity measures on the run's latest spec, or why there are none (`gap`): no spec,
 * one from before the Scriptwriter, one that does not validate, or no research glossary to judge
 * its terms against. The boards come from the U8 probes, so a spec with none is still measured
 * (its terms and tags), with no board counted.
 */
export function clarityOf(
  latest: LatestSpec | undefined,
  probes: ProbeFacts | null,
  run: ClarityRun,
): { readonly clarity: ClarityFacts | null; readonly gap: string | null } {
  if (!latest) return { clarity: null, gap: 'no spec yet' };
  if (latest.kind === 'unreadable') return { clarity: null, gap: latest.reason };
  if (!latest.spec.script) {
    return { clarity: null, gap: `spec v${latest.version}: no script yet` };
  }
  if (!run.glossary) return { clarity: null, gap: 'no research glossary' };
  return {
    clarity: beginnerClarity(latest.spec, {
      glossary: run.glossary,
      topicTitle: run.topicTitle,
      level: run.level,
      boards: probes?.texts ?? [],
      exampleLiterals: exampleLiterals(latest.spec as Parameters<typeof exampleLiterals>[0]),
    }),
    gap: null,
  };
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
