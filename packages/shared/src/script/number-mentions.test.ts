import { describe, expect, it } from 'vitest';
import { numberKey, numberMentions } from './number-mentions.ts';

const values = (text: string) => numberMentions(text).map((m) => m.value);
const texts = (text: string) => numberMentions(text).map((m) => m.text);

describe('numberMentions', () => {
  it.each([
    ['ten thousand requests a second', [10_000]],
    ['forty times the contract', [40]],
    ['twenty-four gateway nodes', [24]],
    ['twenty four nodes', [24]],
    ['three hundred requests', [300]],
    ['one hundred and fifty milliseconds', [150]],
    ['five hundred thousand keys', [500_000]],
    ['two million requests', [2_000_000]],
    ['two thousand one hundred', [2100]],
    ['a thousand requests', [1000]],
    ['a dozen nodes', [12]],
    ['zero point four milliseconds', [0.4]],
    ['two point one milliseconds', [2.1]],
    ['point five percent', [0.5]],
    ['on fourteen March, twenty twenty-five', [14, 2025]],
    ['nineteen ninety-nine', [1999]],
    ['Eighty milliseconds', [80]],
  ])('reads "%s"', (text, expected) => {
    expect(values(text)).toEqual(expected);
  });

  it('reads digits, grouping commas and scale suffixes', () => {
    expect(values('10,000 and 2.1 ms, 10k/s, 2M rows, 2 million, 8 KB, 0.5%, 40x')).toEqual([
      10_000, 2.1, 10_000, 2_000_000, 2_000_000, 8, 0.5, 40,
    ]);
    expect(texts('2 million requests')).toEqual(['2 million']);
  });

  it('splits separate numbers at punctuation and at words that are not numbers', () => {
    expect(values('eighty, then fifty')).toEqual([80, 50]);
    expect(values('ten and twenty')).toEqual([10, 20]);
    expect(values('one hundred. Forty')).toEqual([100, 40]);
  });

  it('marks a lone one, two or three as everyday', () => {
    const mentions = numberMentions('one token, two nodes, one hundred tokens, four nodes');
    expect(mentions.map((m) => [m.text, m.everyday])).toEqual([
      ['one', true],
      ['two', true],
      ['one hundred', false],
      ['four', false],
    ]);
  });

  it('marks a number followed by a unit of measure as measured', () => {
    const mentions = numberMentions(
      'two seconds, one millisecond, three times the limit, two nodes, 2 million requests, 80 ms',
    );
    expect(mentions.map((m) => [m.text, m.everyday, m.measured])).toEqual([
      ['two', true, true],
      ['one', true, true],
      ['three', true, true],
      ['two', true, false],
      ['2 million', false, false],
      ['80', false, true],
    ]);
  });

  it('skips identifiers, spoken or in digits', () => {
    expect(values('p99 latency, p ninety-nine latency, IPv4, HTTP 429')).toEqual([]);
    expect(values('HTTP four twenty-nine, status five oh three')).toEqual([]);
    expect(values('a forty times jump')).toEqual([40]);
    expect(values("Larkspur's twenty-four nodes, the team’s forty instances")).toEqual([24, 40]);
    expect(values('four twenty-nine responses')).toEqual([429]);
  });

  it('ignores words that only look numeric', () => {
    expect(values('per second, the first node, someone, oneself, tone')).toEqual([]);
  });

  it('keys values so spoken and written forms compare equal', () => {
    expect(numberKey(0.4)).toBe(numberKey(Number('0.4')));
    expect(numberKey(0.1 + 0.2)).toBe(numberKey(0.3));
  });
});

// Reliability-1 run 8: "one point six million" was read as two numbers, "million" as 1,000,000.
describe('numberMentions: scales and notation (reliability-1)', () => {
  it('reads a decimal with a scale as one number', () => {
    const sentence =
      'But one attention layer still keeps about one point six million numbers in memory.';
    expect(numberMentions(sentence).filter((m) => !m.everyday)).toMatchObject([
      { text: 'one point six million', value: 1_600_000 },
    ]);
  });

  it('never reads a scale word alone as a number', () => {
    expect(values('millions of rows, a billion users, thousand-strong')).toEqual([1e9]);
    expect(values('a million keys')).toEqual([1e6]);
  });

  it('reads scientific notation as one number, so it matches the spoken value', () => {
    expect(values('1.6 × 10^6')).toEqual([1_600_000]);
    expect(values('1.6 × 10^{6}')).toEqual([1_600_000]);
    expect(values('2x10^9 tokens')).toEqual([2e9]);
    expect(numberKey(values('1.6 × 10^6')[0]!)).toBe(
      numberKey(values('one point six million')[0]!),
    );
  });

  it.each([
    ['10^6', [1e6]],
    ['10^{6}', [1e6]],
    ['$10^6$', [1e6]],
    ['$10^{6}$', [1e6]],
    ['roughly \\(10^6\\) numbers', [1e6]],
    ['10^6 keys', [1e6]],
    ['2^10 buckets', [1024]],
  ])('reads a bare power as one number: %j', (text, expected) => {
    expect(values(text)).toEqual(expected);
  });

  it('reads a bare power as the value a narration speaks', () => {
    expect(numberKey(values('10^6')[0]!)).toBe(numberKey(values('a million')[0]!));
    expect(numberKey(values('$10^{6}$')[0]!)).toBe(numberKey(values('1,000,000')[0]!));
  });

  it.each([
    ['n^2 comparisons', [2]],
    ['O(n^2) work', [2]],
    ['2^n keys', [2]],
    ['x^y', []],
    ['10^-9 seconds', [10, 9]],
    ['1.6^6', [1.6, 6]],
  ])('leaves a power whose sides are not plain digits as it was: %j', (text, expected) => {
    expect(values(text)).toEqual(expected);
  });

  it('still skips identifiers beside a power', () => {
    expect(values('p99 over 10^6 keys')).toEqual([1e6]);
    expect(values('a SHA-256 digest and O(1) reads')).toEqual([]);
  });

  it('keeps a bare power whole in its text, braces and all', () => {
    expect(texts('roughly 10^{6} numbers')).toEqual(['10^{6}']);
  });

  it('skips counts of the video structure, in digits or words', () => {
    expect(texts('A 3-line spec card, then a four-line card and a 12-line list.')).toEqual(['12']);
  });
});
