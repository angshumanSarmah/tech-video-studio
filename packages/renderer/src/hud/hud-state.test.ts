import { effectiveTiming, type RenderableVideoSpec } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { rateLimiterSpec } from '../../fixtures/index.ts';
import { textWidth } from '../fonts/measure-text.ts';
import { getTheme, safeAreas } from '../theme/index.ts';
import { anchorToFrame, beatFrameSpans, secToFrame } from '../timing/frames.ts';
import {
  activeAt,
  beatHasHeadline,
  chapterSpans,
  clockValueAt,
  cuesUntil,
  formatClock,
  formatClockValue,
  headlineCues,
  stageForBeat,
  storyClockPoints,
  visibleHudParts,
} from './hud-state.ts';
import { storyClockWidth } from './hud-slots.ts';

const FPS = 30;
const spec = rateLimiterSpec;
const timing = effectiveTiming(spec);
const spans = beatFrameSpans(timing, FPS);
const span = (beatId: string) => {
  const found = spans.find((s) => s.beatId === beatId);
  if (!found) throw new Error(`no span for ${beatId}`);
  return found;
};
const end = (beatId: string) => span(beatId).from + span(beatId).durationInFrames;

function withSpec(change: (s: RenderableVideoSpec) => RenderableVideoSpec) {
  return change(structuredClone(spec));
}

describe('visibleHudParts', () => {
  it('shows every part of the fixture (chapter header forced on)', () => {
    expect(Object.values(visibleHudParts(spec)).every(Boolean)).toBe(true);
  });

  it('resolves auto chapter display from the story devices', () => {
    const auto = (devices: string[]) =>
      visibleHudParts(
        withSpec((s) => ({
          ...s,
          hud: { ...s.hud, chapterHeader: 'auto' },
          story: { ...s.story, devices },
        })),
      );
    expect(auto(['failure_before_fix'])).toMatchObject({ chapterHeader: false, stepTracker: true });
    expect(auto(['question_chapters'])).toMatchObject({ chapterHeader: true, stepTracker: false });
  });

  it('hides parts toggled off in the spec', () => {
    const parts = visibleHudParts(
      withSpec((s) => ({ ...s, hud: { ...s.hud, stepTracker: false } })),
    );
    expect(parts.stepTracker).toBe(false);
    expect(parts.chapterHeader).toBe(true);
  });

  it('hides parts with no data even when toggled on', () => {
    const parts = visibleHudParts(
      withSpec((s) => ({ ...s, story: { ...s.story, heroMetric: undefined } })),
    );
    expect(parts).toMatchObject({ heroMetric: false, storyClock: false });
  });

  it('shows the story clock without the pill', () => {
    const parts = visibleHudParts(
      withSpec((s) => ({ ...s, hud: { ...s.hud, heroMetric: false } })),
    );
    expect(parts).toMatchObject({ heroMetric: false, storyClock: true });
  });
});

describe('beatHasHeadline / stageForBeat', () => {
  const theme = getTheme();
  const areas = safeAreas(theme);

  it('reserves the headline band only on beats with a headline, sized for its lines', () => {
    const noHeadline = withSpec((s) => {
      const [hook, , empty] = s.script;
      if (hook?.headline) hook.headline.text = 'Noisy clients hurt everyone';
      if (empty) delete empty.headline;
      return s;
    });
    expect(stageForBeat(areas, theme, noHeadline, 'hook')).toEqual(areas.stagesWithHeadline[0]);
    // bucket-intro continues hook's board: one frame for the chain.
    expect(stageForBeat(areas, theme, noHeadline, 'bucket-intro')).toEqual(
      areas.stagesWithHeadline[0],
    );
    expect(stageForBeat(areas, theme, noHeadline, 'bucket-empty')).toEqual(areas.stage);
  });

  it('gives a headline that wraps the two-line band, and the stage below it', () => {
    const long = withSpec((s) => {
      const beat = s.script[0];
      if (beat?.headline) beat.headline.text = 'One noisy client can take down every user';
      return s;
    });
    expect(stageForBeat(areas, theme, long, 'hook')).toEqual(areas.stagesWithHeadline[1]);
  });

  it('gives every beat the full stage when headlines are toggled off', () => {
    const off = withSpec((s) => ({ ...s, hud: { ...s.hud, headline: false } }));
    expect(beatHasHeadline(off, 'hook')).toBe(false);
    expect(stageForBeat(areas, theme, off, 'hook')).toEqual(areas.stage);
  });
});

describe('chapterSpans', () => {
  const chapters = chapterSpans(spec, spans);

  it('spans each chapter from its first beat to its last, in order', () => {
    expect(chapters.map((c) => [c.chapterId, c.index, c.from, c.to])).toEqual([
      ['flood', 0, 0, end('hook')],
      ['bucket', 1, span('bucket-intro').from, end('bucket-empty')],
      ['payoff', 2, span('payoff').from, end('payoff')],
    ]);
  });

  it('heads a chapter with its question when it has one', () => {
    expect(chapters.map((c) => c.heading)).toEqual([
      'Why did the API crash?',
      'Token bucket',
      'Why it holds',
    ]);
  });

  it('finds the chapter at a frame', () => {
    expect(activeAt(chapters, 0)?.chapterId).toBe('flood');
    expect(activeAt(chapters, span('bucket-empty').from)?.chapterId).toBe('bucket');
    expect(activeAt(chapters, end('payoff') - 1)?.chapterId).toBe('payoff');
  });
});

describe('headlineCues', () => {
  const cues = headlineCues(spec, timing, spans, FPS);
  const words = (beatId: string) => timing.beats.find((b) => b.beatId === beatId);

  it('starts a word-anchored headline on its word and holds it to the end of the beat', () => {
    const hook = cues.find((c) => c.beatId === 'hook');
    const beat = words('hook');
    const narration = spec.script[0]?.narration ?? '';
    if (!beat) throw new Error('no timing for hook');
    expect(hook).toMatchObject({
      semantic: 'problem',
      from: anchorToFrame(
        { type: 'word_text', text: 'falls', occurrence: 1 },
        beat,
        narration,
        FPS,
      ),
      to: end('hook'),
    });
  });

  it('defaults to 0.3 s after the beat starts', () => {
    const intro = cues.find((c) => c.beatId === 'bucket-intro');
    expect(intro?.from).toBe(secToFrame((words('bucket-intro')?.startSec ?? 0) + 0.3, FPS));
  });

  it('has one cue per beat with a headline', () => {
    expect(cues.map((c) => c.beatId)).toEqual(['hook', 'bucket-intro', 'bucket-empty', 'payoff']);
  });
});

describe('cuesUntil', () => {
  const cues = headlineCues(spec, timing, spans, FPS);

  it('ends cues at the given frame and drops those starting there or later', () => {
    const payoff = cues.find((c) => c.beatId === 'payoff');
    if (!payoff) throw new Error('no payoff cue');
    const clipped = cuesUntil(cues, payoff.from + 10);
    expect(clipped.at(-1)).toEqual({ ...payoff, to: payoff.from + 10 });
    expect(cuesUntil(cues, payoff.from).map((c) => c.beatId)).not.toContain('payoff');
    expect(cuesUntil(cues, undefined)).toEqual(cues);
  });
});

describe('story clock', () => {
  const clock = spec.story.heroMetric?.storyClock;
  if (!clock) throw new Error('fixture has no story clock');
  const points = storyClockPoints(clock, timing);
  const beat = (id: string) => timing.beats.find((b) => b.beatId === id);

  it('runs from the first beat start through keyframes to the last beat end', () => {
    expect(points).toEqual([
      { sec: beat('hook')?.startSec, value: 0 },
      { sec: beat('bucket-empty')?.startSec, value: 120 },
      { sec: beat('payoff')?.endSec, value: 180 },
    ]);
  });

  it('interpolates linearly between points and holds outside them', () => {
    const [a, b] = points;
    if (!a || !b) throw new Error('expected points');
    expect(clockValueAt(points, (a.sec + b.sec) / 2)).toBeCloseTo(60);
    expect(clockValueAt(points, -1)).toBe(0);
    expect(clockValueAt(points, timing.endSec + 5)).toBe(180);
  });

  it('is linear start to end without keyframes', () => {
    const linear = storyClockPoints({ ...clock, keyframes: [] }, timing);
    expect(linear).toHaveLength(2);
    expect(clockValueAt(linear, (beat('payoff')?.endSec ?? 0) / 2)).toBeCloseTo(90);
  });
});

describe('formatClock', () => {
  it.each([
    [0, '0:00'],
    [7.9, '0:07'],
    [112, '1:52'],
    [3725, '1:02:05'],
    [-3, '0:00'],
  ])('%s s -> %s', (value, text) => {
    expect(formatClock(value)).toBe(text);
  });
});

describe("formatClockValue (by the clock's unit)", () => {
  const time = { from: 'ORDER', to: 'DOORBELL', startValue: 0, endValue: 112, keyframes: [] };
  const count = {
    from: '256 byte values',
    to: '32,000 entries',
    startValue: 256,
    endValue: 32000,
    keyframes: [],
  };

  it('draws story seconds as a clock', () => {
    expect(formatClockValue(time, 112, 'en-US')).toBe('1:52');
    expect(formatClockValue({ ...time, unit: 'sec' }, 3725, 'en-US')).toBe('1:02:05');
  });

  it('draws a count as a whole number grouped for the locale, never as a time', () => {
    expect(formatClockValue(count, 256, 'en-US')).toBe('256');
    expect(formatClockValue(count, 31999.6, 'en-US')).toBe('32,000');
    expect(formatClockValue({ ...time, unit: 'count' }, 100000, 'en-IN')).toBe('1,00,000');
  });

  it("widens the clock's slot share to its widest count, not to a time", () => {
    const theme = getTheme();
    expect(storyClockWidth(theme, count)).toBe(
      textWidth(theme, 'hud', '256 byte values → 32,000 entries · 32,000'),
    );
  });
});
