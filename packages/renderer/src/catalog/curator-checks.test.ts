import {
  CHECK_RATINGS,
  laterGateSeverity,
  DEFAULT_VIDEO_SETTINGS,
  DIRECTOR_PROBLEM_CODES,
  ResearchNotesSchema,
  SCRIPT_PROBLEM_CODES,
  SPEC_WARNING_CODES,
  type RenderableVideoSpec,
  type ResearchNotes,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { allFixtureSpecs, goldenRateLimiterSpec, withFormat } from '../../fixtures/index.ts';
import { LAYOUT_WARNING_CODES } from '../layout/types.ts';
import { TEXT_TOO_SMALL_ON_SCREEN } from '../layout/on-screen-text.ts';
import { TEXT_TRUNCATED } from '../layout/text-fit.ts';
import { SUBTITLE_WORD_TOO_WIDE } from '../subtitles/subtitle-checks.ts';
import { ASSET_REQUEST_CODES } from './asset-requests.ts';
import { TERM_SHOWN_LATE } from './term-checks.ts';
import { specLayoutWarnings } from '../layout/spec-layout.ts';
import { getTheme } from '../theme/index.ts';
import { curatorCodeChecks, ownerOfPath, type CuratorCheckContext } from './curator-checks.ts';
import { MAX_RECENT_PATTERN_REUSE, patternVarietyWarnings } from './variety-checks.ts';

const C = ['source-1#chunk-1'];

/** Notes with a few of the golden rate limiter's numbers (invented, like the fixture). */
function notes(): ResearchNotes {
  return ResearchNotesSchema.parse({
    mechanism: {
      summary: 'A bucket refills.',
      sourceChunkIds: C,
      steps: [{ text: 'Spend one.', sourceChunkIds: C }],
    },
    plainSummary: 'Each user gets a few tries a minute.',
    analogies: [{ analogy: 'A ticket roll.', matches: 'Tries.', breaksDown: 'No refill.' }],
    glossary: [{ term: 'token bucket', plainMeaning: 'A refilling allowance.', sourceChunkIds: C }],
    facts: [
      { id: 'fact-1', statement: 'A bucket refills.', sourceChunkIds: C, confidence: 'high' },
    ],
    numbers: [
      {
        id: 'num-1',
        value: '10,000',
        unit: 'requests per second',
        context: '<example-context>',
        sourceChunkId: C[0],
      },
      {
        id: 'num-2',
        value: '100',
        unit: 'tokens',
        context: '<example-context>',
        sourceChunkId: C[0],
      },
    ],
    tradeOffs: [],
    rejectedAlternatives: [],
    misconceptions: [],
    failureModes: [],
    hooks: [
      { situation: 'A flood of 10,000 requests a second.', sourceChunkIds: C },
      { situation: 'Each user gets 100 tokens.', sourceChunkIds: C },
    ],
    openQuestions: [],
  });
}

function context(recentPatterns: readonly string[] = []): CuratorCheckContext {
  return {
    theme: getTheme(),
    notes: notes(),
    topicTitle: 'Rate limiters',
    series: { name: 'System Design', label: 'SYSTEM DESIGN' },
    channelHandle: '@example',
    video: DEFAULT_VIDEO_SETTINGS,
    pauses: { beatGapSec: 0, landingSec: 0 },
    recent: { combos: [], patterns: recentPatterns },
  };
}

describe('the one table (CHECK_RATINGS)', () => {
  it('rates every code the plan, script, layout, spec, asset and Curator checks can raise', () => {
    const known = [
      ...SPEC_WARNING_CODES,
      ...LAYOUT_WARNING_CODES,
      ...SCRIPT_PROBLEM_CODES,
      ...DIRECTOR_PROBLEM_CODES,
      ...ASSET_REQUEST_CODES,
      TEXT_TOO_SMALL_ON_SCREEN,
      TEXT_TRUNCATED,
      SUBTITLE_WORD_TOO_WIDE,
      TERM_SHOWN_LATE,
    ];
    expect(known.filter((code) => !(code in CHECK_RATINGS))).toEqual([]);
  });

  it('rates every warning raised on any fixture spec, and the Curator rates it so', () => {
    const specs = allFixtureSpecs.flatMap((spec) => [spec, withFormat(spec, 'card')]);
    const issues = specs.flatMap((spec) =>
      curatorCodeChecks(spec, context(['versus_split'])).map((issue) => ({ spec, issue })),
    );
    expect(issues.length).toBeGreaterThan(0);
    const unrated = issues
      .filter(({ issue }) => !(issue.code in CHECK_RATINGS))
      .map(({ spec, issue }) => `${spec.meta.id} ${issue.code}`);
    expect(unrated).toEqual([]);
    const level = DEFAULT_VIDEO_SETTINGS.explanationLevel;
    for (const { issue } of issues) {
      expect(issue.severity).toBe(laterGateSeverity(issue.code, level, issue.owner));
    }
  });

  it('keeps key_element_too_small advisory and never repaired', () => {
    expect(CHECK_RATINGS['key_element_too_small']).toEqual({ repair: false, gate: 'advisory' });
  });
});

describe('curatorCodeChecks: a part of a multi-part video (meta.part)', () => {
  /** The golden rate limiter as part `index` of 2: part 1 ends on its cliffhanger. */
  function asPart(index: number | undefined, cliffhanger: boolean): RenderableVideoSpec {
    const spec = structuredClone(goldenRateLimiterSpec);
    if (index !== undefined) spec.meta.part = { index, count: 2 };
    if (cliffhanger) {
      spec.story.ending = { kind: 'cliffhanger_ending' };
      spec.story.beats.at(-1)!.device = 'cliffhanger_ending';
    }
    return spec;
  }
  const codes = (spec: RenderableVideoSpec) =>
    curatorCodeChecks(spec, context([])).map((i) => i.code);

  it('takes part 1’s cliffhanger as its ending, not as a video that never closes', () => {
    expect(codes(asPart(undefined, true))).toContain('ending_kind');
    expect(codes(asPart(1, true))).not.toContain('ending_kind');
    expect(codes(asPart(1, true))).not.toContain('cliffhanger_missing');
  });

  it('checks a part’s own edges: part 1 ends on a cliffhanger, part 2 opens with a recap', () => {
    expect(codes(asPart(1, false))).toContain('cliffhanger_missing');
    expect(codes(asPart(2, false))).toContain('recap_missing');
    expect(codes(asPart(2, false))).not.toContain('ending_kind');
  });
});

describe('curatorCodeChecks: the originality check (P1C.11)', () => {
  const references = [
    {
      slug: 'invented-reference',
      names: [
        { text: 'Zippo', kind: 'brand' as const },
        { text: 'A rate limiter, explained', kind: 'title' as const },
      ],
    },
  ];

  it('flags a reference’s names in the story, the script and the boards, each with its owner', () => {
    const spec = structuredClone(goldenRateLimiterSpec);
    spec.meta.title = 'A rate limiter explained';
    spec.script[0]!.narration = spec.script[0]!.narration.replace('your API', 'the Zippo API');
    spec.scenes[0]!.elements[0]!.props = { ...spec.scenes[0]!.elements[0]!.props, title: 'Zippo' };
    const found = curatorCodeChecks(spec, { ...context(), references })
      .filter((i) => i.code.startsWith('reference_'))
      .map((i) => [i.path, i.code, i.owner, i.severity]);
    expect(found).toEqual([
      ['$.scenes[0].elements[0].props.title', 'reference_name_reused', 'generator', 'blocking'],
      ['$.meta.title', 'reference_title_reused', 'director', 'blocking'],
      ['$.script[0].narration', 'reference_name_reused', 'scriptwriter', 'blocking'],
    ]);
  });

  it('leaves a name the run’s notes use, and runs nothing without references', () => {
    const spec = structuredClone(goldenRateLimiterSpec);
    spec.script[0]!.narration = spec.script[0]!.narration.replace('your API', 'the Zippo API');
    const withName = notes();
    withName.facts[0]!.statement = 'Zippo publishes its rate limits.';
    const issues = curatorCodeChecks(spec, { ...context(), notes: withName, references });
    expect(issues.filter((i) => i.code.startsWith('reference_'))).toEqual([]);
    expect(
      curatorCodeChecks(spec, context()).filter((i) => i.code.startsWith('reference_')),
    ).toEqual([]);
  });
});

describe('curatorCodeChecks', () => {
  it('gives each finding the owner of what its path points at', () => {
    expect(ownerOfPath('$.scenes[2].elements[0].props.title')).toBe('generator');
    expect(ownerOfPath('$.script[1].narration')).toBe('scriptwriter');
    expect(ownerOfPath('$.timing.beats[0]')).toBe('scriptwriter');
    expect(ownerOfPath('$.story.beats[0].factIds[1]')).toBe('director');
    expect(ownerOfPath('$.meta.title')).toBe('director');
  });

  it('reports text size after the camera in place of the board-scale warning', () => {
    const card = withFormat(goldenRateLimiterSpec, 'card');
    const chainLevel = specLayoutWarnings(card, getTheme()).filter(
      (w) => w.code === 'text_too_small',
    );
    expect(chainLevel.length).toBeGreaterThan(0);
    const codes = curatorCodeChecks(card, context()).map((i) => i.code);
    expect(codes).not.toContain('text_too_small');
    expect(codes).toContain('text_too_small_on_screen');
  });

  it('reports pattern reuse against recent videos past the first', () => {
    const spec: RenderableVideoSpec = goldenRateLimiterSpec;
    expect(patternVarietyWarnings(spec, ['versus_split'])).toEqual([]);
    const reused = patternVarietyWarnings(spec, ['versus_split', 'flood_then_funnel']);
    expect(MAX_RECENT_PATTERN_REUSE).toBe(1);
    expect(reused.map((w) => `${w.path} ${w.code}`)).toEqual([
      '$.scenes[6].patterns[0] pattern_recently_used',
    ]);
    expect(reused[0]?.message).toContain('already reuses versus_split');
    const issue = curatorCodeChecks(spec, context(['versus_split', 'flood_then_funnel'])).find(
      (i) => i.code === 'pattern_recently_used',
    );
    expect(issue).toMatchObject({ severity: 'advisory', owner: 'generator' });
  });
});
