import { describe, expect, it } from 'vitest';
import { makeDraftSpec, makeRunDetail, makeStep } from '#web/testing.ts';
import {
  beatAtSec,
  draftMarkers,
  finalBlockers,
  finalState,
  formatClock,
  parseBlockerLine,
} from './draft-gate.ts';

describe('draftMarkers', () => {
  it('spans each beat to the next one (gaps included) and each chapter over its beats', () => {
    const markers = draftMarkers(makeDraftSpec());
    expect(markers.durationSec).toBe(60);
    expect(markers.beats.map((b) => [b.beatId, b.startSec, b.endSec])).toEqual([
      ['b1', 0, 10],
      ['b2', 10, 25],
      ['b3', 25, 40],
      ['b4', 40, 60],
    ]);
    expect(markers.beats[1]).toMatchObject({ leftPct: (10 / 60) * 100, widthPct: 25 });
    expect(markers.chapters.map((c) => [c.title, c.startSec, c.endSec])).toEqual([
      ['The wait', 0, 25],
      ['The hand-off', 25, 60],
    ]);
  });

  it('finds the beat on screen at a time', () => {
    const markers = draftMarkers(makeDraftSpec());
    expect(beatAtSec(markers, 0)).toBe('b1');
    expect(beatAtSec(markers, 24.9)).toBe('b2');
    expect(beatAtSec(markers, 25)).toBe('b3');
    expect(beatAtSec(markers, 60)).toBe('b4');
  });
});

describe('final blockers', () => {
  it('splits a check finding into its path, code and message', () => {
    expect(parseBlockerLine('$.scenes[2].elements[0] [unknown_asset] Unknown asset "x".')).toEqual({
      path: '$.scenes[2].elements[0]',
      code: 'unknown_asset',
      message: 'Unknown asset "x".',
    });
    expect(parseBlockerLine('The spec has no narration timing yet (run TTS).')).toEqual({
      path: null,
      code: null,
      message: 'The spec has no narration timing yet (run TTS).',
    });
  });

  it('names the beat a path points at, and the beats drawing a missing asset or logo', () => {
    const spec = makeDraftSpec();
    spec.scenes![1] = {
      ...spec.scenes![1]!,
      elements: [{ id: 'logo', primitive: 'item_icon', props: { asset: 'logo_acme' } }],
    };
    const [unknown, logo, plain] = finalBlockers(spec, [
      '$.scenes[2].elements[0].props.asset [unknown_asset] Unknown asset "rare_glyph".',
      'Missing logo logo_acme ("Acme").',
      'Asset ghost failed to load: not found',
    ]);
    expect(unknown).toMatchObject({ code: 'unknown_asset', beatIds: ['b3'] });
    expect(logo).toMatchObject({ path: null, beatIds: ['b2'] });
    expect(plain!.beatIds).toEqual([]);
  });
});

describe('finalState', () => {
  it('follows the final after G4: rendering with its job, done, failed', () => {
    const base = makeRunDetail({ status: 'awaiting_review', pipelineStep: 'gate_draft' });
    expect(finalState(base)).toEqual({ kind: 'waiting' });
    const step = makeStep('final', { status: 'running', current: true });
    const rendering = { ...base, status: 'running' as const, pipelineStep: 'final' as const };
    expect(finalState({ ...rendering, timeline: [step] })).toEqual({ kind: 'rendering', jobId: 7 });
    expect(finalState({ ...rendering, status: 'failed', lastError: 'Target closed' })).toEqual({
      kind: 'failed',
      error: 'Target closed',
    });
    expect(finalState({ ...rendering, status: 'done', pipelineStep: 'done' })).toEqual({
      kind: 'done',
    });
  });
});

it('formats a clock', () => {
  expect(formatClock(0)).toBe('0:00');
  expect(formatClock(65.4)).toBe('1:05');
  expect(formatClock(61.6)).toBe('1:01'); // as the player shows it, not rounded up
});
