import { cardBoardOverflow, CARD_MAX_BOARD_UNITS } from '@explainer-studio/renderer/catalog';
import {
  assembleScriptedSpec,
  partPlan,
  validateRenderableVideoSpec,
  validateVideoSpec,
  type DeclareTermsContext,
  type PipelineStepId,
  type StepRequests,
  type VideoSpec,
} from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import { directPlanPath, readDataJson, writeDataJson } from '../data-files.ts';
import { assets } from '../db/schema.ts';
import type { Executor } from '../db/client.ts';
import { appendEvent } from '../db/repositories/events.ts';
import { specAssetRequests } from '../assets/run-asset-requests.ts';
import { recordAssetRequests } from '../db/repositories/asset-requests.ts';
import { recordMissingPrimitives } from '../db/repositories/backlog.ts';
import {
  finishRunStep,
  setRunStepInput,
  startRunStep,
  type RunStep,
} from '../db/repositories/run-steps.ts';
import { createRun, setStepRequests, type Run } from '../db/repositories/runs.ts';
import { getSeries } from '../db/repositories/series.ts';
import { getLatestSpecVersion } from '../db/repositories/spec-versions.ts';
import { queueRequestedDrafts } from '../services/asset-drafts.ts';
import { latestDirection, type RunDirection } from '../services/direction.ts';
import { partRefOf } from '../services/parts.ts';
import { researchOfStep } from '../services/research-notes.ts';
import { latestScript, type RunScript } from '../services/script.ts';
import { saveSpecVersionIn } from '../services/spec-versions.ts';
import { OrchestratorStateError } from './snapshot.ts';

/**
 * The transitions the orchestrator makes between steps (P1C.9), in the transaction that advances
 * the run. Each returns the step the run goes to. Idempotent: a rerun saves nothing new.
 */

export interface EffectContext {
  readonly tx: Executor;
  readonly dataDir: string;
  readonly run: Run;
  /** Runs a part's orchestrator once it exists (it starts at `script`). */
  readonly advancePart: (runId: number) => void;
}

export type Effect = (ctx: EffectContext, then: PipelineStepId) => PipelineStepId;

export const EFFECTS: Partial<Record<PipelineStepId, Effect>> = {
  split,
  spec,
  board_backlog: boardBacklog,
};

function requireDirection(ctx: EffectContext): RunDirection {
  const direction = latestDirection(ctx.tx, ctx.dataDir, ctx.run.id);
  if (!direction) throw new OrchestratorStateError(`Run ${ctx.run.id} has no finished plan.`);
  return direction;
}

/**
 * After the beat-sheet gate: the plan's missing-primitive requests go to the backlog; a plan with
 * parts becomes one child run per part (the parent waits at `children`), otherwise the run goes
 * on to its script.
 */
function split(ctx: EffectContext, then: PipelineStepId): PipelineStepId {
  const direction = requireDirection(ctx);
  const { plan } = direction;
  recordMissingPrimitives(ctx.tx, ctx.run.id, plan.story.missingPrimitiveRequests ?? []);
  if (!plan.parts) return then;
  const scriptRequest = takeScriptRequest(ctx);
  for (const part of plan.parts) {
    const child = createPart(ctx, direction, part.part, plan.parts.length);
    if (scriptRequest) setStepRequests(ctx.tx, child.id, { script: scriptRequest });
    ctx.advancePart(child.id);
  }
  return 'children';
}

/**
 * The parent's request for its script step (an approval's "next stage externally", P1C.14),
 * taken off the parent: the parts write the scripts, so each part's script step gets it.
 */
function takeScriptRequest(ctx: EffectContext): StepRequests['script'] {
  const { script, ...rest } = ctx.run.stepRequests;
  if (script) setStepRequests(ctx.tx, ctx.run.id, rest);
  return script;
}

/**
 * A part as its own run: the parent's settings and snapshot, and a finished `direct` step whose
 * plan is the part's (`partPlan`) and whose input is the parent's, so the part reads the same
 * research step. It starts at `script`.
 */
function createPart(ctx: EffectContext, direction: RunDirection, part: number, count: number) {
  const { tx, dataDir, run } = ctx;
  const child = createRun(tx, {
    topicId: run.topicId,
    seriesId: run.seriesId,
    settings: run.settings,
    app: run.resolvedSettings,
    snapshot: run.resolvedSettings,
    part: { parentRunId: run.id, index: part, count },
    pipelineStep: 'script',
  });
  const step = startRunStep(tx, { runId: child.id, stage: 'direct' });
  setRunStepInput(tx, step.id, direction.step.inputPath!);
  const plan = partPlan(direction.plan, part);
  finishRunStep(tx, step.id, writeDataJson(dataDir, directPlanPath(child.id, step.id), plan));
  appendEvent(tx, {
    runId: child.id,
    type: 'run_status',
    payload: { status: child.status, step: 'script' },
  });
  return child;
}

/** After the script: the plan and script assembled into the run's next spec version. */
function spec(ctx: EffectContext, then: PipelineStepId): PipelineStepId {
  const { tx, dataDir, run } = ctx;
  const direction = requireDirection(ctx);
  const script = latestScript(tx, dataDir, run.id);
  if (!script) throw new OrchestratorStateError(`Run ${run.id} has no finished script.`);
  const series = getSeries(tx, run.seriesId);
  if (!series) throw new OrchestratorStateError(`Run ${run.id} has no series.`);
  const assembled = validateVideoSpec(
    assembleScriptedSpec(
      direction.plan,
      script.output.script,
      {
        id: `run-${run.id}`,
        series: series.tag,
        seriesNumber: seriesNumber(direction, run),
        ...(run.settings.format ? { formatOverride: run.settings.format } : {}),
        ...partField(run),
      },
      termContext(ctx, direction, script),
    ),
  );
  if (!assembled.ok) {
    const issues = assembled.errors.map((e) => `${e.path}: ${e.message}`).join('; ');
    throw new OrchestratorStateError(`The plan and script do not make a valid spec: ${issues}`);
  }
  saveSpecVersionIn(tx, dataDir, {
    runId: run.id,
    spec: assembled.spec,
    ...specAuthorOf(script.step),
  });
  return then;
}

/**
 * What the script's term fallbacks read (the simpler-beginner plan, step a): the glossary of the
 * research step the Scriptwriter read, the topic's title and the run's level, so a glossary term
 * its narration names that no beat introduces is declared on that beat while the term budget has
 * room (`assembleScriptedSpec`). Its own `settle` recorded the fallbacks from the same values.
 * Without those notes (its research step gone or unfinished) the plan's terms are left as they are.
 */
function termContext(
  { tx, dataDir, run }: EffectContext,
  direction: RunDirection,
  script: RunScript,
): DeclareTermsContext | undefined {
  const research = researchOfStep(tx, dataDir, script.input.researchStepId);
  if (!research) return undefined;
  return {
    glossary: research.notes.glossary,
    topicTitle: direction.input.topic.title,
    level: run.resolvedSettings.video.explanationLevel,
  };
}

/**
 * Who wrote the spec version the script makes (P1C.14): an external chat model, with its label,
 * when the script step was answered externally, else the agent.
 */
function specAuthorOf(
  step: RunStep,
): { createdBy: 'agent' } | { createdBy: 'external'; sourceLabel: string } {
  if (step.createdBy !== 'external') return { createdBy: 'agent' };
  return { createdBy: 'external', sourceLabel: step.sourceLabel ?? 'external' };
}

/** A part run's spec carries its part (`meta.part`: PART n/N, the part-aware checks). */
function partField(run: Run) {
  const part = partRefOf(run);
  return part ? { part } : {};
}

/** The series number the Director was given, plus the part's offset. */
function seriesNumber(direction: RunDirection, run: Run): number {
  return direction.input.series.nextNumber + (run.partIndex ?? 1) - 1;
}

/**
 * After the boards: the Generator's missing-primitive requests go to the backlog, and its asset
 * requests (P1C.12) to `asset_requests` (ids its boards still use and the library lacks); a new
 * id gets a draft and a `draft_asset` job when the run's `assets.autoDraft` is on (at most
 * `MAX_AUTO_DRAFTS_PER_VIDEO` a video). The draft is never approved here, or by any auto gate.
 * Then a card format no one will review is demoted when the boards are too full for the window
 * (`demoteCardFormat`).
 */
function boardBacklog(ctx: EffectContext, then: PipelineStepId): PipelineStepId {
  const latest = getLatestSpecVersion(ctx.tx, ctx.run.id);
  if (latest) {
    const spec = readDataJson(ctx.dataDir, latest.jsonPath) as VideoSpec;
    recordMissingPrimitives(ctx.tx, ctx.run.id, spec.story.missingPrimitiveRequests ?? []);
    const approved = approvedAssetIds(ctx.tx);
    const requests = specAssetRequests(spec, (id) => approved.has(id));
    recordAssetRequests(ctx.tx, ctx.run.id, requests);
    for (const job of queueRequestedDrafts(ctx.tx, ctx.run, requests)) {
      const { assetId } = job.payload as { assetId: string };
      const message = `Asset ${assetId} requested: the Asset drafter draws it (job ${job.id}); nothing is approved without you.`;
      appendEvent(ctx.tx, { runId: ctx.run.id, type: 'log', payload: { level: 'info', message } });
    }
    demoteCardFormat(ctx, spec);
  }
  return then;
}

/**
 * The card format only reads well with a nearly empty board, and in an `--auto` run nobody sees
 * the boards before they are rendered: with the scenes gate on auto, a card format the Director
 * recommended is demoted to `full` once the boards exist and any of them holds more than
 * `CARD_MAX_BOARD_UNITS` things at once (`cardBoardOverflow`, counted as `board_too_busy` counts
 * them). A format the run itself set is the person's choice and is never overridden, and a run
 * whose gates wait keeps the card: gate 3 shows the stills. Saved as the next version (which
 * `retime` and `curate` then read) with a `warn` log line; the full stage is larger than the
 * card window, so the boards only gain room. Idempotent: the demoted spec is not card any more.
 */
function demoteCardFormat(ctx: EffectContext, spec: VideoSpec): void {
  if (spec.meta.format !== 'card' || ctx.run.settings.format !== undefined) return;
  if (!ctx.run.settings.autoApprove.scenes) return;
  const result = validateRenderableVideoSpec(spec);
  if (!result.ok) return;
  const over = cardBoardOverflow(result.spec);
  if (over.length === 0) return;
  const beats = over.map((b) => `${b.beatId} (${b.count})`).join(', ');
  const note =
    `Card format demoted to full: ${beats} hold more than ${CARD_MAX_BOARD_UNITS} things at ` +
    'once, which the card window cannot show, and the scenes gate is on auto.';
  saveSpecVersionIn(ctx.tx, ctx.dataDir, {
    runId: ctx.run.id,
    spec: { ...spec, meta: { ...spec.meta, format: 'full' } },
    createdBy: 'agent',
    note,
  });
  appendEvent(ctx.tx, {
    runId: ctx.run.id,
    type: 'log',
    payload: { level: 'warn', message: note },
  });
}

function approvedAssetIds(tx: Executor): Set<string> {
  const rows = tx.select({ id: assets.id }).from(assets).where(eq(assets.status, 'approved')).all();
  return new Set(rows.map((r) => r.id));
}
