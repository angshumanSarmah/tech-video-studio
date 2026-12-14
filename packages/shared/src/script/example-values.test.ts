import { describe, expect, it } from 'vitest';
import { StoryBeatSchema } from '../spec/story.ts';
import {
  exampleKeysOf,
  exampleValueKeys,
  exampleValueNumbers,
  exampleValueTokens,
  exampleValuesOf,
  hasExampleNumber,
} from './example-values.ts';

const beat = (id: string, exampleValues: string[]) =>
  StoryBeatSchema.parse({
    id,
    chapterId: 'c1',
    intent: 'Something changes',
    targetSec: 10,
    exampleValues,
  });

describe('hasExampleNumber', () => {
  it('finds a number written as digits or spoken, with or without a unit', () => {
    expect(hasExampleNumber('a 12-character key')).toBe(true);
    expect(hasExampleNumber('say, a hundred tokens')).toBe(true);
    expect(hasExampleNumber('200 ms')).toBe(true);
    expect(hasExampleNumber('twenty-four shards')).toBe(true);
  });

  it('leaves invented names and ids alone: they cost nothing', () => {
    expect(hasExampleNumber('user-42')).toBe(false);
    expect(hasExampleNumber('BLR-DEL')).toBe(false);
    expect(hasExampleNumber('a key called "zorblat"')).toBe(false);
    // Identifiers are skipped as in the Researcher's checks.
    expect(hasExampleNumber('p99')).toBe(false);
    expect(hasExampleNumber('HTTP 429')).toBe(false);
  });

  it('counts a lone everyday number only where a unit follows it', () => {
    expect(hasExampleNumber('two shards')).toBe(false);
    expect(hasExampleNumber('two seconds')).toBe(true);
  });
});

describe('the two key spaces', () => {
  it('reads spoken numbers as values and digits as prose tokens', () => {
    expect(exampleValueNumbers('say, a hundred tokens')).toEqual([100]);
    expect(exampleValueKeys('say, a hundred tokens')).toEqual(['100']);
    // The Director's prose check reads digits only, as `quantityTokens` does.
    expect(exampleValueTokens('say, a hundred tokens')).toEqual([]);
    expect(exampleValueTokens('a burst of 10,000')).toEqual(['10000']);
    expect(exampleValueKeys('a burst of 10,000')).toEqual(['10000']);
  });
});

describe('reading the plan', () => {
  const beats = [beat('b1', ['user-42']), beat('b2', ['a 12-character key', 'BLR-DEL'])];

  it('gives a beat its own values, and the named beats only', () => {
    expect(exampleValuesOf(beats, ['b2'])).toEqual([
      { beatId: 'b2', value: 'a 12-character key' },
      { beatId: 'b2', value: 'BLR-DEL' },
    ]);
    expect(exampleValuesOf(beats).map((e) => e.value)).toEqual([
      'user-42',
      'a 12-character key',
      'BLR-DEL',
    ]);
    expect([...exampleKeysOf(beats, ['b2'])]).toEqual(['12']);
    expect([...exampleKeysOf(beats, ['b1'])]).toEqual([]);
  });
});
