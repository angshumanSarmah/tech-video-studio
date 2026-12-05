import { curatorCodeChecks } from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  curatorIssueProblems,
  DEFAULT_VIDEO_SETTINGS,
  type CuratorIssue,
  type ReviewPass,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { FIXTURE_WORDS_PER_SEC, fixtureTopic, type FixtureTopicId } from '../fixture-topics.ts';
import { fixtureGeneratedSpec, recordedNotes } from '../generator/testing.ts';
import { boardLines, curatorUserMessage, partLine, reviewBeatTexts } from './input.ts';

const SERIES = {
  'rate-limiter': { name: 'System Design', label: 'SYSTEM DESIGN' },
  tokenizer: { name: 'AI', label: 'AI' },
} as const;

type Round = Parameters<typeof curatorUserMessage>[0]['round'];

function message(topic: FixtureTopicId, round?: Round, pass: ReviewPass = 'claims') {
  const spec = fixtureGeneratedSpec(topic);
  const notes = recordedNotes(topic);
  const video = { ...DEFAULT_VIDEO_SETTINGS, wordsPerSec: FIXTURE_WORDS_PER_SEC };
  const codeIssues = curatorCodeChecks(spec, {
    theme: getTheme(),
    notes,
    topicTitle: fixtureTopic(topic).topic.title,
    series: SERIES[topic],
    channelHandle: null,
    video,
    pauses: { beatGapSec: 0, landingSec: 0 },
    recent: { combos: [], patterns: [] },
  });
  return curatorUserMessage({
    spec,
    notes,
    level: video.explanationLevel,
    codeIssues,
    pass,
    ...(round ? { round } : {}),
  });
}

describe('curatorUserMessage', () => {
  it.each(['rate-limiter', 'tokenizer'] as const)('%s: what PASS claims reads', async (topic) => {
    await expect(message(topic)).toMatchFileSnapshot(`./__snapshots__/${topic}.message.txt`);
  });

  it('gives both passes the same message up to the pass, so the second call hits the cache', () => {
    const claims = message('rate-limiter');
    const story = message('rate-limiter', undefined, 'story');
    const at = claims.indexOf('## PASS claims');
    expect(at).toBeGreaterThan(0);
    expect(story.slice(0, at)).toBe(claims.slice(0, at));
    expect(story.slice(at)).toContain('## PASS story');
    expect(story).toContain('"previous"');
    expect(claims).toContain('"verdict"');
  });

  it('describes a board in words a quote can be checked against', () => {
    const text = message('rate-limiter');
    expect(text).toContain(
      '- latency · counter_transition · unit "ms" · label "round trip per request" · from 0.4 · to 2.1',
    );
    expect(text).toContain('enter on 18 "zero"');
    expect(text).toContain('focus: trip from the start → latency on 18 "zero"');
    // "forty times its contracted rate": the only research number with that value is a count.
    expect(text).toContain('- narration "forty" → num-18 (40 instances)');
    expect(text).toContain(
      '- board node_a subtitle "one of 24 nodes" → num-3 (24 gateway nodes) or num-4 (24 times its limit)',
    );
    expect(text).toContain('- beat_over_target (blocking, scriptwriter)');
    expect(text).not.toContain('source-1#chunk');
    expect(text).not.toContain('PREVIOUS ISSUES');
  });

  it('adds the earlier issues and the changed beats in a second round', () => {
    const issue: CuratorIssue = {
      beatId: 'beat5',
      category: 'number_wrong_meaning',
      severity: 'blocking',
      owner: 'generator',
      fields: ['board'],
      evidence: [
        { kind: 'label', elementId: 'latency', quote: 'round trip per request' },
        { kind: 'number', id: 'num-6' },
      ],
      problem: '<example-problem>',
      fix: '<example-fix>',
    };
    const text = message('rate-limiter', {
      previous: [{ id: 'issue-1', issue }],
      changedBeatIds: ['beat5'],
    });
    expect(text).toContain('BEAT beat5 (5 of 8) · chapter');
    expect(text).toMatch(/BEAT beat5 .*· CHANGED since the last review/);
    expect(text).not.toMatch(/BEAT beat4 .*CHANGED/);
    expect(text).toContain(
      '- issue-1 · beat5 · number_wrong_meaning · blocking · generator: <example-problem> ' +
        'Evidence: label latency "round trip per request"; number num-6. Fix asked: <example-fix>',
    );
    expect(text.indexOf('## CHANGED BEATS')).toBeLessThan(text.indexOf('## PASS claims'));
  });
});

describe('curatorUserMessage: a part of a multi-part video', () => {
  it('says how the part opens and ends, only for a part', () => {
    expect(partLine({ index: 1, count: 2 })).toBe(
      'part: 1 of 2, each its own video · it opens the topic and ends on a cliffhanger into ' +
        'part 2 (no spec card; it does not close the topic)',
    );
    expect(partLine({ index: 2, count: 2 })).toBe(
      'part: 2 of 2, each its own video · it opens with a recap of part 1 and closes the topic ' +
        'with the ending',
    );
    expect(message('tokenizer')).not.toContain('\npart: ');
  });
});

describe('reviewBeatTexts', () => {
  it('lets a quote of anything the message shows verify', () => {
    const spec = fixtureGeneratedSpec('rate-limiter');
    const beats = reviewBeatTexts(spec);
    const review = {
      issues: [
        {
          beatId: 'beat5',
          category: 'number_wrong_meaning',
          severity: 'blocking',
          owner: 'generator',
          fields: ['board'],
          evidence: [
            { kind: 'label', elementId: 'latency', quote: '2.1' },
            { kind: 'label', elementId: 'slow-tag', quote: 'slow store' },
            { kind: 'number', id: 'num-6' },
            {
              kind: 'narration',
              quote: 'Say the median round trip ... zero point four milliseconds',
            },
            { kind: 'source', quote: 'A field guide to token-bucket rate limiting' },
          ],
          problem: '<example-problem>',
          fix: '<example-fix>',
        },
        {
          beatId: 'beat4',
          category: 'visual_distracts',
          severity: 'advisory',
          owner: 'generator',
          fields: ['board'],
          evidence: [{ kind: 'label', elementId: 'store_node', quote: 'IN-MEMORY STORE' }],
          problem: '<example-problem>',
          fix: '<example-fix>',
        },
      ],
    };
    expect(curatorIssueProblems(review, { beats, notes: recordedNotes('rate-limiter') })).toEqual(
      [],
    );
  });
});

describe('reviewBeatTexts: the drawn values PASS claims must list', () => {
  it("lists each value a beat adds, a counter's start and end apart", () => {
    const beats = reviewBeatTexts(fixtureGeneratedSpec('rate-limiter'));
    const values = Object.fromEntries(
      beats.map((b) => [
        b.beatId,
        (b.drawnValues ?? []).map((v) => `${v.elementId} ${v.key} ${v.value}`),
      ]),
    );
    expect(values.beat2).toEqual(['bucket from 100', 'bucket to 99', 'refill value 10']);
    expect(values.beat3).toEqual(['gw_nodes title 24', 'limit_24 value 24']);
    expect(values.beat4).toEqual(['node_a subtitle 24', 'node_b subtitle 24']);
    expect(values.beat5).toEqual(['latency from 0.4', 'latency to 2.1']);
    // Instance numbers count too ("CHECKOUT 1"); the review marks them no_claim.
    expect(values.beat7).toEqual(['inst_a title 1', 'inst_b title 2']);
    // Source lines (and their dates) are attribution, not values.
    expect(values.beat1).toEqual(['fail-stat value 31']);
  });

  it('lists them in PASS claims with what each is read with, and not in PASS story', () => {
    const claims = message('rate-limiter');
    expect(claims).toContain('- beat2 bucket to "99" · read with: unit "tokens", label "capacity"');
    expect(message('rate-limiter', undefined, 'story')).not.toContain('## DRAWN VALUES');
  });
});

/** reliability-2 run 8's `beat_mask`: the bracket over p1-p3 was read as spanning the grid. */
describe('boardLines: a bracket over some parts', () => {
  const board = (brace: 'above' | 'whole') =>
    boardLines({
      beatId: 'beat_mask',
      layoutMode: 'grid',
      focus: [],
      items: [
        {
          id: 'can_look',
          kind: 'element',
          type: 'bracket',
          added: true,
          texts: [{ key: 'label', value: 'CAN LOOK' }],
          numbers: [],
          colours: [],
          icons: [],
          refs: [
            {
              key: 'targets[0]',
              id: 'word_slots',
              name: 'slot_grid "WORD POSITIONS"',
              parts: ['p1', 'p2', 'p3'],
              brace,
            },
          ],
          anchors: [],
          inner: [],
          events: [],
          end: { present: true, held: [], highlighted: false },
        },
      ],
    }).join('\n');

  it('names the parts and where the brace is drawn', () => {
    expect(board('above')).toContain(
      'targets[0] word_slots (slot_grid "WORD POSITIONS", only parts p1, p2, p3, brace drawn above them)',
    );
    expect(board('whole')).toContain(
      'only parts p1, p2, p3, but its brace is drawn across the whole element)',
    );
  });
});
