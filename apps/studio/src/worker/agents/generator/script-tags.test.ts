import { GeneratorOutputSchema, type GeneratorOutput } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { nearTag, settleScriptTags } from './script-tags.ts';

const word = (index: number) => ({ type: 'word', index }) as const;

const tag = (id: string, text: string) => ({ id, primitive: 'tag', props: { text } });

/** A board shaped like reliability-3 run 3's beat4: one script tag and two of its own. */
function walBoard(): GeneratorOutput {
  return GeneratorOutputSchema.parse({
    elements: [
      { id: 'wal', primitive: 'node_card', props: { title: 'WAL' }, zone: 'cell' },
      tag('replay_tag', 'Recovery replay'),
      tag('ckpt_tag', 'Checkpoint'),
      tag('busy_tag', 'SQLITE_BUSY'),
    ],
    events: [
      { at: word(7), action: 'enter', targets: ['wal'] },
      { at: word(10), action: 'enter', targets: ['ckpt_tag'] },
      { at: word(11), action: 'enter', targets: ['replay_tag'] },
      { at: word(16), action: 'highlight', targets: ['ckpt_tag', 'wal'] },
      { at: word(31), action: 'enter', targets: ['busy_tag'] },
      { at: word(32), action: 'focus', targets: ['busy_tag'] },
    ],
    focus: ['wal', 'busy_tag'],
  });
}

describe('nearTag', () => {
  it.each([
    ['ORIGIN DOWN', 'Origin down'],
    ['Origin down.', 'Origin down'],
    ['fail-open', 'fail open'],
    ['Origins down', 'Origin down'],
    ['retry policies', 'retry policy'],
    ['Origin is down', 'Origin down'],
    ['The origin down', 'Origin down'],
    ['cache miss', 'cache misses'],
  ])('"%s" nearly matches "%s"', (written, script) => {
    expect(nearTag(written, script)).toBe(true);
  });

  it.each([
    ['Origin up', 'Origin down'],
    ['Origin not down', 'Origin down'],
    ['Origin is fully down', 'Origin down'],
    ['Error page', 'Origin down'],
    ['Origin', 'Origin down'],
    ['', 'Origin down'],
  ])('"%s" does not match "%s"', (written, script) => {
    expect(nearTag(written, script)).toBe(false);
  });
});

describe('settleScriptTags', () => {
  it('leaves an answer whose tags are the script tags unchanged', () => {
    const board = walBoard();
    board.elements.splice(2, 2);
    const settled = settleScriptTags(board, ['RECOVERY REPLAY']);
    expect(settled.fixes).toEqual([]);
    expect(settled.board).toBe(board);
  });

  it('removes tags the script does not have, with the events and focus naming only them', () => {
    const settled = settleScriptTags(walBoard(), ['Recovery replay']);
    expect(settled.board.elements.map((e) => e.id)).toEqual(['wal', 'replay_tag']);
    expect(settled.board.events.map((e) => `${e.action} ${e.targets.join('+')}`)).toEqual([
      'enter wal',
      'enter replay_tag',
      'highlight wal',
    ]);
    expect(settled.board.focus).toEqual(['wal']);
    expect(settled.fixes).toEqual([
      { kind: 'removed', path: '$.elements[2]', text: 'Checkpoint', eventsDropped: 1 },
      { kind: 'removed', path: '$.elements[3]', text: 'SQLITE_BUSY', eventsDropped: 2 },
    ]);
  });

  it('snaps a near match to the script text and keeps its events', () => {
    const board = walBoard();
    board.elements.splice(2, 2);
    board.elements[1]!.props.text = 'Recovery replays.';
    const settled = settleScriptTags(board, ['Recovery replay']);
    expect(settled.board.elements[1]!.props.text).toBe('Recovery replay');
    expect(settled.board.events).toEqual(board.events);
    expect(settled.fixes).toEqual([
      { kind: 'snapped', path: '$.elements[1]', text: 'Recovery replays.', to: 'Recovery replay' },
    ]);
  });

  it('takes exact matches first, so a near copy of a placed tag is removed, not snapped', () => {
    const board = GeneratorOutputSchema.parse({
      elements: [tag('a', 'Origin is down'), tag('b', 'origin down'), tag('c', 'Error page')],
    });
    const settled = settleScriptTags(board, ['Origin down', 'Error pages']);
    expect(settled.board.elements.map((e) => [e.id, e.props.text])).toEqual([
      ['b', 'origin down'],
      ['c', 'Error pages'],
    ]);
    expect(settled.fixes.map((f) => `${f.kind} ${f.text}`)).toEqual([
      'removed Origin is down',
      'snapped Error page',
    ]);
  });

  it('removes a second copy of a script tag', () => {
    const board = GeneratorOutputSchema.parse({
      elements: [tag('a', 'Origin down'), tag('b', 'Origin down')],
    });
    const settled = settleScriptTags(board, ['Origin down']);
    expect(settled.board.elements.map((e) => e.id)).toEqual(['a']);
    expect(settled.fixes.map((f) => `${f.kind} ${f.path}`)).toEqual(['removed $.elements[1]']);
  });

  it('touches no other primitive, and leaves a missing script tag missing', () => {
    const board = GeneratorOutputSchema.parse({
      elements: [{ id: 'n', primitive: 'node_card', props: { title: 'Origin down' } }],
    });
    expect(settleScriptTags(board, ['Origin down'])).toEqual({ board, fixes: [] });
  });
});
