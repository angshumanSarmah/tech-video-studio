import {
  exportMetadataProblems,
  ExportMetadataOutputSchema,
  type LogLevel,
} from '@explainer-studio/shared';
import type { Db } from '#core/db/client.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { NotFoundError, RunBudgetReachedError } from '#core/errors.ts';
import {
  markMetadataGenerating,
  markMetadataMissing,
  refreshExportCost,
  saveGeneratedMetadata,
} from '#core/services/export-metadata.ts';
import { LlmOutputInvalidError, type LlmClient } from '#worker/llm/client.ts';
import { buildPrompt } from '#core/agents/prompt-builder.ts';
import type { PromptTemplates } from '#core/agents/prompts/templates.ts';
import { metadataInput } from './context.ts';
import { metadataUserMessage } from './input.ts';

/** One repair turn, then the metadata is `missing` (design doc, after prompt metadata.v1). */
export const METADATA_REPAIRS = 1;

export interface MetadataDeps {
  readonly db: Db;
  readonly dataDir: string;
  readonly llm: LlmClient;
  readonly prompts: PromptTemplates;
}

export interface MetadataRequest {
  readonly exportId: number;
  readonly runId: number;
  readonly specVersionId: number;
  readonly lengthSec: number;
  readonly signal?: AbortSignal;
  readonly log: (level: LogLevel, message: string) => void;
}

export type MetadataOutcome = 'ready' | 'missing';

/**
 * Writes one export's metadata (P1D.9): one call on the Scriptwriter's model, recorded as the
 * `metadata` role on the run (its cost counts toward the video's), checked in code, one repair.
 * Never throws: whatever goes wrong (the checks, the provider, the cost cap, an abort) leaves the
 * metadata `missing` with the reason, and the export as it is. The export's cost is refreshed
 * with the call's.
 */
export async function writeExportMetadata(
  deps: MetadataDeps,
  req: MetadataRequest,
): Promise<MetadataOutcome> {
  const { db, dataDir } = deps;
  markMetadataGenerating(db, req.exportId, req.specVersionId);
  try {
    const input = metadataInput(db, dataDir, req);
    const run = getRun(db, req.runId);
    if (!run) throw new NotFoundError('run', req.runId);
    const ctx = { narration: input.beats.map((b) => b.narration), sources: input.sources };
    const result = await deps.llm.callJson({
      role: 'metadata',
      prompt: buildPrompt(deps.prompts, {
        role: 'metadata',
        variables: run.resolvedSettings.video,
        input: metadataUserMessage(input),
      }),
      schema: ExportMetadataOutputSchema,
      check: (value) => exportMetadataProblems(value, ctx),
      maxRepairs: METADATA_REPAIRS,
      runId: req.runId,
      ...(req.signal ? { signal: req.signal } : {}),
      log: req.log,
    });
    saveGeneratedMetadata(db, req.exportId, req.specVersionId, result.value);
    req.log(
      'info',
      `Metadata written: ${result.value.titles.length} titles, ${result.value.hashtags.length} hashtags.`,
    );
    return 'ready';
  } catch (error) {
    const reason = req.signal?.aborted ? STOPPED : missingReason(error);
    markMetadataMissing(db, req.exportId, req.specVersionId, reason);
    req.log('warn', `Metadata missing (the export is kept): ${reason}`);
    return 'missing';
  } finally {
    refreshExportCost(db, req.exportId);
  }
}

const STOPPED = 'Stopped before it finished; Regenerate to write it.';

/** Why the metadata is missing, in words the Exports page shows beside Regenerate. */
export function missingReason(error: unknown): string {
  if (error instanceof LlmOutputInvalidError) {
    const codes = [...new Set(error.issues.map((i) => i.code ?? 'invalid'))].join(', ');
    return `The answer still failed its checks after ${METADATA_REPAIRS} repair (${codes}).`;
  }
  if (error instanceof RunBudgetReachedError) {
    return `The video's cost cap is reached; raise it on the run, then Regenerate.`;
  }
  return error instanceof Error ? error.message : String(error);
}
