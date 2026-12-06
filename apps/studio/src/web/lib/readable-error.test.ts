import { describe, expect, it } from 'vitest';
import { ERROR_SUMMARY_MAX_CHARS, errorSummary, readableError } from './readable-error.ts';

const SCRIPT_FAILURE = [
  'scriptwriter output is still invalid after 2 repair attempts:',
  '- $.script[1].narration: Beat "b2", sentence 1 has 26 words.',
  '- $.script[0].headline.text: too long.',
].join('\n');

describe('readableError', () => {
  it('names each JSON path by its beat and field, never the path', () => {
    const text = readableError(SCRIPT_FAILURE, ['b1', 'b2']);
    expect(text).toBe(
      [
        'scriptwriter output is still invalid after 2 repair attempts:',
        '- Beat b2 · narration: Beat "b2", sentence 1 has 26 words.',
        '- Beat b1 · headline: too long.',
      ].join('\n'),
    );
    expect(text).not.toContain('$.');
  });

  it('names plan, board and research paths as the gates do', () => {
    expect(readableError('$.story.beats[2].intent: x', ['a', 'b', 'c'])).toBe('Beat c · intent: x');
    expect(readableError('at $.scenes[0].events[1]', ['a'])).toBe('at Beat a · board');
    expect(readableError('$.facts[6].statement cites nothing')).toBe('Fact 7 cites nothing');
  });

  it('numbers beats when the plan is not known', () => {
    expect(readableError('- $.script[1].narration: x')).toBe('- Beat 2 · narration: x');
  });

  it('leaves amounts and text without paths alone', () => {
    const text = 'The video spent $0.75 of its $1 cap; no usable source.';
    expect(readableError(text, ['b1'])).toBe(text);
  });

  it("names a one-beat answer's items by the beat its first line names", () => {
    const text = [
      'generator output is still invalid after 2 repair attempts (beat beat4):',
      "- $.elements[1].props.text: This tag is not one of this beat's script items.",
      '- $.events[0]: x',
    ].join('\n');
    expect(readableError(text, ['beat1', 'beat2', 'beat3', 'beat4']).split('\n').slice(1)).toEqual([
      "- beat4 · element 2: This tag is not one of this beat's script items.",
      '- beat4 · event 1: x',
    ]);
    expect(readableError('- $.elements[1].props.text: x')).toBe('- Element 2: x');
  });
});

// reliability-3 run 5's error, as its Generator job failed (the beat named as the client now does).
const BOARD_FAILURE = [
  'generator output is still invalid after 2 repair attempts (beat beat4):',
  '- $.scenes[3]: Your additions shrink this board below readable: The board only fits at 68% (labels 16.2px; readable needs 75%). Widest at full size: cache 683 x 241 px with tag-error-page (bottom) pinned to it.',
  '- $.elements[1].props.text: This tag is not one of this beat\'s script items, written exactly. Use one of: tag "Origin down". Add none of your own.',
].join('\n');
const BEATS = ['beat1', 'beat2', 'beat3', 'beat4', 'beat5'];

describe('errorSummary', () => {
  it("says an agent's failure in plain words, naming each beat once", () => {
    expect(errorSummary(BOARD_FAILURE, BEATS)).toBe(
      "Generator: beat4's board didn't fit (68% of the 75% needed); a tag wasn't a script item",
    );
  });

  it('counts repeats of one kind, and names the beat of a phrase that does not', () => {
    const text = [
      'generator output is still invalid after 2 repair attempts (beat b3):',
      "- $.elements[2].props.text: This tag is not one of this beat's script items, written exactly.",
      "- $.elements[3].props.text: This tag is not one of this beat's script items, written exactly.",
    ].join('\n');
    expect(errorSummary(text)).toBe("Generator: 2 tags weren't script items in b3");
  });

  it('gives other issues their place in words and their first clause, advisory ones left out', () => {
    const text = [
      'director output is still invalid after 2 repair attempts:',
      '- $.story.beats[1].intent: names "<example-term>" before the beat that introduces it. More.',
      '- $.meta.title: (advisory) a bit long.',
    ].join('\n');
    expect(errorSummary(text)).toBe(
      'Director: Beat 2 · intent: names "<example-term>" before the beat that introduces it',
    );
  });

  it('keeps any other error whole when short, and cuts a long one', () => {
    expect(errorSummary('No usable source.')).toBe('No usable source.');
    const long = `Spec v3 is invalid: ${'x '.repeat(200)}`;
    const summary = errorSummary(long);
    expect(summary.length).toBe(ERROR_SUMMARY_MAX_CHARS);
    expect(summary.endsWith('…')).toBe(true);
    expect(
      errorSummary('Spec v3 is invalid:\n- $.scenes[0].events[1]: unknown target', ['b1']),
    ).toBe('Spec v3 is invalid: Beat b1 · board: unknown target');
  });

  it('never shows a JSON path', () => {
    expect(errorSummary(BOARD_FAILURE)).not.toContain('$.');
  });
});
