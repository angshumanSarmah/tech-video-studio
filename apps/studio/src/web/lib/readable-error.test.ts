import { describe, expect, it } from 'vitest';
import { readableError } from './readable-error.ts';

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
});
