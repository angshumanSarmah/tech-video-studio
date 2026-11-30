import {
  applyScriptEdits,
  narrationWords,
  outcomeLine,
  type GateDto,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRun } from '#core/db/repositories/runs.ts';
import { getLatestSpecVersion, getSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { boardWithSemantic, reviewOf } from '#worker/agents/curator/testing.ts';
import { fixtureGeneratedSpec } from '#worker/agents/generator/testing.ts';
import { decided, gateSpec, Harness } from './harness.ts';

/**
 * Phase 1D U5's acceptance at G3, through the API the page uses: a board-only regenerate of one
 * beat shows its outcome line and only that beat's still changes (every other still is served
 * with the same ETag); an inline narration edit (`applyScriptEdits`, what the page sends) is
 * timed again and the gate waits on the re-timed version, with the new words timed.
 */

const TOPIC = 'tokenizer';
/** A single-beat board with no new terms: a one-beat regenerate touches nothing else. */
const BEAT = 'b6';
const SPEC = fixtureGeneratedSpec(TOPIC);
const QUIET = { curator: reviewOf(SPEC) };

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

/** Each still the gate shows, by beat, with the ETag the file route serves it with. */
async function stillETags(gate: GateDto): Promise<Record<string, string>> {
  const tags: Record<string, string> = {};
  for (const still of gate.stills) {
    const res = await h.app.request(`/api/files/${still.path}`);
    expect(res.status).toBe(200);
    tags[still.beatId] = res.headers.get('etag')!;
  }
  return tags;
}

const waitingAtScenes = (runId: number) =>
  expect(getRun(h.t.db, runId)).toMatchObject({
    status: 'awaiting_review',
    pipelineStep: 'gate_scenes',
  });

describe('the scenes gate', () => {
  it('a board-only regenerate: its outcome line, and only that beat’s still changes', async () => {
    const runId = await h.runUntilWaiting({ research: true, beat_sheet: true }, QUIET);
    const before = await h.gate(runId, 'scenes');
    const etags = await stillETags(before);
    expect(Object.keys(etags)).toContain(BEAT);

    await decided(
      await h.post(runId, 'scenes', {
        action: 'regenerate',
        target: 'beat',
        beatId: BEAT,
        fields: ['board'],
        feedback: 'Draw the rare card as the concept.',
      }),
    );
    await h.drain({
      generator: { [BEAT]: [boardWithSemantic(SPEC, BEAT, 'rare-card', 'concept')] },
      curator: reviewOf(SPEC, [], []),
    });
    waitingAtScenes(runId);

    const after = await h.gate(runId, 'scenes');
    expect(after.subject!.id).not.toBe(before.subject!.id);
    // The page prints each request with `outcomeLine` (✗ / ↻ in front).
    expect(after.regenerated?.requests.map((r) => [r.outcome, outcomeLine(r)])).toEqual([
      ['changed', `${BEAT} board: changed`],
    ]);
    // Only that beat's still was drawn again; every other file is untouched.
    expect(h.renders.stills.map((r) => r.inputProps.beatId)).toEqual([BEAT]);
    const now = await stillETags(after);
    expect(Object.keys(now)).toEqual(Object.keys(etags));
    for (const [beatId, etag] of Object.entries(now)) {
      if (beatId === BEAT) expect(etag, beatId).not.toBe(etags[beatId]);
      else expect(etag, beatId).toBe(etags[beatId]);
    }
  });

  it('an inline narration edit is timed again, and the gate waits on the re-timed beat', async () => {
    const runId = await h.runUntilWaiting({ research: true, beat_sheet: true }, QUIET);
    const gate = await h.gate(runId, 'scenes');
    const spec = gateSpec(gate);
    const old = spec.script!.find((b) => b.beatId === 'b3')!.narration;
    const narration = `${old} That is the whole trick.`;
    const edited = applyScriptEdits(spec, { b3: { narration } });

    const res = await decided(
      await h.post(runId, 'scenes', {
        action: 'edit',
        subjectId: gate.subject!.id,
        content: edited,
      }),
    );
    expect(res.run).toEqual({ status: 'running', step: 'edit_retime' });
    expect(getSpecVersion(h.t.db, res.saved!.id)).toMatchObject({ createdBy: 'user' });

    await h.drain({ curator: reviewOf(edited as RenderableVideoSpec) });
    waitingAtScenes(runId);
    const back = await h.gate(runId, 'scenes');
    const retimed = getLatestSpecVersion(h.t.db, runId)!;
    expect(back).toMatchObject({ waiting: true, subject: { id: retimed.id } });
    expect(retimed.createdBy).toBe('agent');
    const shown = gateSpec(back);
    expect(shown.script!.find((b) => b.beatId === 'b3')!.narration).toBe(narration);
    const timed = shown.timing!.beats.find((b) => b.beatId === 'b3')!;
    expect(timed.words.map((w) => w.text)).toEqual(narrationWords(narration));
    expect(back.stills.map((s) => s.beatId)).toContain('b3');
  });
});
