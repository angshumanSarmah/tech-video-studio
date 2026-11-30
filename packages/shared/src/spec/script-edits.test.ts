import { describe, expect, it } from 'vitest';
import type { BeatScript } from './script.ts';
import { applyScriptEdits, changedScriptEdits } from './script-edits.ts';

const beat = (beatId: string, extra: Partial<BeatScript> = {}): BeatScript => ({
  beatId,
  narration: `Narration of ${beatId}.`,
  tags: [],
  statCards: [],
  ...extra,
});

const spec = {
  meta: { title: '<example-title>' },
  script: [
    beat('b1', { headline: { text: 'Old headline', semantic: 'concept' }, tags: [' Paris', 'x'] }),
    beat('b2'),
  ],
};

describe('changedScriptEdits', () => {
  it('keeps only fields that differ, narration and headline trimmed', () => {
    expect(
      changedScriptEdits(spec.script, {
        b1: {
          narration: '  Narration of b1.  ',
          headline: ' New headline ',
          tags: [' Paris', 'x'],
        },
        b2: { narration: ' Said again. ' },
      }),
    ).toEqual({ b1: { headline: 'New headline' }, b2: { narration: 'Said again.' } });
  });

  it('ignores empty text, a headline the beat lacks and unknown beats', () => {
    expect(
      changedScriptEdits(spec.script, {
        b1: { narration: '   ', headline: '' },
        b2: { headline: 'A new one' },
        b9: { narration: 'Elsewhere.' },
      }),
    ).toEqual({});
  });

  it('keeps tags as typed, edge spaces included, and drops blank ones', () => {
    expect(changedScriptEdits(spec.script, { b1: { tags: ['Paris', ' ', 'x'] } })).toEqual({
      b1: { tags: ['Paris', 'x'] },
    });
    expect(changedScriptEdits(spec.script, { b1: { tags: [] } })).toEqual({ b1: { tags: [] } });
  });
});

describe('applyScriptEdits', () => {
  it('changes only the edited fields of the edited beats', () => {
    const edited = applyScriptEdits(spec, {
      b1: { headline: 'New headline', tags: ['Paris'] },
      b2: { narration: 'Said again.' },
    });
    expect(edited.meta).toBe(spec.meta);
    expect(edited.script[0]).toEqual({
      ...spec.script[0],
      headline: { text: 'New headline', semantic: 'concept' },
      tags: ['Paris'],
    });
    expect(edited.script[1]).toEqual({ ...spec.script[1], narration: 'Said again.' });
  });

  it('returns the spec itself when nothing changes', () => {
    expect(applyScriptEdits(spec, { b2: { narration: 'Narration of b2.' } })).toBe(spec);
  });
});
