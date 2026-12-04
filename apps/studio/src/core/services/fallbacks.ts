import { existsSync } from 'node:fs';
import { STAGES, StepFallbacksFileSchema, type StepFallback } from '@explainer-studio/shared';
import { readDataJson, resolveDataPath, stageFallbacksPath, writeDataJson } from '../data-files.ts';
import type { Executor } from '../db/client.ts';
import { stageSteps, type RunStep } from '../db/repositories/run-steps.ts';

/**
 * Fallbacks (shared `domain/fallbacks.ts`) are saved beside their step's output, one file per
 * step that took any: the gate that reviews the step shows them, the eval report counts them.
 */

type StepRef = Pick<RunStep, 'id' | 'runId' | 'stage'>;

/** Saves a step's fallbacks; writes nothing when there are none. */
export function writeStepFallbacks(
  dataDir: string,
  step: StepRef,
  fallbacks: readonly StepFallback[],
): void {
  if (fallbacks.length === 0) return;
  const path = stageFallbacksPath(step.runId, step.stage, step.id);
  writeDataJson(dataDir, path, StepFallbacksFileSchema.parse(fallbacks));
}

/** A step's fallbacks; none when it saved no file. */
export function readStepFallbacks(dataDir: string, step: StepRef): StepFallback[] {
  const path = stageFallbacksPath(step.runId, step.stage, step.id);
  if (!existsSync(resolveDataPath(dataDir, path))) return [];
  return StepFallbacksFileSchema.parse(readDataJson(dataDir, path));
}

/** Every finished step's fallbacks in a run, by stage in pipeline order, oldest step first. */
export function runFallbacks(
  db: Executor,
  dataDir: string,
  runId: number,
): { stage: string; stepId: number; fallback: StepFallback }[] {
  return STAGES.flatMap((stage) =>
    stageSteps(db, runId, stage)
      .filter((s) => s.status === 'done')
      .reverse()
      .flatMap((step) =>
        readStepFallbacks(dataDir, step).map((fallback) => ({ stage, stepId: step.id, fallback })),
      ),
  );
}
