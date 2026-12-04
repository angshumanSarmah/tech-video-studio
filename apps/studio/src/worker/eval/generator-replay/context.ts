import {
  BeatSceneSchema,
  GeneratorOutputSchema,
  validateVideoSpec,
  type BeatScene,
  type GeneratorOutput,
  type ResearchNotes,
  type VideoSpec,
} from '@explainer-studio/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { normalizeJsonText } from '#core/agents/normalize.ts';
import { readDataJson } from '#core/data-files.ts';
import type { Db } from '#core/db/client.ts';
import { listRunLlmCalls, type LlmCallRow } from '#core/db/repositories/llm-calls.ts';
import type { RunStep } from '#core/db/repositories/run-steps.ts';
import { getSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { runSteps } from '#core/db/schema.ts';
import { researchOfStep } from '#core/services/research-notes.ts';

/**
 * What `eval replay-generator` reads from a run to check one saved Generator answer again as its
 * beat step did: the job step it ran in (a `generate` job, or a `repair` that redrew it), that
 * job's pinned spec, the plan's research notes and the boards drawn before it in the same job.
 * Read only. A repair's context is approximate (`approx`): its boards sat on an interim spec.
 */
export interface AnswerContext {
  readonly job: RunStep;
  readonly spec: VideoSpec;
  readonly notes: ResearchNotes | undefined;
  /** Boards drawn so far in the job, by story beat index. */
  readonly scenes: (BeatScene | undefined)[];
  readonly approx: boolean;
}

/** A run's steps the replay reads: generate and repair, whole-stage and per beat, by id. */
export function replaySteps(db: Db, runId: number): RunStep[] {
  return db
    .select()
    .from(runSteps)
    .where(and(eq(runSteps.runId, runId), inArray(runSteps.stage, ['generate', 'repair'])))
    .orderBy(asc(runSteps.id))
    .all();
}

/** The run's Generator calls made for a beat step, in call order. */
export function generatorCalls(db: Db, runId: number): LlmCallRow[] {
  return listRunLlmCalls(db, runId).filter((c) => c.role === 'generator' && c.stepId !== null);
}

const JobInputSchema = z.looseObject({
  specVersionId: z.number().int().positive(),
  researchStepId: z.number().int().positive().optional(),
});

const BeatStepOutputSchema = z.looseObject({ scene: BeatSceneSchema });

/** Reads contexts for one run, caching specs and notes across its answers. */
export class RunContextReader {
  private readonly specs = new Map<number, VideoSpec>();
  private readonly notes = new Map<number, ResearchNotes | undefined>();

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly steps: readonly RunStep[],
  ) {}

  /** The context of the answer made for `beatStep`; undefined when its job step is gone. */
  contextFor(beatStep: RunStep): AnswerContext | undefined {
    const job = this.jobStepFor(beatStep);
    if (!job?.inputPath) return undefined;
    const input = JobInputSchema.parse(readDataJson(this.dataDir, job.inputPath));
    const spec = this.specOf(input.specVersionId);
    const researchStepId = input.researchStepId ?? this.firstResearchStepId();
    const notes = researchStepId === undefined ? undefined : this.notesOf(researchStepId);
    return {
      job,
      spec,
      notes,
      scenes: this.drawnBefore(job, beatStep, spec),
      approx: job.stage === 'repair',
    };
  }

  /** The newest whole-stage generate or repair step before the beat step. */
  private jobStepFor(beatStep: RunStep): RunStep | undefined {
    return this.steps.filter((s) => s.beatId === null && s.id < beatStep.id).at(-1);
  }

  /** A repair's input names no research step: the run's first generate job's does. */
  private firstResearchStepId(): number | undefined {
    const first = this.steps.find((s) => s.stage === 'generate' && s.beatId === null);
    if (!first?.inputPath) return undefined;
    return JobInputSchema.parse(readDataJson(this.dataDir, first.inputPath)).researchStepId;
  }

  private specOf(versionId: number): VideoSpec {
    const cached = this.specs.get(versionId);
    if (cached) return cached;
    const row = getSpecVersion(this.db, versionId);
    if (!row) throw new Error(`Spec version ${versionId} not found.`);
    const result = validateVideoSpec(readDataJson(this.dataDir, row.jsonPath));
    if (!result.ok) throw new Error(`Spec version ${versionId} does not validate.`);
    this.specs.set(versionId, result.spec);
    return result.spec;
  }

  private notesOf(researchStepId: number): ResearchNotes | undefined {
    if (!this.notes.has(researchStepId)) {
      this.notes.set(researchStepId, researchOfStep(this.db, this.dataDir, researchStepId)?.notes);
    }
    return this.notes.get(researchStepId);
  }

  /**
   * Boards in place when the beat step ran: a repair starts from its pinned spec's boards; then
   * every generate beat step that finished in the same job before it.
   */
  private drawnBefore(job: RunStep, beatStep: RunStep, spec: VideoSpec): (BeatScene | undefined)[] {
    const indexOf = (beatId: string) => spec.story.beats.findIndex((b) => b.id === beatId);
    const scenes: (BeatScene | undefined)[] = spec.story.beats.map(() => undefined);
    if (job.stage === 'repair') {
      for (const scene of spec.scenes ?? []) scenes[indexOf(scene.beatId)] = scene;
    }
    for (const s of this.steps) {
      if (!s.beatId || s.stage !== 'generate' || s.status !== 'done' || !s.outputPath) continue;
      if (s.id <= job.id || s.id >= beatStep.id) continue;
      const k = indexOf(s.beatId);
      if (k < 0) continue;
      scenes[k] = BeatStepOutputSchema.parse(readDataJson(this.dataDir, s.outputPath)).scene;
    }
    return scenes;
  }
}

/** The saved answer as the client read it (normalized, schema-checked); undefined if unreadable. */
export function savedAnswer(
  dataDir: string,
  responsePath: string | null,
): GeneratorOutput | undefined {
  if (!responsePath) return undefined;
  const content = z
    .looseObject({ content: z.string() })
    .safeParse(readDataJson(dataDir, responsePath));
  if (!content.success) return undefined;
  const normalized = normalizeJsonText(content.data.content, { schema: GeneratorOutputSchema });
  if (!normalized.ok) return undefined;
  const parsed = GeneratorOutputSchema.safeParse(normalized.value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The codes the call recorded as failing (`llm_calls.error`: `invalidOutputError` lists them in
 * brackets; soft ones are marked `~` and left out), sorted.
 */
export function recordedCodes(error: string | null): string[] {
  const listed = error?.match(/\[(.*)\]/)?.[1] ?? '';
  return listed
    .split(', ')
    .filter((c) => c.length > 0 && !c.startsWith('~'))
    .sort();
}
