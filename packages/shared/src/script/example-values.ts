import { normalizeNumber, quantityTokens } from '../research/numbers.ts';
import type { StoryBeat } from '../spec/story.ts';
import { numberKey, numberMentions } from './number-mentions.ts';

/**
 * A beat's invented example values (`story.beats[].exampleValues`, the simpler-beginner plan's
 * step d): the concrete words a beginner video needs to follow a mechanism. Invented names and
 * ids cost nothing; a value holding a **number** is only allowed on a beat the plan also marks
 * `exampleNumbers`, where code draws the EXAMPLE stamp, and it is never a fact about a real
 * product or company. This module reads the field and gives its numbers in both key spaces, so
 * the Director's prose check, the Scriptwriter's number check and the board's number check all
 * exempt the same values. Pure.
 */

/** A value whose numbers may be said and drawn, with the beat that owns it. */
export interface ExampleValue {
  readonly beatId: string;
  readonly value: string;
}

/**
 * The numbers a value states: digits and spoken numbers alike, identifiers skipped. A lone
 * everyday "one", "two" or "three" counts only where a unit follows it ("two seconds"), as it
 * does in the density checks.
 */
export function exampleValueNumbers(value: string): number[] {
  return numberMentions(value)
    .filter((m) => !m.everyday || m.measured)
    .map((m) => m.value);
}

/** Those numbers as comparison keys. */
export function exampleValueKeys(value: string): string[] {
  return exampleValueNumbers(value).map(numberKey);
}

/**
 * Digit tokens in a value, as the Director's prose check compares them (`quantityTokens` +
 * `normalizeNumber`). Plan prose and the plan's own numbers never read spoken numbers.
 */
export function exampleValueTokens(value: string): string[] {
  return quantityTokens(value).map(normalizeNumber);
}

/**
 * Whether a value states a number at all: what makes it need `exampleNumbers`. Either reader
 * finding one is enough — "12 keys" is digits, "a dozen keys" is spoken.
 */
export function hasExampleNumber(value: string): boolean {
  return exampleValueKeys(value).length > 0 || exampleValueTokens(value).length > 0;
}

/** The values of the beats named, in beat order, each with its beat. */
export function exampleValuesOf(
  beats: readonly StoryBeat[],
  beatIds?: readonly string[],
): ExampleValue[] {
  const wanted = beatIds ? new Set(beatIds) : undefined;
  return beats.flatMap((beat) =>
    wanted && !wanted.has(beat.id)
      ? []
      : beat.exampleValues.map((value) => ({ beatId: beat.id, value })),
  );
}

/** Every `numberKey` the named beats' example values state. */
export function exampleKeysOf(
  beats: readonly StoryBeat[],
  beatIds?: readonly string[],
): Set<string> {
  return new Set(exampleValuesOf(beats, beatIds).flatMap((e) => exampleValueKeys(e.value)));
}
