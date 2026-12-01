import { findingLabel } from './gate-view.ts';

/** A JSON path in an error's text: `$.script[1].narration`, `$.story.beats[0]` (never "$0.75"). */
const JSON_PATH = /\$(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])+/g;

/**
 * An error as a reviewer reads it: every JSON path in it named as the gates name findings
 * (`findingLabel`): "- $.script[1].narration: …" → "- Beat b2 · narration: …". `beatIds` are the
 * run's plan beat ids (`RunDto.beatIds`), which the per-beat lists follow; without them a beat
 * is named by its number. Keep the raw text for a tooltip.
 */
export function readableError(text: string, beatIds: readonly string[] = []): string {
  const beats = { beats: beatIds, script: beatIds, scenes: beatIds };
  return text.replace(JSON_PATH, (path) => findingLabel(path, beats));
}
