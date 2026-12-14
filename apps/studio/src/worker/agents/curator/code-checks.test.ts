import { curatorCodeChecks, type CuratorCheckContext } from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  DEFAULT_VIDEO_SETTINGS,
  type RenderableVideoSpec,
  type CodeIssue,
} from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { FIXTURE_WORDS_PER_SEC, fixtureTopic, type FixtureTopicId } from '../fixture-topics.ts';
import { fixtureGeneratedSpec, recordedNotes } from '../generator/testing.ts';

/**
 * The Curator's code checks (P1C.8 step 1-3) on the two recorded fixture topics: the recorded
 * plan, script and boards, timed with the committed Kokoro timing at the default pauses, as the
 * re-timed spec after the Generator. Each finding here is a real one in the recordings.
 */

const SERIES = {
  'rate-limiter': { name: 'System Design', label: 'SYSTEM DESIGN' },
  tokenizer: { name: 'AI', label: 'AI' },
} as const;

function context(topic: FixtureTopicId): CuratorCheckContext {
  return {
    theme: getTheme(),
    notes: recordedNotes(topic),
    topicTitle: fixtureTopic(topic).topic.title,
    series: SERIES[topic],
    channelHandle: null,
    // The pace the recordings were made at (`fixtureRunSettings`).
    video: { ...DEFAULT_VIDEO_SETTINGS, wordsPerSec: FIXTURE_WORDS_PER_SEC },
    pauses: { beatGapSec: 0, landingSec: 0 },
    recent: { combos: [], patterns: [] },
  };
}

const summary = (issues: readonly CodeIssue[]) =>
  issues.map((i) => `${i.severity} ${i.owner} ${i.path} ${i.code}`);

const checks = (topic: FixtureTopicId, spec: RenderableVideoSpec = fixtureGeneratedSpec(topic)) =>
  curatorCodeChecks(spec, context(topic));

describe('curatorCodeChecks on the recorded topics', () => {
  it('rate limiter: beat1 and beat7 run well over their planned seconds', () => {
    const issues = checks('rate-limiter');
    const blocking = issues.filter((i) => i.severity === 'blocking');
    expect(summary(blocking)).toEqual([
      'blocking scriptwriter $.script[0].narration beat_over_target',
      'blocking scriptwriter $.script[6].narration beat_over_target',
    ]);
    expect(blocking[0]?.message).toContain('runs 10.8 s against its planned 8 s (135%');
    expect(blocking[1]?.message).toContain('runs 15.2 s against its planned 12 s (127%');
  });

  // The beginner guardrails of the simpler-beginner plan, step (e): six of its tags draw a word
  // the beat's narration never says, and its ending card names a term no beat introduces. Both
  // are advisory; the Curator asks the Scriptwriter for the tags once, in round 1.
  it('rate limiter: the tags it never speaks and the term its ending card leaves unexplained', () => {
    const advisory = checks('rate-limiter').filter((i) => i.severity === 'advisory');
    expect(summary(advisory)).toEqual([
      'advisory director $.story.ending.specCard.lines[2] ending_term_not_introduced',
      'advisory scriptwriter $.script[0].tags[1] tag_not_spoken',
      'advisory scriptwriter $.script[3].tags[0] tag_not_spoken',
      'advisory scriptwriter $.script[5].tags[0] tag_not_spoken',
      'advisory scriptwriter $.script[6].tags[1] tag_not_spoken',
      'advisory scriptwriter $.script[7].tags[0] tag_not_spoken',
      'advisory scriptwriter $.script[7].tags[1] tag_not_spoken',
    ]);
  });

  it('tokenizer: two focus-coloured elements off the focus, and the video runs long', () => {
    // Every new term has a concept headline ("Token = ...", "Vocabulary = ...",
    // "Pre-tokenization = ..."), which shows it from the beat's start: none is shown late.
    expect(summary(checks('tokenizer'))).toEqual([
      'advisory generator $.scenes[4].elements[4] focus_colour_off_focus',
      'advisory generator $.scenes[5].elements[4] focus_colour_off_focus',
      // Step (e): three tags draw a word their beat's narration never says.
      'advisory scriptwriter $.script[1].tags[0] tag_not_spoken',
      'advisory scriptwriter $.script[4].tags[0] tag_not_spoken',
      'advisory scriptwriter $.script[4].tags[1] tag_not_spoken',
      'advisory scriptwriter $.script video_over_target',
    ]);
  });
});

describe('curatorCodeChecks on seeded rate limiter faults', () => {
  function seeded(change: (spec: RenderableVideoSpec) => void): RenderableVideoSpec {
    const spec = structuredClone(fixtureGeneratedSpec('rate-limiter'));
    change(spec);
    return spec;
  }

  const beat = (spec: RenderableVideoSpec, id: string) => {
    const found = spec.script.find((s) => s.beatId === id);
    if (!found) throw new Error(`no beat ${id}`);
    return found;
  };

  it("hook_number_repeated: beat7 says the hook's thirty-one percent again (advisory)", () => {
    const spec = seeded((s) => {
      // An earlier recording's last line; untimed, as the narration no longer matches the audio.
      delete s.timing;
      const fail = beat(s, 'beat7');
      fail.narration = fail.narration.replace(
        'Checkouts started failing.',
        'Thirty-one percent of checkouts failed.',
      );
    });
    // Advisory at G3 and G4: a hook number said again is usually a deliberate callback.
    expect(summary(checks('rate-limiter', spec))).toContain(
      'advisory scriptwriter $.script[6].narration hook_number_repeated',
    );
  });

  it('source_missing_on_screen: beat5 shows the measured round trips without its source', () => {
    const spec = seeded((s) => {
      delete beat(s, 'beat5').source;
      // Not an example beat (an example gets the EXAMPLE stamp and needs no source).
      const story = s.story.beats.find((b) => b.id === 'beat5');
      if (story) story.exampleNumbers = false;
    });
    expect(summary(checks('rate-limiter', spec))).toContain(
      'blocking scriptwriter $.script[4].source source_missing_on_screen',
    );
  });

  it('ok_element_rejected: a store drawn ok that the beat rejects', () => {
    const spec = seeded((s) => {
      const store = s.scenes[5]?.elements.find((e) => e.id === 'check_card');
      if (store) store.props.semantic = 'ok';
    });
    expect(summary(checks('rate-limiter', spec))).toContain(
      'advisory generator $.scenes[5].events[7] ok_element_rejected',
    );
  });

  it('validation errors block, and nothing else runs on an invalid spec', () => {
    const spec = seeded((s) => {
      const first = s.scenes[0]?.events[0];
      if (first) first.at = { type: 'word', index: 999 };
    });
    expect(summary(checks('rate-limiter', spec))).toEqual([
      'blocking generator $.scenes[0].events[0].at anchor_out_of_range',
    ]);
  });
});

describe('term_shown_late on the rate limiter\'s beat3 ("Shared store")', () => {
  const late = (issues: readonly CodeIssue[]) =>
    summary(issues.filter((i) => i.code === 'term_shown_late' && i.path.includes('[2]')));

  /** The recorded spec with beat3's concept headline no longer defining the term. */
  function withoutDefinition() {
    const spec = structuredClone(fixtureGeneratedSpec('rate-limiter'));
    spec.script[2]!.headline = { text: 'One bucket for every node', semantic: 'concept' };
    return spec;
  }

  it("passes as recorded: the headline defines it, and the tag enters on the term's words", () => {
    expect(late(checks('rate-limiter'))).toEqual([]);
    expect(late(checks('rate-limiter', withoutDefinition()))).toEqual([]);
  });

  it('counts a concept headline "X = plain meaning" as showing X from the start', () => {
    const spec = structuredClone(fixtureGeneratedSpec('rate-limiter'));
    const beat3 = spec.scenes[2]!;
    beat3.elements = beat3.elements.filter((e) => e.id !== 'shared_tag');
    beat3.events = beat3.events.filter((e) => !e.targets.includes('shared_tag'));
    expect(late(checks('rate-limiter', spec))).toEqual([]);
  });

  it('flags the tag when it enters after the narration names the term (Generator)', () => {
    const spec = withoutDefinition();
    const beat3 = spec.scenes[2]!;
    const enter = beat3.events.find(
      (e) => e.action === 'enter' && e.targets.includes('shared_tag'),
    );
    enter!.at = { type: 'word', index: 34 };
    const issues = checks('rate-limiter', spec);
    expect(late(issues)).toEqual(['blocking generator $.scenes[2].elements[4] term_shown_late']);
    expect(
      issues.find((i) => i.code === 'term_shown_late' && i.path.includes('scenes'))?.message,
    ).toContain('enters only on word 34');
  });

  it('flags a beat whose board never names the term (Scriptwriter); advisory past beginner', () => {
    const spec = withoutDefinition();
    const beat3 = spec.scenes[2]!;
    beat3.elements = beat3.elements.filter((e) => e.id !== 'shared_tag');
    beat3.events = beat3.events.filter((e) => !e.targets.includes('shared_tag'));
    expect(late(checks('rate-limiter', spec))).toEqual([
      'blocking scriptwriter $.script[2].tags term_shown_late',
    ]);
    const intermediate = curatorCodeChecks(spec, {
      ...context('rate-limiter'),
      video: { ...context('rate-limiter').video, explanationLevel: 'intermediate' },
    });
    expect(late(intermediate)).toEqual(['advisory scriptwriter $.script[2].tags term_shown_late']);
  });
});
