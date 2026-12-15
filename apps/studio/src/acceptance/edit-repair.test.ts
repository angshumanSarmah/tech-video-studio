import {
  applyScriptEdits,
  type CuratorIssue,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRun } from '#core/db/repositories/runs.ts';
import { latestCuration } from '#core/services/curation.ts';
import { answer, boardWithSemantic, reviewOf } from '#worker/agents/curator/testing.ts';
import { fixtureGeneratedSpec } from '#worker/agents/generator/testing.ts';
import { chainBlame, repairRequests } from '#worker/agents/curator/loop.ts';
import { decided, gateSpec, Harness } from './harness.ts';

/**
 * The simple-review plan, step 1 (A + G): a gate edit is re-reviewed scoped to the beats it
 * changed and repaired like any other round; a scoped curate pulls in a beat carrying a
 * repairable blocking finding instead of discarding it (`nothing_repairable` was a misreport);
 * and a board defect an earlier beat of a `continuesPrevious` chain left behind is blamed on that
 * beat, not on the one the model filed it against. The Curator answers are built from the seeded
 * spec (`reviewOf`), and a Scriptwriter revise call no answer covers comes back unchanged.
 */

const TOPIC = 'tokenizer';
const SPEC = fixtureGeneratedSpec(TOPIC);
/** The beat the person edits: its own board, no new terms. */
const EDITED = 'b5';
/** The beat a regenerate touches, badged and never repaired. */
const REGENERATED = 'b6';
/** The beat carrying a finding nobody touched. */
const OTHER = 'b2';

let h: Harness;

beforeEach(() => {
  h = new Harness(TOPIC);
});

afterEach(() => h.cleanup());

const t = () => h.t;

/** A narration issue on a beat, quoting it; blocking unless a severity is given. */
function narrationIssue(
  beatId: string,
  category: CuratorIssue['category'],
  quote: string,
  severity: CuratorIssue['severity'] = 'blocking',
): CuratorIssue {
  return {
    beatId,
    category,
    severity,
    owner: 'scriptwriter',
    fields: ['narration'],
    evidence: [{ kind: 'narration', quote }],
    problem: '<example-problem>',
    fix: '<example-fix>',
  };
}

/** An advisory finding on b6's stat card: never repaired, so it carries from round to round. */
const SMALL_CARD: CuratorIssue = {
  beatId: 'b6',
  category: 'small_stat_card',
  severity: 'advisory',
  owner: 'scriptwriter',
  fields: ['stat_cards'],
  evidence: [{ kind: 'stat_card', quote: 'about 1.3' }],
  problem: '<example-problem>',
  fix: '<example-fix>',
};

const statuses = (count: number, status: 'fixed' | 'not_fixed' | ('fixed' | 'not_fixed')[]) =>
  Array.from({ length: count }, (_, i) => ({
    id: `issue-${i + 1}`,
    status: Array.isArray(status) ? status[i]! : status,
  }));

/** The spec's beat with this narration, as a one-beat Scriptwriter revision. */
const revision = (spec: RenderableVideoSpec, beatId: string, narration: string) =>
  answer({ script: [{ ...spec.script.find((b) => b.beatId === beatId)!, narration }] });

const narrationOf = (spec: RenderableVideoSpec, beatId: string) =>
  spec.script.find((b) => b.beatId === beatId)!.narration;

const waitingAtScenes = (runId: number) =>
  expect(getRun(t().db, runId)).toMatchObject({
    status: 'awaiting_review',
    pipelineStep: 'gate_scenes',
  });

/** The run at gate 3, with `issues` on its first (unscoped) review. */
async function runToScenes(issues: CuratorIssue[]): Promise<number> {
  const runId = await h.runUntilWaiting(
    { research: true, beat_sheet: true },
    { curator: reviewOf(SPEC, issues) },
  );
  waitingAtScenes(runId);
  return runId;
}

describe('a gate edit is repaired, scoped to the beats it changed', () => {
  it('re-reviews only the edited beat, repairs it, and leaves every other finding as it was', async () => {
    const runId = await runToScenes([SMALL_CARD]);
    const gate = await h.gate(runId, 'scenes');
    const before = gateSpec(gate) as RenderableVideoSpec;
    // The first curation repaired nothing: the advisory stat card is not in anyone's table.
    const firstReport = latestCuration(t().db, t().dataDir, runId)!.report;
    expect(firstReport.stop).toBe('clean');
    expect(firstReport.scope).toBeUndefined();

    const kept = narrationOf(before, EDITED);
    const edited = applyScriptEdits(before, {
      [EDITED]: { narration: `${kept} That is the whole trick.` },
    });
    await decided(
      await h.post(runId, 'scenes', {
        action: 'edit',
        subjectId: gate.subject!.id,
        content: edited,
      }),
    );

    // The edit's own beat blocks; the Scriptwriter takes the added sentence back out.
    const repaired = applyScriptEdits(edited, {
      [EDITED]: { narration: kept },
    });
    await h.drain({
      curator: [
        ...reviewOf(
          edited,
          [narrationIssue(EDITED, 'wrong_simplification', 'the whole trick')],
          [{ id: 'issue-1', status: 'not_fixed' }],
        ),
        ...reviewOf(repaired, [], statuses(2, ['not_fixed', 'fixed'])),
      ],
      scriptwriter: [revision(edited, EDITED, kept)],
    });
    waitingAtScenes(runId);

    const report = latestCuration(t().db, t().dataDir, runId)!.report;
    // Only the edited beat was re-read, and only it was repaired.
    expect(report.scope).toMatchObject({
      sinceSpecVersionId: gate.subject!.id,
      changedBeatIds: [EDITED],
    });
    expect(report.rounds).toHaveLength(1);
    expect(report.rounds[0]!.requests.map((r) => r.beatId)).toEqual([EDITED]);
    expect(report.rounds[0]!.repair.beats).toContainEqual(
      expect.objectContaining({ beatId: EDITED, script: 'revised' }),
    );
    expect(report.stop).toBe('clean');

    // The untouched beat's finding is the one the first curation made, carried, not re-derived.
    expect(report.review!.issues.filter((i) => i.beatId === 'b6')).toEqual([SMALL_CARD]);
    expect(report.badges).toContainEqual(
      expect.objectContaining({ beatId: 'b6', code: 'small_stat_card', severity: 'advisory' }),
    );

    // Every beat but the edited one is byte-identical to what the person edited.
    const final = h.spec(report.final.specVersionId);
    for (const beatId of SPEC.story.beats.map((b) => b.id)) {
      if (beatId === EDITED) continue;
      expect([beatId, final.script.find((b) => b.beatId === beatId)]).toEqual([
        beatId,
        edited.script.find((b) => b.beatId === beatId),
      ]);
      expect([beatId, final.scenes.find((s) => s.beatId === beatId)]).toEqual([
        beatId,
        edited.scenes.find((s) => s.beatId === beatId),
      ]);
    }
  });

  it('the run page says a repair changed a beat the person edited', async () => {
    const runId = await runToScenes([]);
    const gate = await h.gate(runId, 'scenes');
    const before = gateSpec(gate) as RenderableVideoSpec;
    const kept = narrationOf(before, EDITED);
    const edited = applyScriptEdits(before, {
      [EDITED]: { narration: `${kept} That is the whole trick.` },
    });
    await decided(
      await h.post(runId, 'scenes', {
        action: 'edit',
        subjectId: gate.subject!.id,
        content: edited,
      }),
    );
    const repaired = applyScriptEdits(edited, {
      [EDITED]: { narration: kept },
    });
    await h.drain({
      curator: [
        ...reviewOf(
          edited,
          [narrationIssue(EDITED, 'wrong_simplification', 'the whole trick')],
          [],
        ),
        ...reviewOf(repaired, [], statuses(1, 'fixed')),
      ],
      scriptwriter: [revision(edited, EDITED, kept)],
    });
    waitingAtScenes(runId);

    const res = await h.app.request(`/api/runs/${runId}`);
    expect(res.status).toBe(200);
    const detail = (await res.json()) as { editRepair: string[] };
    expect(detail.editRepair).toEqual([`${EDITED} narration: revised, board: remapped`]);
  });
});

describe('a scoped curate pulls in a beat carrying a repairable blocking finding', () => {
  it('repairs it beside the regenerated beat’s badges, and stops clean, under the cap', async () => {
    // The first curation's repair asks about the blocking finding on b2 and the Scriptwriter
    // keeps the beat (no answer covers it), so it is still blocking when the person arrives.
    const blocked = narrationIssue(
      OTHER,
      'wrong_simplification',
      'A tokenizer turns text into tokens.',
    );
    const runId = await runToScenes([blocked]);
    const first = latestCuration(t().db, t().dataDir, runId)!.report;
    expect(first.stop).toBe('no_progress');
    expect(first.blocking).toBe(true);

    const gate = await h.gate(runId, 'scenes');
    const subjectId = gate.subject!.id;
    await decided(
      await h.post(runId, 'scenes', {
        action: 'regenerate',
        target: 'beat',
        beatId: REGENERATED,
        fields: ['board'],
        feedback: 'Draw the rare card as the concept.',
      }),
    );

    const kept = narrationOf(SPEC, OTHER);
    // One word swapped: the beat stays inside its word budget (`reviseCheck` holds it to one)
    // and no anchored word is lost, so the board is remapped rather than drawn again.
    const fixed = kept.replace('turns text into', 'turns writing into');
    const after = h.spec(subjectId);
    const repaired = applyScriptEdits(after, {
      [OTHER]: { narration: fixed },
    });
    await h.drain({
      generator: { [REGENERATED]: [boardWithSemantic(SPEC, REGENERATED, 'rare-card', 'concept')] },
      curator: [
        // The scoped review re-reads only b6; b2's blocking finding carries over.
        ...reviewOf(after, [], statuses(1, 'not_fixed')),
        ...reviewOf(repaired, [], statuses(1, 'fixed')),
      ],
      scriptwriter: [revision(SPEC, OTHER, fixed)],
    });
    waitingAtScenes(runId);

    const report = latestCuration(t().db, t().dataDir, runId)!.report;
    expect(report.scope).toMatchObject({ badgeOnlyBeatIds: [REGENERATED] });
    // The carried finding is repaired on the beat it sits on, and the regenerated beat is not.
    expect(report.rounds).toHaveLength(1);
    expect(report.rounds[0]!.requests.map((r) => r.beatId)).toEqual([OTHER]);
    expect(report.rounds[0]!.repair.beats.map((b) => b.beatId)).toEqual([OTHER]);
    expect(report.stop).toBe('clean');
    expect(report.blocking).toBe(false);
    expect(narrationOf(h.spec(report.final.specVersionId), OTHER)).toBe(fixed);

    // Nothing was spent past the video's cap: the run is waiting, not paused.
    const detail = (await (await h.app.request(`/api/runs/${runId}`)).json()) as {
      cost: { video: { spentUsd: number; capUsd: number } };
    };
    expect(detail.cost.video.spentUsd).toBeLessThanOrEqual(detail.cost.video.capUsd);
  });
});

/**
 * The chain blame (step 1's G half): the tokenizer's b4 continues b3's board, so a defect b3 left
 * there shows on b4 and the model may file it on either beat. `chainBlame` pins it on the beat
 * that put the element on the board, so the request always reaches b3.
 */
describe('chainBlame', () => {
  const contradiction = (beatId: string, elementId: string): CuratorIssue => ({
    beatId,
    category: 'visual_contradicts',
    severity: 'blocking',
    owner: 'generator',
    fields: ['board'],
    evidence: [{ kind: 'label', elementId, quote: 't + h → th' }],
    problem: 'The merge card still shows the pair it was meant to stop showing.',
    fix: 'Make the merge card exit when the encoded card enters.',
  });

  it('blames the beat that added the element, not the beat the issue was filed on', () => {
    // `merge` is declared on b3; b4 continues that board and only adds `encoded` and `merge-order`.
    expect(chainBlame(SPEC, contradiction('b4', 'merge'))).toBe('b3');
    expect(chainBlame(SPEC, contradiction('b3', 'merge'))).toBe('b3');
    // An element b4 added itself stays on b4 (a tag on the wrong host, not a defect left behind).
    expect(chainBlame(SPEC, contradiction('b4', 'encoded'))).toBe('b4');
    // A beat on its own board, an element no beat of the chain declares, and a narration issue
    // the Scriptwriter owns are all left where the review filed them.
    expect(chainBlame(SPEC, contradiction('b6', 'rare-card'))).toBe('b6');
    expect(chainBlame(SPEC, contradiction('b4', 'not-an-element'))).toBe('b4');
    expect(chainBlame(SPEC, narrationIssue('b4', 'term_before_shown', 'Early merges'))).toBe('b4');
  });

  it('sends the repair request to the blamed beat, every time', () => {
    for (const filedOn of ['b3', 'b4']) {
      expect(repairRequests(SPEC, [], [contradiction(filedOn, 'merge')])).toEqual([
        {
          beatId: 'b3',
          owner: 'generator',
          fields: ['board'],
          issues: [
            {
              code: 'visual_contradicts',
              message:
                'The merge card still shows the pair it was meant to stop showing. ' +
                'Fix: Make the merge card exit when the encoded card enters.',
              quotes: ['t + h → th'],
            },
          ],
        },
      ]);
    }
  });
});
