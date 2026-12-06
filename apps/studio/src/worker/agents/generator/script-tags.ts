import type { GeneratorOutput, TagFix } from '@explainer-studio/shared';

/**
 * What code fixes in the tags of the Generator's last answer, before its final check
 * (reliability-3: runs 3 and 5 failed in generate on a tag the script did not have, which kept
 * the layout fallback from applying). The script owns every tag, and a tag is drawn in upper
 * case, so: a tag that is one of the beat's script tags as written (case and spaces aside) stays;
 * one that nearly is (`nearTag`: case, punctuation, plural, one small word more or less) is set
 * to the script's text (`snapped`); any other, a second copy included, is `removed` with the
 * event targets and focus that name it. A script tag left off the board is still an error (the
 * check's `script_text_missing`). A clean answer comes back unchanged. Pure.
 */

export interface SettledTags {
  readonly board: GeneratorOutput;
  readonly fixes: TagFix[];
}

/** One small word a near match may add or leave out: never a negation. */
const SMALL_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'the',
  'of',
  'to',
  'in',
  'on',
  'at',
  'for',
  'by',
  'is',
  'are',
  'was',
  'be',
  'and',
  'its',
  'it',
  'as',
  'per',
]);

export function settleScriptTags(
  board: GeneratorOutput,
  scriptTags: readonly string[],
): SettledTags {
  const tags = board.elements.flatMap((element, index) => {
    const text = element.primitive === 'tag' ? element.props?.text : undefined;
    return typeof text === 'string' ? [{ index, id: element.id, text }] : [];
  });
  if (tags.length === 0) return { board, fixes: [] };
  const unused = new Set(scriptTags.keys());
  const take = (matches: (written: string, script: string) => boolean, written: string) => {
    const found = [...unused].find((k) => matches(written, scriptTags[k] ?? ''));
    if (found !== undefined) unused.delete(found);
    return found;
  };
  const exact = new Set(
    tags.filter((t) => take(sameTag, t.text) !== undefined).map((t) => t.index),
  );
  const snapped = new Map<number, string>();
  const removed = new Map<number, string>();
  for (const tag of tags) {
    if (exact.has(tag.index)) continue;
    const k = take(nearTag, tag.text);
    if (k === undefined) removed.set(tag.index, tag.id);
    else snapped.set(tag.index, scriptTags[k] ?? tag.text);
  }
  if (snapped.size === 0 && removed.size === 0) return { board, fixes: [] };
  return applyFixes(board, tags, snapped, removed);
}

function applyFixes(
  board: GeneratorOutput,
  tags: readonly { index: number; id: string; text: string }[],
  snapped: ReadonlyMap<number, string>,
  removed: ReadonlyMap<number, string>,
): SettledTags {
  const gone = new Set(removed.values());
  const elements = board.elements.flatMap((element, index) => {
    if (removed.has(index)) return [];
    const to = snapped.get(index);
    return to === undefined ? [element] : [{ ...element, props: { ...element.props, text: to } }];
  });
  const events = board.events.flatMap((event) => {
    const targets = event.targets.filter((t) => !gone.has(t));
    if (targets.length === 0) return [];
    return [targets.length === event.targets.length ? event : { ...event, targets }];
  });
  const fixes = tags.flatMap((tag): TagFix[] => {
    const path = `$.elements[${tag.index}]`;
    const to = snapped.get(tag.index);
    if (to !== undefined) return [{ kind: 'snapped', path, text: tag.text, to }];
    if (!removed.has(tag.index)) return [];
    const eventsDropped = board.events.filter((e) => e.targets.every((t) => t === tag.id)).length;
    return [{ kind: 'removed', path, text: tag.text, eventsDropped }];
  });
  const focus = board.focus.filter((id) => !gone.has(id));
  return { board: { ...board, elements, events, focus }, fixes };
}

const spaced = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** The check's own match (`screen-checks.ts`): a tag is drawn in upper case. */
export const sameTag = (written: string, script: string) => spaced(written) === spaced(script);

/** Lower-case words, punctuation as a break ("fail-open" is "fail open"). */
const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);

/** The same word, or one the plural of the other. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return (
    long === `${short}s` ||
    long === `${short}es` ||
    (short.endsWith('y') && long === `${short.slice(0, -1)}ies`)
  );
}

const sameWords = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((w, i) => sameWord(w, b[i] ?? ''));

/**
 * A tag the script nearly wrote: the same words but for case, punctuation and plurals, or with
 * one small word (`SMALL_WORDS`) more or less.
 */
export function nearTag(written: string, script: string): boolean {
  const a = words(written);
  const b = words(script);
  if (a.length === 0 || b.length === 0) return false;
  if (sameWords(a, b)) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (long.length !== short.length + 1) return false;
  return long.some(
    (word, i) =>
      SMALL_WORDS.has(word) && sameWords([...long.slice(0, i), ...long.slice(i + 1)], short),
  );
}
