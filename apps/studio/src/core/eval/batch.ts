import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeriesTagSchema } from '@explainer-studio/shared';
import { z } from 'zod';
import { readDataJson, writeDataJson } from '#core/data-files.ts';

/**
 * A reliability eval batch: topics run one after another, unattended, with every gate on
 * auto, to measure how often the pipeline finishes a correct video alone and which defects recur
 * (`studio eval`). The batch file is committed (`apps/studio/eval/<id>.json`); the manifest of
 * a batch run lives in the eval data dir (`eval/<id>/manifest.json`), so the report and a resume
 * read it there.
 */

export const EvalTopicSchema = z.strictObject({
  title: z.string().trim().min(1),
  angle: z.string().trim().min(1),
  /** A series tag; the preflight checks the data dir has it (`studio series add` creates one). */
  series: SeriesTagSchema,
  /** Public pages, fetched by the run's ingest like any `--source`. */
  sources: z
    .array(z.url({ protocol: /^https?$/ }))
    .min(1)
    .max(5),
});
export type EvalTopic = z.infer<typeof EvalTopicSchema>;

export const EvalBatchSchema = z.strictObject({
  /** A slug: names the manifest folder and the report. */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  description: z.string(),
  /** The batch stops before a run that could take its total LLM spend past this. */
  costLimitUsd: z.number().positive(),
  topics: z.array(EvalTopicSchema).min(1),
});
export type EvalBatch = z.infer<typeof EvalBatchSchema>;

/** How a run stopped, as the batch runner saw it. */
export const ENTRY_ENDS = [
  'done',
  'waiting',
  'paused',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type EntryEnd = (typeof ENTRY_ENDS)[number];

export const EvalEntrySchema = z.strictObject({
  /** 1-based place in the batch. */
  index: z.number().int().positive(),
  title: z.string(),
  runId: z.number().int().positive(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  end: z.enum(ENTRY_ENDS).nullable(),
});
export type EvalEntry = z.infer<typeof EvalEntrySchema>;

export const EvalManifestSchema = z.strictObject({
  batchId: z.string(),
  /** sha256 of the batch file: a resume refuses a batch file that changed. */
  batchHash: z.string(),
  dataDir: z.string(),
  gitHead: z.string(),
  promptVersions: z.record(z.string(), z.number()),
  costLimitUsd: z.number().positive(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** Why the batch stopped before its last topic (cost limit, an outage), else null. */
  stoppedEarly: z.string().nullable(),
  entries: z.array(EvalEntrySchema),
});
export type EvalManifest = z.infer<typeof EvalManifestSchema>;

export class EvalBatchError extends Error {
  override readonly name = 'EvalBatchError';
}

export function readBatchFile(path: string): { batch: EvalBatch; hash: string } {
  if (!existsSync(path)) throw new EvalBatchError(`No batch file at ${path}.`);
  const text = readFileSync(path, 'utf8');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new EvalBatchError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  const parsed = EvalBatchSchema.safeParse(json);
  if (!parsed.success) {
    throw new EvalBatchError(`${path} is not a batch file:\n${z.prettifyError(parsed.error)}`);
  }
  return { batch: parsed.data, hash: createHash('sha256').update(text).digest('hex') };
}

export function manifestPath(batchId: string): string {
  return join('eval', batchId, 'manifest.json');
}

export function readManifest(dataDir: string, batchId: string): EvalManifest | undefined {
  const rel = manifestPath(batchId);
  if (!existsSync(join(dataDir, rel))) return undefined;
  return EvalManifestSchema.parse(readDataJson(dataDir, rel));
}

export function writeManifest(dataDir: string, manifest: EvalManifest): void {
  writeDataJson(dataDir, manifestPath(manifest.batchId), manifest);
}

/** A run's own log file in the batch folder (data-dir relative). */
export function entryLogPath(batchId: string, index: number): string {
  return join('eval', batchId, `run-${String(index).padStart(2, '0')}.log`);
}

/** Pure: the entry with its end, replacing the one with the same index. */
export function withEntry(manifest: EvalManifest, entry: EvalEntry): EvalManifest {
  const entries = [...manifest.entries.filter((e) => e.index !== entry.index), entry];
  return { ...manifest, entries: entries.sort((a, b) => a.index - b.index) };
}

/**
 * Pure: whether the next run may start. A run can spend up to its cap, so it starts only when
 * the batch's spend plus that cap stays within the limit: the batch never passes it (calls in
 * flight at the cap aside).
 */
export function spendAllows(spentUsd: number, capUsd: number, limitUsd: number): boolean {
  return spentUsd + capUsd <= limitUsd + 1e-9;
}

/** Errors that mean the model provider (or the network) failed, not the pipeline. */
const TRANSPORT_ERROR =
  /\b(HTTP (429|5\d\d)|fetch failed|ECONN\w*|ENOTFOUND|ETIMEDOUT|timed out|socket hang up|cut off mid-stream)\b/i;

export function isTransportError(error: string | null | undefined): boolean {
  return error != null && TRANSPORT_ERROR.test(error);
}

/** Pure: two runs in a row that failed on the provider: the batch stops (an outage). */
export const OUTAGE_FAILURES = 2;

export function outageStreak(errors: readonly (string | null)[]): boolean {
  const tail = errors.slice(-OUTAGE_FAILURES);
  return tail.length === OUTAGE_FAILURES && tail.every(isTransportError);
}

/**
 * Pure: how a video stopped, from its runs' statuses (the root, then its parts). A part waiting
 * at a gate, paused or failed stops the video even while its parent is still `running`.
 */
export function entryEnd(statuses: readonly string[], interrupted: boolean): EntryEnd {
  if (interrupted) return 'interrupted';
  for (const [status, end] of [
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
    ['paused', 'paused'],
    ['awaiting_review', 'waiting'],
    ['awaiting_input', 'waiting'],
  ] as const) {
    if (statuses.includes(status)) return end;
  }
  return statuses[0] === 'done' ? 'done' : 'interrupted';
}
