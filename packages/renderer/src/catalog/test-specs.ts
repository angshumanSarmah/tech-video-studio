import { estimateBeatTimings } from '@explainer-studio/shared';
import bracketOverParts from '../../fixtures/eval/bracket-over-parts.json';
import rateLimiterJson from '../../fixtures/rate-limiter.json';

type Json = Record<string, unknown>;
type EventJson = { action: string; targets: string[]; [key: string]: unknown };
type SpecJson = Json & { scenes: { elements?: Json[]; patterns?: Json[]; events?: EventJson[] }[] };

/**
 * A fresh copy of the rate-limiter fixture, which passes the registry checks (its payoff beat uses
 * the `flood_then_funnel` pattern). Tests mutate the copy.
 */
export function fixtureSpec(): SpecJson {
  const copy: unknown = structuredClone(rateLimiterJson);
  return copy as SpecJson;
}

/**
 * reliability-2 run 8's `beat_mask` board (spec v6) with its narration, headline and tags (source
 * line dropped), as the rate-limiter fixture's third beat (`bucket-empty`, a new board): a
 * "CAN LOOK" `bracket` over slots p1-p3, the first row of a two-row `slot_grid`, which the layout
 * drew under the whole grid. `parts` replaces the bracket's parts.
 */
export function bracketOverPartsSpec(parts?: readonly string[]): SpecJson {
  const spec = fixtureSpec();
  const mask = structuredClone(bracketOverParts.mask) as Json & { elements: Json[] };
  if (parts) {
    const bracket = mask.elements.find((e) => e.id === 'can_look') as Json & { props: Json };
    bracket.props = { ...bracket.props, parts: [...parts] };
  }
  spec.scenes[2] = { ...mask, beatId: 'bucket-empty' } as SpecJson['scenes'][number];
  const script = spec.script as Json[];
  script[2] = { ...script[2], ...structuredClone(bracketOverParts.script) };
  delete script[2]?.source;
  return spec;
}

/**
 * Sets `spec.timing` to the estimated timing with `holdSec` more silence after `beatId`'s
 * narration (as a landing hold leaves it): every later beat starts `holdSec` later. Mutates `spec`.
 */
export function withHoldAfter(spec: SpecJson, beatId: string, holdSec: number): SpecJson {
  const script = spec.script as { beatId: string; narration: string }[];
  const beats = estimateBeatTimings(script.map((s) => ({ ...s, tags: [], statCards: [] })));
  const holdFrom = beats.findIndex((b) => b.beatId === beatId) + 1;
  const shift = (sec: number, i: number) => (i >= holdFrom ? sec + holdSec : sec);
  const timed = beats.map((beat, i) => ({
    ...beat,
    startSec: shift(beat.startSec, i),
    endSec: shift(beat.endSec, i),
    words: beat.words.map((w) => ({
      ...w,
      startSec: shift(w.startSec, i),
      endSec: shift(w.endSec, i),
    })),
  }));
  const lastEnd = timed.at(-1)?.endSec ?? 0;
  spec.timing = {
    audioFile: 'runs/1/narration.wav',
    beats: timed,
    events: [],
    endSec: lastEnd + 0.5,
  };
  return spec;
}
