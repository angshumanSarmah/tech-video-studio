import {
  citedChunkIds,
  ResearchInputSchema,
  type GateDto,
  type ResearchNotes,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDataJson, researchInputPath, writeDataJson } from '#core/data-files.ts';
import { latestDoneStep } from '#core/db/repositories/run-steps.ts';
import type { DryRunResponse } from '#worker/llm/dry-run.ts';
import { Harness } from './harness.ts';

/**
 * Gate 1's payload for its view (Phase 1D U4): the blocking reasons by path, so each links to
 * the item it names; every cited chunk with its text, for the excerpts; and per source its fetch
 * date, the chunks the token budget left out and its text, served by the file route.
 */

let h: Harness;

beforeEach(() => {
  h = new Harness('rate-limiter');
});

afterEach(() => h.cleanup());

const answer = (notes: ResearchNotes): DryRunResponse => ({
  content: JSON.stringify(notes),
  servedModel: 'recorded',
  finishReason: 'stop',
  usage: null,
});

/** The recorded notes plus a disagreement on two numbers, so gate 1 stops on it. */
function disputedNotes(): ResearchNotes {
  const notes = JSON.parse(h.recording('researcher').at(-1)!.content!) as ResearchNotes;
  notes.openQuestions.push({
    question: 'What should the store timeout be? One source says 50 ms, another 150 ms.',
    reason: 'disagreement',
    sourceChunkIds: ['source-2#chunk-2', 'source-3#chunk-2'],
    angle: 'serves',
    numberIds: ['num-13', 'num-20'],
  });
  return notes;
}

async function stoppedOnDisagreement(): Promise<{ runId: number; gate: GateDto }> {
  h.approveDisputed = false;
  h.drop('researcher');
  const runId = await h.runUntilWaiting(
    { research: true },
    { researcher: [answer(disputedNotes())] },
  );
  return { runId, gate: await h.gate(runId, 'research') };
}

describe('the research gate payload', () => {
  it('lists the blocking disagreement by path, beside its line', async () => {
    const { gate } = await stoppedOnDisagreement();
    expect(gate.waiting).toBe(true);
    expect(gate.blockingIssues).toEqual([
      expect.objectContaining({ path: '$.openQuestions[5]', code: 'sources_disagree' }),
    ]);
    const [issue] = gate.blockingIssues;
    expect(gate.blocking).toEqual([`${issue!.code} at ${issue!.path}: ${issue!.message}`]);
  });

  it('carries every cited chunk with its text, and each source’s date, budget cut and text', async () => {
    const { gate } = await stoppedOnDisagreement();
    if (gate.content?.gate !== 'research') throw new Error('expected the research gate');
    const { notes, sources, citedChunks } = gate.content;

    expect(citedChunks.map((c) => c.id)).toEqual(citedChunkIds(notes));
    const read = new Set(sources.filter((s) => s.read).map((s) => s.sourceId));
    for (const chunk of citedChunks) {
      expect(read.has(chunk.sourceId)).toBe(true);
      expect(chunk.id.startsWith(`source-${chunk.sourceId}#`)).toBe(true);
      expect(chunk.text.length).toBeGreaterThan(0);
    }

    for (const source of sources) {
      expect(Date.parse(source.extractedAt!)).not.toBeNaN();
      expect(source.read!.omittedChunks).toEqual([]);
      const res = await h.app.request(`/api/files/${source.read!.textPath}`);
      expect(res.status).toBe(200);
      expect((await res.text()).length).toBe(source.read!.chars);
    }
  });

  it('lists the chunks the token budget left out under their source', async () => {
    const { runId } = await stoppedOnDisagreement();
    // The budget's choice is the research job's (tested there); the gate shows what it recorded.
    const step = latestDoneStep(h.t.db, runId, 'research')!;
    const path = researchInputPath(runId, step.id);
    const input = ResearchInputSchema.parse(readDataJson(h.t.dataDir, path));
    const source = input.sources[1]!;
    const left = `source-${source.sourceId}#chunk-99`;
    writeDataJson(h.t.dataDir, path, {
      ...input,
      omittedChunks: [{ id: left, sourceId: source.sourceId, tokens: 310 }],
    });

    const gate = await h.gate(runId, 'research');
    if (gate.content?.gate !== 'research') throw new Error('expected the research gate');
    const omitted = gate.content.sources.map((s) => [s.sourceId, s.read!.omittedChunks]);
    expect(omitted).toEqual(
      input.sources.map((s) => [
        s.sourceId,
        s.sourceId === source.sourceId ? [{ id: left, tokens: 310 }] : [],
      ]),
    );
  });
});
