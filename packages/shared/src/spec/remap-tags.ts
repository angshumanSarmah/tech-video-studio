import type { BeatScene } from './scene.ts';

/**
 * A beat whose script tags were reworded, with its board kept (the simpler-beginner plan, step e):
 * each board tag element takes the text of the script tag it was drawing, so the tag stays on its
 * host, in its place, with its events and its focus. The board needs no redraw, so a
 * `tag_not_spoken` repair costs one Scriptwriter call and no Generator call. Pure, like
 * `remapAnchors`, which does the same for a beat whose narration moved.
 *
 * Only when the swap is unambiguous: the beat has as many tags as before and the board draws each
 * of the old ones exactly once (`sameTagText`, the check's own match). A tag added or dropped
 * needs an element more or fewer, and a board that already disagreed with the script needs the
 * Generator either way — both give `null`, and the caller redraws as before. The layout runs
 * again on the new words, so a tag that no longer fits still raises its own issue (`text_truncated`,
 * `overlap`) and is redrawn by the path that handles a board the repair broke.
 */

/** A tag's text is drawn in upper case, so case, edge spaces and runs of spaces do not matter. */
export const sameTagText = (a: string, b: string): boolean =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The scene with its tag elements' texts set to the beat's new script tags, or `null` when the
 * board cannot take the swap or the tags did not change.
 */
export function remapScriptTags(
  scene: BeatScene,
  before: readonly string[],
  after: readonly string[],
): BeatScene | null {
  if (before.length === 0 || before.length !== after.length) return null;
  if (before.every((text, k) => sameTagText(text, after[k] ?? ''))) return null;
  const drawn = scene.elements.flatMap((element, index) =>
    element.primitive === 'tag' && typeof element.props.text === 'string'
      ? [{ index, text: element.props.text }]
      : [],
  );
  if (drawn.length !== before.length) return null;
  // Each old tag drawn exactly once: a board that disagreed with the script before the repair is
  // the Generator's to fix (`script_text_missing`), not ours to rewrite.
  const taken = new Set<number>();
  const to = new Map<number, string>();
  for (const tag of drawn) {
    const k = before.findIndex((text, i) => !taken.has(i) && sameTagText(text, tag.text));
    if (k < 0) return null;
    taken.add(k);
    to.set(tag.index, after[k] ?? tag.text);
  }
  const elements = scene.elements.map((element, index) => {
    const text = to.get(index);
    return text === undefined || sameTagText(text, String(element.props.text))
      ? element
      : { ...element, props: { ...element.props, text } };
  });
  return { ...scene, elements };
}
