import {
  EXTERNAL_STAGE_STEPS,
  EXTERNAL_STAGES,
  PIPELINE_STEP_IDS,
  type PipelineStepId,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { decide, regenerateRoute, RegenerateNotAllowedError, type RunSnapshot } from './decide.ts';
import { nextStep, PIPELINE } from './pipeline.ts';

const AUTO_OFF = { research: false, beat_sheet: false, scenes: false, draft: false };
const AUTO_ON = { research: true, beat_sheet: true, scenes: true, draft: true };

const snap = (over: Partial<RunSnapshot> = {}): RunSnapshot => ({
  status: 'running',
  step: 'ingest',
  stepJob: null,
  otherActiveJobs: 0,
  gate: null,
  blocking: [],
  autoFixable: false,
  autoFixTried: false,
  autoApprove: AUTO_OFF,
  held: false,
  part: null,
  parts: null,
  external: null,
  ...over,
});

const JOB_STEPS = PIPELINE_STEP_IDS.filter((id) => PIPELINE[id].kind === 'job');
const GATE_STEPS = PIPELINE_STEP_IDS.filter((id) => PIPELINE[id].kind === 'gate');

describe('decide: job steps', () => {
  it.each(JOB_STEPS)('%s: queues its job, waits for it, then moves on', (step) => {
    expect(decide(snap({ step }))).toEqual({ kind: 'enqueue', step });
    expect(decide(snap({ step, stepJob: { status: 'queued' } })).kind).toBe('idle');
    expect(decide(snap({ step, stepJob: { status: 'running' } })).kind).toBe('idle');
    expect(decide(snap({ step, stepJob: { status: 'done' } }))).toEqual({
      kind: 'advance',
      to: nextStep(step),
    });
  });

  it('stops on a failed job; the run itself is failed by the job service', () => {
    expect(decide(snap({ step: 'generate', stepJob: { status: 'failed' } })).kind).toBe('idle');
    expect(decide(snap({ step: 'generate', stepJob: { status: 'cancelled' } })).kind).toBe('idle');
  });

  it('goes on past failed stills (previews only)', () => {
    expect(decide(snap({ step: 'stills', stepJob: { status: 'failed' } }))).toEqual({
      kind: 'advance',
      to: 'gate_scenes',
    });
  });

  it('does not queue next to another active job of the run', () => {
    expect(decide(snap({ step: 'tts', otherActiveJobs: 1 })).kind).toBe('idle');
  });
});

describe('decide: external stages (P1C.14)', () => {
  const STEPS = EXTERNAL_STAGES.map((stage) => EXTERNAL_STAGE_STEPS[stage]);
  const waiting = { imported: false };

  it.each(STEPS)('%s: waits for its answer with no job, then stays waiting', (step) => {
    expect(decide(snap({ step, external: waiting }))).toEqual({ kind: 'await_input', step });
    expect(decide(snap({ step, external: waiting, status: 'awaiting_input' }))).toEqual({
      kind: 'idle',
      reason: `${step} awaits an external answer`,
    });
  });

  it.each(STEPS)('%s: an imported answer queues the stage job, which finishes it', (step) => {
    const imported = { imported: true };
    expect(decide(snap({ step, external: imported, status: 'awaiting_input' }))).toEqual({
      kind: 'enqueue',
      step,
    });
    const queued = snap({ step, external: imported, stepJob: { status: 'queued' } });
    expect(decide(queued).kind).toBe('idle');
    expect(decide({ ...queued, stepJob: { status: 'done' } })).toEqual({
      kind: 'advance',
      to: nextStep(step),
    });
  });

  it.each(STEPS)('%s: switched back to in-app while waiting, queues its job', (step) => {
    expect(decide(snap({ step, status: 'awaiting_input', external: null }))).toEqual({
      kind: 'enqueue',
      step,
    });
  });

  it("a part's script waits for the part before it first, then for its answer", () => {
    const script = snap({ step: 'script', external: waiting });
    const blocked = { ...script, part: { index: 2, previousReady: false } };
    expect(decide(blocked)).toEqual({
      kind: 'idle',
      reason: "part 2 waits for part 1's scenes approval",
    });
    expect(decide({ ...blocked, part: { index: 2, previousReady: true } })).toEqual({
      kind: 'await_input',
      step: 'script',
    });
  });

  it("waits for the run's other jobs before waiting for an answer", () => {
    expect(decide(snap({ step: 'direct', external: waiting, otherActiveJobs: 1 })).kind).toBe(
      'idle',
    );
  });

  it.each(['paused', 'cancelled', 'failed', 'done'] as const)(
    'a %s run never starts waiting',
    (status) => {
      expect(decide(snap({ step: 'direct', external: waiting, status }))).toEqual({
        kind: 'idle',
        reason: `the run is ${status}`,
      });
    },
  );
});

describe('decide: the order', () => {
  it('walks the whole pipeline, with stills before the scenes gate and no detours', () => {
    const order: PipelineStepId[] = ['ingest'];
    while (order.at(-1) !== 'done') order.push(nextStep(order.at(-1)!));
    expect(order).toEqual([
      'ingest',
      'research',
      'gate_research',
      'direct',
      'gate_beat_sheet',
      'split',
      'script',
      'spec',
      'tts',
      'generate',
      'board_backlog',
      'retime',
      'curate',
      'stills',
      'gate_scenes',
      'draft',
      'gate_draft',
      'final',
      'done',
    ]);
  });

  it('after a gate edit: TTS again, then the Curator with repairs on, then the stills', () => {
    expect(nextStep('edit_retime')).toBe('edit_curate');
    expect(nextStep('edit_curate')).toBe('stills');
    const curate = PIPELINE.edit_curate;
    // The simple-review plan, step 1: an edit is repaired like any other round, scoped to the
    // beats it changed (`editSpec` writes the scope into `step_requests.edit_curate`).
    expect(curate.kind === 'job' && curate.payload).toEqual({ repair: true });
  });

  it.each(['split', 'spec', 'board_backlog'] as const)('%s is a transition', (step) => {
    expect(decide(snap({ step }))).toEqual({ kind: 'effect', step, then: nextStep(step) });
  });

  it('finishes at the end', () => {
    expect(decide(snap({ step: 'done' }))).toEqual({ kind: 'finish', status: 'done' });
  });
});

describe('decide: gates', () => {
  it.each(GATE_STEPS)('%s: opens, then waits for review when auto-approve is off', (step) => {
    const gate = PIPELINE[step].kind === 'gate' ? PIPELINE[step].gate : undefined;
    expect(decide(snap({ step }))).toEqual({ kind: 'open_gate', gate });
    const pending = snap({ step, gate: { status: 'pending', current: true } });
    expect(decide(pending)).toEqual({ kind: 'await_review', gate });
    expect(decide({ ...pending, status: 'awaiting_review' }).kind).toBe('idle');
  });

  it.each(GATE_STEPS)('%s: auto-approves when on and nothing blocks', (step) => {
    const pending = snap({
      step,
      autoApprove: AUTO_ON,
      gate: { status: 'pending', current: true },
    });
    expect(decide(pending).kind).toBe('approve_gate');
  });

  it.each(GATE_STEPS)(
    '%s: waits for review when on but held for a review (resume --only)',
    (step) => {
      const held = snap({
        step,
        autoApprove: AUTO_ON,
        held: true,
        gate: { status: 'pending', current: true },
      });
      expect(decide(held).kind).toBe('await_review');
    },
  );

  it.each(GATE_STEPS)('%s: waits for review when on but something blocks', (step) => {
    const blocked = snap({
      step,
      autoApprove: AUTO_ON,
      gate: { status: 'pending', current: true },
      blocking: ['<example-blocking-issue>'],
    });
    expect(decide(blocked).kind).toBe('await_review');
  });

  // The simple-review plan, step 2: a blocked gate on auto tries one fix before stopping.
  describe('fix automatically', () => {
    const blocked = (step: (typeof GATE_STEPS)[number], over: Partial<RunSnapshot> = {}) =>
      snap({
        step,
        autoApprove: AUTO_ON,
        gate: { status: 'pending', current: true },
        blocking: ['<example-blocking-issue>'],
        ...over,
      });

    it.each(GATE_STEPS)('%s: tries a fix once when a repair could touch what blocks', (step) => {
      const gate = PIPELINE[step].kind === 'gate' ? PIPELINE[step].gate : undefined;
      expect(decide(blocked(step, { autoFixable: true }))).toEqual({ kind: 'auto_fix', gate });
    });

    it.each(GATE_STEPS)('%s: stops for the person once it has tried', (step) => {
      const tried = blocked(step, { autoFixable: true, autoFixTried: true });
      expect(decide(tried).kind).toBe('await_review');
      // And it stays stopped: the run waiting there is idle, never a second attempt.
      expect(decide({ ...tried, status: 'awaiting_review' }).kind).toBe('idle');
    });

    it.each(GATE_STEPS)('%s: goes straight to review when nothing is repairable', (step) => {
      expect(decide(blocked(step, { autoFixable: false })).kind).toBe('await_review');
    });

    it('never fixes a gate whose auto-approve is off: the person is reviewing it anyway', () => {
      const manual = blocked('gate_scenes', { autoFixable: true, autoApprove: AUTO_OFF });
      expect(decide(manual).kind).toBe('await_review');
    });

    it('never fixes a gate held for a review (resume --only)', () => {
      const held = blocked('gate_scenes', { autoFixable: true, held: true });
      expect(decide(held).kind).toBe('await_review');
    });

    it('approves rather than fixes once nothing blocks', () => {
      const clean = blocked('gate_scenes', { autoFixable: true, blocking: [] });
      expect(decide(clean).kind).toBe('approve_gate');
    });
  });

  it('moves on from an approved gate, and cancels the run on a rejected one', () => {
    const approved = snap({ step: 'gate_scenes', gate: { status: 'approved', current: true } });
    expect(decide(approved)).toEqual({ kind: 'advance', to: 'draft' });
    const rejected = snap({ step: 'gate_scenes', gate: { status: 'rejected', current: true } });
    expect(decide(rejected)).toEqual({ kind: 'finish', status: 'cancelled' });
  });

  it('resumes from awaiting review once a decision arrives', () => {
    const decided = snap({
      step: 'gate_beat_sheet',
      status: 'awaiting_review',
      gate: { status: 'approved', current: true },
    });
    expect(decide(decided)).toEqual({ kind: 'advance', to: 'split' });
  });

  it('keeps an approval reached again with a new subject, and reopens a pending one', () => {
    const carried = snap({ step: 'gate_scenes', gate: { status: 'approved', current: false } });
    expect(decide(carried)).toEqual({ kind: 'carry_gate', gate: 'scenes' });
    const stale = snap({ step: 'gate_scenes', gate: { status: 'pending', current: false } });
    expect(decide(stale)).toEqual({ kind: 'open_gate', gate: 'scenes' });
  });
});

describe('decide: paused, cancelled and finished runs', () => {
  it.each(['paused', 'cancelled', 'done', 'failed'] as const)('does nothing while %s', (status) => {
    expect(decide(snap({ status, step: 'generate' })).kind).toBe('idle');
    expect(decide(snap({ status, step: 'gate_scenes' })).kind).toBe('idle');
  });
});

describe('decide: parts', () => {
  it('lets part 1 start its script, and holds part 2 until part 1 has its spec', () => {
    expect(decide(snap({ step: 'script', part: { index: 1, previousReady: true } })).kind).toBe(
      'enqueue',
    );
    expect(decide(snap({ step: 'script', part: { index: 2, previousReady: false } }))).toEqual({
      kind: 'idle',
      reason: "part 2 waits for part 1's scenes approval",
    });
    expect(decide(snap({ step: 'script', part: { index: 2, previousReady: true } })).kind).toBe(
      'enqueue',
    );
  });

  it('holds nothing else for the part before (only the script reads it)', () => {
    expect(decide(snap({ step: 'tts', part: { index: 2, previousReady: false } })).kind).toBe(
      'enqueue',
    );
  });

  it('keeps the parent waiting until every part is over, then finishes it', () => {
    const at = (parts: RunSnapshot['parts']) => decide(snap({ step: 'children', parts }));
    expect(at(['done', 'running']).kind).toBe('idle');
    expect(at(['done', 'awaiting_review']).kind).toBe('idle');
    expect(at(['done', 'paused']).kind).toBe('idle');
    expect(at(['done', 'done'])).toEqual({ kind: 'finish', status: 'done' });
    expect(at(['done', 'failed'])).toEqual({ kind: 'finish', status: 'failed' });
    expect(at(['cancelled', 'done'])).toEqual({ kind: 'finish', status: 'failed' });
  });
});

describe('regenerateRoute', () => {
  it.each([
    ['research', 'researcher', 'research', ['research', 'beat_sheet', 'scenes', 'draft']],
    ['research', 'source', 'ingest', ['research', 'beat_sheet', 'scenes', 'draft']],
    ['beat_sheet', 'director', 'direct', ['beat_sheet', 'scenes', 'draft']],
    ['scenes', 'beat', 'repair', ['scenes', 'draft']],
    ['scenes', 'scriptwriter', 'script', ['scenes', 'draft']],
    ['scenes', 'generator', 'generate', ['scenes', 'draft']],
    ['draft', 'beat', 'repair', ['draft']],
    ['draft', 'scriptwriter', 'script', ['draft']],
    ['draft', 'generator', 'generate', ['draft']],
  ] as const)('%s / %s reruns from %s and reopens %j', (gate, target, from, reopen) => {
    expect(regenerateRoute(gate, target)).toEqual({ from, reopen });
  });

  it('from repair, the run curates again before the scenes gate', () => {
    expect(nextStep('repair')).toBe('curate');
  });

  it.each([
    ['research', 'director'],
    ['beat_sheet', 'beat'],
    ['scenes', 'researcher'],
  ] as const)('refuses %s / %s', (gate, target) => {
    expect(() => regenerateRoute(gate, target)).toThrow(RegenerateNotAllowedError);
  });
});
