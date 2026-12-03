import { existsSync } from 'node:fs';
import {
  ExportListResponseSchema,
  RegenerateExportMetadataResponseSchema,
  UpdateExportMetadataResponseSchema,
  type ExportDto,
} from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveDataPath } from '#core/data-files.ts';
import { runCostUsd } from '#core/db/repositories/llm-calls.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { llmCalls } from '#core/db/schema.ts';
import { queueJob } from '#core/services/jobs.ts';
import { curateRound } from '#worker/agents/curator/testing.ts';
import type { DryRunResponse } from '#worker/llm/dry-run.ts';
import { expectError, Harness } from './harness.ts';

/**
 * Export metadata (P1D.9, prompt metadata.v1) end to end on the dry-run tokenizer: written by
 * the final after the export, on the run's cost; kept through a rerun of the same final once
 * edited; written again on request; and missing, never failing the export, when the answer
 * fails its checks.
 */

const ALL_AUTO = { research: true, beat_sheet: true, scenes: true, draft: true };

let h: Harness;
beforeEach(() => {
  h = new Harness('tokenizer');
});
afterEach(() => h.cleanup());

async function exportOf(runId: number): Promise<ExportDto> {
  const res = await h.app.request(`/api/exports?runId=${runId}`);
  expect(res.status).toBe(200);
  const items = ExportListResponseSchema.parse(await res.json()).items;
  expect(items).toHaveLength(1);
  return items[0]!;
}

function metadataCalls(runId: number) {
  return h.t.db
    .select()
    .from(llmCalls)
    .where(eq(llmCalls.runId, runId))
    .all()
    .filter((c) => c.role === 'metadata');
}

function answer(value: unknown): DryRunResponse {
  return { content: JSON.stringify(value) };
}

describe('export metadata', () => {
  it('a dry-run export gets metadata on the run, kept on a rerun once edited, then regenerated', async () => {
    const runId = h.start({ autoApprove: ALL_AUTO });
    await h.drain(curateRound('tokenizer'));
    expect(getRun(h.t.db, runId)!.status).toBe('done');

    const exported = await exportOf(runId);
    expect(exported.metadata).toMatchObject({
      status: 'ready',
      chosenTitle: 0,
      titles: [
        'How an LLM tokenizer works',
        'Why one word gets different token counts',
        "Count tokens with the model's own tokenizer",
      ],
      hashtags: ['#tokenizer', '#ai', '#llm', '#machinelearning', '#shorts'],
      error: null,
    });
    expect(exported.metadata!.description).toMatch(/\nSources: A field guide to subword merges/);
    // On the Scriptwriter's model, recorded as its own role, its cost on the run and the export.
    const [call] = metadataCalls(runId);
    expect(call).toMatchObject({ model: 'deepseek-flash', promptVersion: 'metadata@v1' });
    expect(call!.costUsd).toBeGreaterThan(0);
    expect(exported.costUsd).toBeCloseTo(runCostUsd(h.t.db, runId), 9);

    // The person's edit; its checks come back as warnings, and it is saved anyway.
    const edit = {
      titles: ['Tokens, not words', 'B', 'C'],
      chosenTitle: 0,
      description: 'What a tokenizer does, in 9 steps.',
      hashtags: ['#tokens', '#ai', '#shorts'],
    };
    const put = await h.app.request(`/api/exports/${exported.id}/metadata`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(edit),
    });
    expect(put.status).toBe(200);
    const saved = UpdateExportMetadataResponseSchema.parse(await put.json());
    expect(saved.metadata).toMatchObject({ ...edit, status: 'edited' });
    expect(saved.warnings.map((w) => w.code)).toEqual([
      'number_not_in_narration',
      'sources_line_missing',
    ]);

    // The final again on the same version: the edit is kept, nothing called.
    queueJob(h.t.db, {
      type: 'render_final',
      runId,
      payload: { specVersionId: exported.metadata!.specVersionId },
    });
    await h.drain();
    expect((await exportOf(runId)).metadata).toMatchObject({ ...edit, status: 'edited' });
    expect(metadataCalls(runId)).toHaveLength(1);
    expect(h.logs(runId)).toContain('Metadata kept: this version already has it.');

    // Regenerate: queued for the worker, `generating` until it ends, then the new answer.
    const regenerated = answer({
      titles: ['How text becomes tokens', 'Why spaces change token counts', 'Budget in tokens'],
      description:
        'How a tokenizer splits text.\nSources: A field guide to subword merges; glyphcut; Field notes: counting tokens before you pay for them',
      hashtags: ['#tokenizer', '#ai', '#shorts'],
    });
    const post = await h.app.request(`/api/exports/${exported.id}/metadata/regenerate`, {
      method: 'POST',
    });
    expect(post.status).toBe(202);
    RegenerateExportMetadataResponseSchema.parse(await post.json());
    expect((await exportOf(runId)).metadata!.status).toBe('generating');
    const again = await h.app.request(`/api/exports/${exported.id}/metadata/regenerate`, {
      method: 'POST',
    });
    await expectError(again, 409);
    await h.drain({ metadata: [regenerated] });
    expect((await exportOf(runId)).metadata).toMatchObject({
      status: 'ready',
      titles: ['How text becomes tokens', 'Why spaces change token counts', 'Budget in tokens'],
    });
    expect(getRun(h.t.db, runId)!.status).toBe('done');
  });

  it('a failing model leaves the export intact with metadata missing', async () => {
    const runId = h.start({ autoApprove: ALL_AUTO });
    const tooLong = answer({
      titles: ['x'.repeat(70), 'How an LLM tokenizer works', 'Tokens'],
      description: 'How a tokenizer splits text.',
      hashtags: ['#token izer', '#ai', '#shorts'],
    });
    h.drop('metadata');
    await h.drain({ ...curateRound('tokenizer'), metadata: [tooLong, tooLong] });

    expect(getRun(h.t.db, runId)!.status).toBe('done');
    const exported = await exportOf(runId);
    for (const path of [exported.mp4Path, exported.srtPath]) {
      expect(existsSync(resolveDataPath(h.t.dataDir, path))).toBe(true);
    }
    expect(exported.metadata).toMatchObject({ status: 'missing', titles: [], hashtags: [] });
    expect(exported.metadata!.error).toContain('title_too_long');
    expect(exported.metadata!.error).toContain('hashtag_format');
    // One repair attempt: two calls, both on the run.
    expect(metadataCalls(runId).map((c) => c.attempt)).toEqual([0, 1]);
    expect(h.logs(runId).some((l) => l.startsWith('Metadata missing (the export is kept)'))).toBe(
      true,
    );
  });
});
