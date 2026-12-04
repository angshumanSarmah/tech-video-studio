import { effectiveTiming, validateVideoSpec, type VideoSpec } from '@explainer-studio/shared';
import { DEFAULT_REGISTRIES } from '@explainer-studio/renderer/catalog';
import { goldenFixtures } from '@explainer-studio/renderer/fixtures';
import { describe, expect, it } from 'vitest';
import { specProbes, type LatestSpec } from './collect.ts';

/**
 * The U8 probes on whatever spec a run stopped with: a run can stop before it has a spec, with
 * one from before the Generator (no `scenes`) or TTS (no `timing`), or with one that does not
 * validate. Each is a reason, never a crash (reliability-1's report died on the first).
 */

const golden = goldenFixtures[0]!.spec;

function timed(): VideoSpec {
  const { beats, endSec } = effectiveTiming(golden);
  const result = validateVideoSpec({
    ...golden,
    timing: { audioFile: 'runs/1/audio/narration.wav', beats, endSec },
  });
  if (!result.spec) throw new Error(JSON.stringify(result.errors));
  return result.spec;
}

/** The spec with those optional layers left out, as an earlier stage saved it. */
function without(spec: VideoSpec, ...layers: ('script' | 'scenes' | 'timing')[]): VideoSpec {
  const copy: VideoSpec = { ...spec };
  for (const layer of layers) delete copy[layer];
  return copy;
}

const at = (spec: VideoSpec, version = 2): LatestSpec => ({ kind: 'spec', spec, version });

describe('specProbes', () => {
  it('measures a spec with script, boards and timing', () => {
    const measured = specProbes(at(timed(), 5), DEFAULT_REGISTRIES);
    expect(measured.gap).toBeNull();
    expect(measured.probes?.specVersion).toBe(5);
    expect(measured.probes?.fill.length).toBe(golden.story.beats.length);
  });

  it('gives the reason for a run with no spec, or one that cannot be read', () => {
    expect(specProbes(undefined, DEFAULT_REGISTRIES)).toEqual({ probes: null, gap: 'no spec yet' });
    expect(
      specProbes(
        { kind: 'unreadable', version: 3, reason: 'spec v3 does not validate' },
        DEFAULT_REGISTRIES,
      ),
    ).toEqual({ probes: null, gap: 'spec v3 does not validate' });
  });

  it('gives the reason for a spec from before the Generator or TTS', () => {
    const noBoards = without(timed(), 'scenes');
    const noTiming = without(timed(), 'timing');
    const planOnly = without(timed(), 'script', 'scenes', 'timing');
    expect(specProbes(at(noBoards), DEFAULT_REGISTRIES)).toEqual({
      probes: null,
      gap: 'spec v2: no boards yet',
    });
    expect(specProbes(at({ ...timed(), scenes: [] }), DEFAULT_REGISTRIES).gap).toBe(
      'spec v2: no boards yet',
    );
    expect(specProbes(at(noTiming), DEFAULT_REGISTRIES).gap).toBe('spec v2: no timing yet');
    expect(specProbes(at(planOnly), DEFAULT_REGISTRIES).gap).toBe('spec v2: no script yet');
  });
});
