import {
  applyScriptEdits,
  beatVerdicts,
  DEFAULT_AUTO_APPROVE,
  type CuratorIssue,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gateEvents } from '#core/db/repositories/events.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { stageSteps } from '#core/db/repositories/run-steps.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { latestCuration } from '#core/services/curation.ts';
import { regenerateOutcomeOf } from '#core/services/regenerate-outcome.ts';
import { answer, reviewOf } from '#worker/agents/curator/testing.ts';
import { fixtureGeneratedSpec } from '#worker/agents/generator/testing.ts';
import { decided, expectError, gateSpec, Harness } from './harness.ts';

/**
 * The simple-review plan, step 2 ("Fix automatically"): a gate action that sends what blocks it
 * back to the agents that own it, as one scoped repair round on those beats and no others, and
 * auto mode taking that action once by itself before it stops for the person. Nothing that a
 * repair cannot touch, and nothing past the video's cost cap, ever starts a job: the gate says
 * why instead.
 *
 * Then step 4's other half, "Accept anyway": an approval with a one-line reason, recorded on the
 * decision, allowed only where everything that blocks is the review's judgement — never over a
 * check, which says the video is wrong.
 *
 * The Curator answers are built from the seeded spec (`reviewOf`). A Scriptwriter revise call no
 * answer covers comes back with the beat exactly as its prompt says it stands, so a round that
 * changes nothing needs no recordings — which is how the first curation here gives up
 * (`no_progress`) and leaves the gate blocked for the fix to act on.
 */

const TOPIC = 'tokenizer';
const SPEC = fixtureGeneratedSpec(TOPIC);
/** The two beats the findings sit on. Their narration is swapped a word at a time, never grown:
 * `reviseCheck` holds a revision to the beat's word budget, and the swapped words are not ones
 * the board anchors an event to, so the boards are remapped instead of drawn again. */
const BLOCKED = ['b2', 'b5'] as const;
/** The beat carrying an advisory finding nobody touches: it must come through unchanged. */
const UNTOUCHED = 'b6';

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

const t = () => h.t;

/** A blocking narration issue on a beat, quoting words it really says. */
const blocker = (beatId: string, quote: string): CuratorIssue => ({
  beatId,
  category: 'wrong_simplification',
  severity: 'blocking',
  owner: 'scriptwriter',
  fields: ['narration'],
  evidence: [{ kind: 'narration', quote }],
  problem: '<example-problem>',
  fix: '<example-fix>',
});

/** Advisory, in nobody's repair table, so it carries from curation to curation. */
const SMALL_CARD: CuratorIssue = {
  beatId: UNTOUCHED,
  category: 'small_stat_card',
  severity: 'advisory',
  owner: 'scriptwriter',
  fields: ['stat_cards'],
  evidence: [{ kind: 'stat_card', quote: 'about 1.3' }],
  problem: '<example-problem>',
  fix: '<example-fix>',
};

const BLOCKERS = [blocker('b2', 'turns text into'), blocker('b5', 'sticks to the next word')];

const statuses = (count: number, status: 'fixed' | 'not_fixed') =>
  Array.from({ length: count }, (_, i) => ({ id: `issue-${i + 1}`, status }));

/**
 * How many repair rounds the run has run: the whole-repair step rows, not the per-beat ones under
 * them. The Curator's own loop repairs too, so a fix is counted as the change in this number.
 */
const repairRounds = (runId: number) =>
  stageSteps(t().db, runId, 'repair').filter((step) => step.beatId === null).length;

const narrationOf = (spec: RenderableVideoSpec, beatId: string) =>
  spec.script.find((b) => b.beatId === beatId)!.narration;

/**
 * The words each blocked beat's revision drops: never added, so the beat cannot end up over its
 * target once the repair re-times it, and never a word the board anchors an event to, so the
 * boards are remapped rather than drawn again.
 */
const SWAPS: Readonly<Record<string, readonly [string, string]>> = {
  b2: ['turns text into', 'turns it into'],
  b5: ['the next word', 'the last word'],
};

const swapped = (spec: RenderableVideoSpec, beatId: string) => {
  const [from, to] = SWAPS[beatId]!;
  const narration = narrationOf(spec, beatId);
  // A swap that does not match would leave the beat as it was and prove nothing.
  expect([beatId, narration.includes(from)]).toEqual([beatId, true]);
  return narration.replace(from, to);
};

/** Each blocked beat's revision, as the Scriptwriter would answer its repair request. */
const revisions = (spec: RenderableVideoSpec, beatIds: readonly string[]) =>
  beatIds.map((beatId) =>
    answer({
      script: [
        { ...spec.script.find((b) => b.beatId === beatId)!, narration: swapped(spec, beatId) },
      ],
    }),
  );

const fixedSpec = (spec: RenderableVideoSpec, beatIds: readonly string[]) =>
  applyScriptEdits(
    spec,
    Object.fromEntries(beatIds.map((id) => [id, { narration: swapped(spec, id) }])),
  );

/**
 * The run at gate 3, blocked on `BLOCKERS`: the first curation's round changed nothing (no
 * Scriptwriter answer covers it), so it stops `no_progress` with both findings standing.
 */
async function runBlockedAtScenes(autoApprove: Record<string, boolean> = {}): Promise<number> {
  const runId = await h.runUntilWaiting(
    { research: true, beat_sheet: true, ...autoApprove },
    { curator: [...reviewOf(SPEC, [...BLOCKERS, SMALL_CARD])] },
  );
  return runId;
}

/** The same run on the default review profile (step 3): nothing is chosen, so gate 3 is on auto. */
async function runBlockedOnDefaults(): Promise<number> {
  const runId = h.start({ autoApprove: DEFAULT_AUTO_APPROVE });
  await h.drain({ curator: [...reviewOf(SPEC, [...BLOCKERS, SMALL_CARD])] });
  return runId;
}

describe('fix automatically, asked for at the gate', () => {
  it('repairs only the beats that block it and leaves every other beat alone', async () => {
    const runId = await runBlockedAtScenes();
    expect(getRun(t().db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_scenes',
    });
    const first = latestCuration(t().db, t().dataDir, runId)!.report;
    expect(first.stop).toBe('no_progress');

    const gate = await h.gate(runId, 'scenes');
    const before = gateSpec(gate) as RenderableVideoSpec;
    // The gate offers the fix, naming the beats it would act on.
    expect(gate.fix).toEqual({ beatIds: [...BLOCKED], reason: null });

    const response = await decided(
      await h.post(runId, 'scenes', { action: 'fix', subjectId: gate.subject!.id }),
    );
    expect(response.fix).toEqual({ beatIds: [...BLOCKED], reason: null });
    // The run is working again, as after a beat regenerate; the gate is pending, not decided.
    expect(response.run.status).toBe('running');
    expect((await h.gate(runId, 'scenes')).status).toBe('pending');

    const repaired = fixedSpec(before, BLOCKED);
    await h.drain({
      scriptwriter: revisions(before, BLOCKED),
      curator: [...reviewOf(repaired, [], statuses(3, 'fixed'))],
    });

    const report = latestCuration(t().db, t().dataDir, runId)!.report;
    // The repair the fix started (found by its decision's event id) asked for exactly those two
    // beats, and both agents changed them.
    expect(regenerateOutcomeOf(t().db, t().dataDir, runId, response.eventId!)).toEqual({
      decisionEventId: response.eventId,
      requests: BLOCKED.map((beatId) => ({
        beatId,
        owner: 'scriptwriter',
        fields: ['narration'],
        outcome: 'changed',
      })),
    });
    const final = h.spec(report.final.specVersionId);
    for (const beatId of SPEC.story.beats.map((b) => b.id)) {
      const expected = BLOCKED.includes(beatId as (typeof BLOCKED)[number])
        ? swapped(before, beatId)
        : narrationOf(before, beatId);
      expect([beatId, narrationOf(final, beatId)]).toEqual([beatId, expected]);
      expect([beatId, final.scenes.find((s) => s.beatId === beatId)?.elements]).toEqual([
        beatId,
        before.scenes.find((s) => s.beatId === beatId)?.elements,
      ]);
    }

    // The untouched beat's advisory finding carried over rather than being asked about again.
    expect(report.review!.issues.filter((i) => i.beatId === UNTOUCHED)).toEqual([SMALL_CARD]);
  });

  it('starts no job and says why when no repair can touch what blocks the gate', async () => {
    h.approveDisputed = false;
    const runId = h.start({ autoApprove: {}, research: { disagreementBlocks: 'all' } });
    await h.drain();
    expect(getRun(t().db, runId)?.pipelineStep).toBe('gate_research');

    const gate = await h.gate(runId, 'research');
    expect(gate.blocking.length).toBeGreaterThan(0);
    // The button is offered (something blocks), with the sentence that says pressing it is futile.
    expect(gate.fix?.beatIds).toEqual([]);
    expect(gate.fix?.reason).toMatch(/cannot be fixed automatically/);
    expect(gate.fix?.reason).toMatch(/Redo the Researcher/);

    const jobs = listRunJobs(t().db, runId).length;
    const response = await decided(
      await h.post(runId, 'research', { action: 'fix', subjectId: gate.subject!.id }),
    );
    expect(response.fix?.reason).toBe(gate.fix?.reason);
    expect(response.fix?.beatIds).toEqual([]);
    expect(response.eventId).toBeNull();
    // Nothing happened at all: no job, no event, the run still waiting where it was.
    expect(listRunJobs(t().db, runId)).toHaveLength(jobs);
    expect(getRun(t().db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_research',
    });
    expect(gateEvents(t().db, runId, 'research').some((e) => e.payload.decision)).toBe(false);
  });

  it('starts no job when the video has spent its cost cap', async () => {
    const runId = await runBlockedAtScenes();
    const spent = getRun(t().db, runId) && (await h.gate(runId, 'scenes')).cost.totalUsd;
    expect(spent).toBeGreaterThan(0);

    const res = await h.putSettings(runId, { budget: { maxRunUsd: 0.0001 } });
    expect(res.status, await res.clone().text()).toBe(200);

    const gate = await h.gate(runId, 'scenes');
    expect(gate.fix?.beatIds).toEqual([]);
    expect(gate.fix?.reason).toMatch(/spent its whole \$0\.00 cap/);

    const jobs = listRunJobs(t().db, runId).length;
    const rounds = repairRounds(runId);
    const response = await decided(
      await h.post(runId, 'scenes', { action: 'fix', subjectId: gate.subject!.id }),
    );
    expect(response.fix?.reason).toBe(gate.fix?.reason);
    expect(response.eventId).toBeNull();
    expect(listRunJobs(t().db, runId)).toHaveLength(jobs);
    expect(repairRounds(runId)).toBe(rounds);
  });
});

describe('fix automatically, taken by auto mode', () => {
  it('tries once, records it, and then stops for the person', async () => {
    // The default profile has gate 3 on auto, so a run nobody configured takes this path.
    const runId = await runBlockedOnDefaults();

    // One attempt, by auto, recorded as this gate's own decision.
    const fixes = gateEvents(t().db, runId, 'scenes').filter(
      (e) => e.payload.decision?.action === 'fix',
    );
    expect(fixes).toHaveLength(1);
    expect(fixes[0]!.payload.decidedBy).toBe('auto');

    // It ran one repair and then stopped: the gate waits for the person, with nothing queued.
    expect(getRun(t().db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_scenes',
    });
    expect(
      listRunJobs(t().db, runId).filter((j) => j.status === 'queued' || j.status === 'running'),
    ).toHaveLength(0);
    const gate = await h.gate(runId, 'scenes');
    expect(gate.blocking.length).toBeGreaterThan(0);

    // Draining again never earns a second attempt: the one it took still counts.
    const rounds = repairRounds(runId);
    await h.drain();
    expect(
      gateEvents(t().db, runId, 'scenes').filter((e) => e.payload.decision?.action === 'fix'),
    ).toHaveLength(1);
    expect(repairRounds(runId)).toBe(rounds);
    expect(getRun(t().db, runId)?.pipelineStep).toBe('gate_scenes');
  });
});

describe('accept anyway', () => {
  it('approves a judgement with the reason recorded on the decision', async () => {
    const runId = await runBlockedAtScenes();
    const gate = await h.gate(runId, 'scenes');
    // Everything blocking is the review's judgement, so the gate offers the waiver.
    expect(gate.overrideRefusal).toBeNull();
    expect(beatVerdicts(gate.badges).map((v) => [v.beatId, v.waivable])).toEqual(
      BLOCKED.map((beatId) => [beatId, true]),
    );
    // No code or path reaches the sentence a reviewer reads.
    for (const verdict of beatVerdicts(gate.badges)) {
      expect(verdict.sentence).not.toContain(verdict.badge.code);
      expect(verdict.sentence).not.toContain('$.');
    }

    const reason = 'Both readings are fine for this audience.';
    const response = await decided(
      await h.post(runId, 'scenes', {
        action: 'approve',
        subjectId: gate.subject!.id,
        override: { reason },
      }),
    );
    // The gate is approved and the run went on, blocking findings and all.
    expect(response.run).toMatchObject({ status: 'running', step: 'draft' });
    const after = await h.gate(runId, 'scenes');
    expect(after).toMatchObject({ status: 'approved', decidedBy: 'user' });

    const decision = gateEvents(t().db, runId, 'scenes').find(
      (e) => e.payload.decision?.action === 'approve',
    );
    expect(decision?.payload.decision).toMatchObject({
      action: 'approve',
      subjectId: gate.subject!.id,
      override: { reason },
    });
  });

  it('refuses it while a check blocks the gate, and changes nothing', async () => {
    h.approveDisputed = false;
    const runId = h.start({ autoApprove: {}, research: { disagreementBlocks: 'all' } });
    await h.drain();
    const gate = await h.gate(runId, 'research');
    expect(gate.blocking.length).toBeGreaterThan(0);
    // A check's finding: the sentence says so, and names what to fix instead.
    expect(gate.overrideRefusal).toMatch(/no reason can waive/);
    expect(gate.overrideRefusal).toContain('The sources disagree');

    const error = await expectError(
      await h.post(runId, 'research', {
        action: 'approve',
        subjectId: gate.subject!.id,
        override: { reason: 'Ship it.' },
      }),
      400,
    );
    expect(error.message).toBe(gate.overrideRefusal);
    // Nothing was decided: the run still waits where it was, with no decision on the gate.
    expect(getRun(t().db, runId)).toMatchObject({
      status: 'awaiting_review',
      pipelineStep: 'gate_research',
    });
    expect((await h.gate(runId, 'research')).status).toBe('pending');
    expect(gateEvents(t().db, runId, 'research').some((e) => e.payload.decision)).toBe(false);
  });
});
