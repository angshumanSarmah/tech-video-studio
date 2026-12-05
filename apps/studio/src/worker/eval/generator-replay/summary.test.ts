import { getTheme } from '@explainer-studio/renderer/theme';
import { describe, expect, it } from 'vitest';
import { recordedCodes } from './context.ts';
import type { ReplayedAnswer, ReplayedBeatStep, UnparsedAnswer } from './replay.ts';
import { answerLine, beatStepLine, runLine, summarizeRuns } from './summary.ts';
import { extraHeightTheme, firstClearing, hudNeeded, range, whatIfThemes } from './what-ifs.ts';

function answer(over: Partial<ReplayedAnswer>): ReplayedAnswer {
  return {
    call: 1,
    run: 1,
    beat: 'b1',
    beatIndex: 0,
    attempt: 0,
    approx: false,
    depth: 0,
    recorded: [],
    replay: [],
    replayMatches: true,
    messages: [],
    metrics: { invalid: [] },
    variants: { base: [] },
    layoutCodes: [],
    extraH: null,
    gutter: null,
    head2: null,
    fresh: null,
    ...over,
  };
}

const unparsed: UnparsedAnswer = {
  call: 9,
  run: 2,
  beat: 'b1',
  attempt: 0,
  recorded: ['json_syntax'],
  unparsed: true,
};

describe('generator replay summary', () => {
  it('counts answers, last answers per beat, mismatches and what-ifs per run', () => {
    const entries = [
      answer({
        call: 1,
        beat: 'b1',
        replay: ['overlap'],
        recorded: ['overlap'],
        variants: { base: ['overlap'], allBands: [] },
      }),
      answer({ call: 2, beat: 'b1', attempt: 1, variants: { base: [], allBands: [] } }),
      answer({
        call: 3,
        beat: 'b2',
        replay: ['text_too_small'],
        replayMatches: false,
        variants: { base: ['text_too_small'], allBands: ['text_too_small'] },
      }),
      unparsed,
    ];
    const [one, two] = summarizeRuns(entries);
    expect(one).toEqual({
      run: 1,
      answers: 3,
      passed: 1,
      failed: 2,
      unparsed: 0,
      mismatched: 1,
      beatsPassing: 1,
      beats: 2,
      whatIfs: { allBands: { passed: 2, failed: 1 } },
      steps: {},
    });
    expect(two).toMatchObject({ run: 2, answers: 1, unparsed: 1, beats: 1, beatsPassing: 0 });
    expect(runLine(one!)).toBe(
      'Run 1: 1/3 answers pass, 2 fail; 1/2 beats pass on their last answer; 1 differ from the record; what-ifs: allBands 2/3',
    );
  });

  it('counts beat steps by how they end, layout fallbacks included', () => {
    const step = (outcome: ReplayedBeatStep['outcome'], extra: Partial<ReplayedBeatStep> = {}) => ({
      run: 1,
      step: 7,
      beat: 'b3',
      answers: 3,
      outcome,
      codes: outcome === 'passed' ? [] : ['text_too_small'],
      carried: [],
      ...extra,
    });
    const steps = [
      step('passed'),
      step('split', { carried: ['own', 'link'] }),
      step('kept_best', { keptCall: 52 }),
    ];
    const [one] = summarizeRuns([answer({})], steps);
    expect(one?.steps).toEqual({ passed: 1, split: 1, kept_best: 1 });
    expect(runLine(one!)).toMatch(/; beat steps: 1 passed, 1 split, 1 kept_best$/);
    expect(beatStepLine(steps[1]!)).toBe(
      '↳ run 1 · step 7 · b3: split (text_too_small); carried: own, link',
    );
    expect(beatStepLine(steps[2]!)).toBe(
      '↳ run 1 · step 7 · b3: kept_best (text_too_small); kept call 52',
    );
  });

  it('writes one line per answer', () => {
    expect(answerLine(answer({ call: 4, beat: 'b3', attempt: 2 }))).toBe(
      '✓ run 1 · call 4 · b3 · attempt 2',
    );
    expect(
      answerLine(answer({ replay: ['overlap', 'overlap'], replayMatches: false, head2: [] })),
    ).toBe('✗ run 1 · call 1 · b1 · attempt 0: overlap (recorded: none)  [head2 ✓]');
    expect(answerLine(unparsed)).toBe(
      '? run 2 · call 9 · b1 · attempt 0: unreadable answer or context',
    );
  });

  it('reads the recorded blocking codes, leaving out soft ones', () => {
    expect(
      recordedCodes('Invalid output: 3 issue(s) [overlap, ~unknown_asset, avoid_zone]'),
    ).toEqual(['avoid_zone', 'overlap']);
    expect(recordedCodes(null)).toEqual([]);
  });
});

describe('generator replay what-ifs', () => {
  const base = getTheme();

  it('gives each theme what-if its own id and only patches safe-area bands', () => {
    const themes = whatIfThemes(base);
    expect(new Set(Object.values(themes).map((t) => t.id)).size).toBe(4);
    expect(themes.allBandsGutter48.safeArea.gutter).toBe(48);
    expect(themes.hudTight.safeArea.subtitleBand).toBe(base.safeArea.subtitleBand);
    expect(themes.hudTight.safeArea.hudBand).toBe(hudNeeded(base) + base.space.sm);
  });

  it('takes extra height from the subtitle band first (down to 20 px), then the HUD band', () => {
    const t = extraHeightTheme(base, 100);
    const give = base.safeArea.subtitleBand - 20;
    expect(t.safeArea.subtitleBand).toBe(20);
    expect(t.safeArea.hudBand).toBe(base.safeArea.hudBand - (100 - give));
    expect(extraHeightTheme(base, 10).safeArea.subtitleBand).toBe(base.safeArea.subtitleBand - 10);
  });

  it('finds the first clearing step, or null', () => {
    expect(range(72, 0, -8).slice(0, 3)).toEqual([72, 64, 56]);
    expect(range(0, 20, 10)).toEqual([0, 10, 20]);
    expect(firstClearing([0, 10, 20], (v) => v >= 10)).toBe(10);
    expect(firstClearing([0, 10], () => false)).toBeNull();
  });
});
