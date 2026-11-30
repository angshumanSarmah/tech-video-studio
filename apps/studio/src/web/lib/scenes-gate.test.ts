import { describe, expect, it } from 'vitest';
import { makeScenesGate, makeScenesSpec } from '#web/testing.ts';
import {
  beatOfIssuePath,
  choiceFields,
  evidenceLine,
  issuesByBeat,
  outcomeLines,
  regenerateLine,
  sceneBeats,
  shownTag,
  suggestedChoice,
  videoBadges,
} from './scenes-gate.ts';

describe('sceneBeats', () => {
  it('lists every beat in story order with its script, still and badge counts', () => {
    const gate = makeScenesGate();
    const beats = sceneBeats(makeScenesSpec(), gate);
    expect(beats.map((b) => b.beatId)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(beats[1]).toMatchObject({
      chapterTitle: 'The wait',
      stillPath: 'runs/1/stills/b2.png',
      counts: { blocking: 1, advisory: 1 },
    });
    expect(beats[1]!.script?.tags).toEqual([' Paris', 'worker']);
    expect(beats[3]).toMatchObject({ stillPath: null, counts: { blocking: 0, advisory: 0 } });
    expect(videoBadges(gate.badges).map((b) => b.code)).toEqual(['video_over_target']);
  });
});

describe('issues by beat', () => {
  const spec = makeScenesSpec();

  it('reads the beat from a script, scene or story path', () => {
    expect(beatOfIssuePath(spec, '$.script[1].narration')).toBe('b2');
    expect(beatOfIssuePath(spec, '$.scenes[2].events[0].at')).toBe('b3');
    expect(beatOfIssuePath(spec, '$.story.beats[3].intent')).toBe('b4');
    expect(beatOfIssuePath(spec, '$.meta.title')).toBeNull();
    expect(beatOfIssuePath(spec, '$.scenes[9]')).toBeNull();
  });

  it('groups findings, the rest under null', () => {
    const issues = [
      { path: '$.scenes[1].events[0].at', code: 'anchor_word_removed', message: 'Moved.' },
      { path: '$.meta', message: 'Video-wide.' },
    ];
    const grouped = issuesByBeat(spec, issues);
    expect(grouped.get('b2')).toEqual([issues[0]]);
    expect(grouped.get(null)).toEqual([issues[1]]);
  });
});

describe('badge text', () => {
  it('writes each evidence kind with what it quotes or cites', () => {
    expect(evidenceLine({ kind: 'label', elementId: 'tag-1', quote: 'worker' })).toBe(
      'label on tag-1: “worker”',
    );
    expect(evidenceLine({ kind: 'narration', quote: 'one thing' })).toBe('narration: “one thing”');
    expect(evidenceLine({ kind: 'stat_card', quote: '30 s' })).toBe('stat card: “30 s”');
    expect(evidenceLine({ kind: 'number', id: 'num-1' })).toBe('num-1');
    expect(evidenceLine({ kind: 'fact', id: 'fact-2' })).toBe('fact-2');
    expect(evidenceLine({ kind: 'fact', id: 'fact-2', quote: 'waits' })).toBe('fact-2: “waits”');
  });

  it('shows a tag’s edge spaces as the board does', () => {
    expect(shownTag(' Paris')).toBe('␣Paris');
    expect(shownTag('a b ')).toBe('a b␣');
    expect(shownTag('worker')).toBe('worker');
  });
});

describe('beat regenerate', () => {
  it('preselects from the feedback and names the agents that run', () => {
    expect(suggestedChoice('Pin the tag to the worker card')).toBe('board');
    expect(suggestedChoice('Say it in fewer words')).toBe('narration');
    expect(suggestedChoice('Make it better')).toBe('both');
    expect(choiceFields('both')).toEqual(['narration', 'board']);
    expect(regenerateLine('b2', 'board')).toBe(
      'Regenerating b2 (board): runs the Generator, then a Curator review of the beat.',
    );
  });

  it('writes one outcome line per request, as the CLI does', () => {
    expect(outcomeLines(null)).toEqual([]);
    expect(
      outcomeLines({
        decisionEventId: 4,
        requests: [
          { beatId: 'b2', owner: 'generator', fields: ['board'], outcome: 'changed' },
          {
            beatId: 'b2',
            owner: 'scriptwriter',
            fields: ['narration'],
            outcome: 'unchanged',
            reason: 'the Scriptwriter returned the same narration',
          },
        ],
      }),
    ).toEqual([
      { changed: true, beatId: 'b2', text: '↻ b2 board: changed' },
      {
        changed: false,
        beatId: 'b2',
        text: '✗ b2 narration: unchanged: the Scriptwriter returned the same narration',
      },
    ]);
  });
});
