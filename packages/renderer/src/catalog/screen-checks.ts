import {
  exampleValueKeys,
  exampleValueNumbers,
  exampleValuesOf,
  mentionsTerm,
  numberIndex,
  numberKey,
  numberMentions,
  referenceReuseProblems,
  researchValueKeys,
  toJsonPath,
  type BeatScene,
  type OriginalityContext,
  type BeatScript,
  type RenderableVideoSpec,
  type ResearchNotes,
  type SceneElement,
  type SpecError,
} from '@explainer-studio/shared';
import { sceneChain } from '../scene/beat-world.ts';
import { takesPin } from './pin-hosts.ts';
import { DEFAULT_REGISTRIES, type Registries } from './registries.ts';
import { paramLeaves, propLeaves, type Leaf } from './schema-leaves.ts';

/**
 * On-screen text checks for agent boards (P1C.7; the Curator reuses them). Tags, stat cards, the
 * formula card and the command bubble belong to the script: each is placed exactly once, as
 * written (`script_text_missing`, `script_text_changed`). Everything else the board shows is
 * written by the Generator and checked here: every number is a research value of this beat or of
 * an earlier beat on the same board (`screen_number_not_in_notes`; seconds compared with research
 * times converted by code), no label names a term a later beat introduces
 * (`label_term_too_early`). An `exampleNumbers` beat needs no marking in its labels: code draws
 * an EXAMPLE stamp on it (`scene/example-stamp.ts`). Pure.
 */

type Path = (string | number)[];

export type ScreenCheckOptions = {
  /** The run's research notes; without them the number check is skipped (fixtures). */
  notes?: ResearchNotes;
  registries?: Registries;
};

/** Primitives that show the script's on-screen text, and the prop each shows it in. */
export const SCRIPT_PRIMITIVES = {
  tag: 'text',
  stat_card: 'value',
  formula_card: 'latex',
  command_bubble: 'text',
} as const;

type ScriptPrimitive = keyof typeof SCRIPT_PRIMITIVES;

/** Everyday counts a board may show without a research number (a tally of 3, a count from 0). */
const EVERYDAY_VALUES: ReadonlySet<string> = new Set(['0', '1', '2', '3']);

/** Seconds per time unit a research number may be written in (lower case, singular or plural). */
const SECONDS_PER_UNIT: Readonly<Record<string, number>> = {
  ms: 0.001,
  millisecond: 0.001,
  milliseconds: 0.001,
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  day: 86_400,
  days: 86_400,
};

export function screenTextWarnings(
  spec: RenderableVideoSpec,
  { notes, registries = DEFAULT_REGISTRIES }: ScreenCheckOptions = {},
): SpecError[] {
  return spec.scenes.flatMap((scene, i) => {
    const written = generatorLeaves(scene, i, registries);
    return [
      ...scriptTextChecks(spec.script[i], scene, i, registries),
      ...(notes ? numberChecks(spec, notes, i, written) : []),
      ...termChecks(spec, i, written),
    ];
  });
}

/**
 * A reference video's names, examples or title in text the Generator writes on a board
 * (P1C.11): the script's own items are checked with the script.
 */
export function boardOriginalityWarnings(
  spec: RenderableVideoSpec,
  ctx: OriginalityContext,
  registries: Registries = DEFAULT_REGISTRIES,
): SpecError[] {
  const texts = spec.scenes.flatMap((scene, i) =>
    generatorLeaves(scene, i, registries).flatMap((leaf) =>
      leaf.kind === 'text' ? [{ path: toJsonPath(leaf.path), text: leaf.value }] : [],
    ),
  );
  return referenceReuseProblems(texts, ctx);
}

function warning(path: Path, code: string, message: string): SpecError {
  return { path: toJsonPath(path), code, message };
}

// --- Script-owned text -------------------------------------------------------------------------

type Expected = {
  primitive: ScriptPrimitive;
  describe: string;
  matches: (props: Props) => boolean;
};
type Props = Record<string, unknown>;

const same = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' && a.trim() === b.trim();

/** A tag's text is drawn in upper case: case does not matter. */
const sameTag = (a: unknown, b: string) =>
  typeof a === 'string' &&
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

function expectedItems(script: BeatScript | undefined): Expected[] {
  if (!script) return [];
  const { tags, statCards, formulaCard, commandBubble } = script;
  return [
    ...tags.map((text): Expected => ({
      primitive: 'tag',
      describe: `tag "${text}"`,
      matches: (p) => sameTag(p.text, text),
    })),
    ...statCards.map((card): Expected => ({
      primitive: 'stat_card',
      describe: `stat card "${card.value}" / "${card.label}"`,
      matches: (p) => same(p.value, card.value) && same(p.label, card.label),
    })),
    ...(formulaCard
      ? [
          {
            primitive: 'formula_card' as const,
            describe: `formula card "${formulaCard.latex}"`,
            matches: (p: Props) =>
              same(p.latex, formulaCard.latex) &&
              (formulaCard.caption === undefined || same(p.caption, formulaCard.caption)),
          },
        ]
      : []),
    ...(commandBubble
      ? [
          {
            primitive: 'command_bubble' as const,
            describe: `command bubble "${commandBubble.text}"`,
            matches: (p: Props) => same(p.text, commandBubble.text),
          },
        ]
      : []),
  ];
}

const isScriptPrimitive = (id: string): id is ScriptPrimitive => id in SCRIPT_PRIMITIVES;

/** Each script item on the board once, as written; no others of those primitives. */
function scriptTextChecks(
  script: BeatScript | undefined,
  scene: BeatScene,
  i: number,
  registries: Registries,
): SpecError[] {
  const expected = expectedItems(script);
  const used = new Set<Expected>();
  const changed = scene.elements.flatMap((element, j) => {
    if (!isScriptPrimitive(element.primitive)) return [];
    const props = (element.props ?? {}) as Props;
    const match = expected.find(
      (e) => !used.has(e) && e.primitive === element.primitive && e.matches(props),
    );
    if (match) {
      used.add(match);
      return [];
    }
    const field = SCRIPT_PRIMITIVES[element.primitive];
    const options = expected
      .filter((e) => e.primitive === element.primitive)
      .map((e) => e.describe);
    const allowed =
      options.length > 0 ? `Use one of: ${options.join(', ')}.` : 'This beat has none.';
    return [
      warning(
        ['scenes', i, 'elements', j, 'props', field],
        'script_text_changed',
        `This ${element.primitive} is not one of this beat's script items, written exactly. ` +
          `${allowed} Add none of your own.`,
      ),
    ];
  });
  const missing = expected
    .filter((e) => !used.has(e))
    .map((e) =>
      warning(
        ['scenes', i, 'elements'],
        'script_text_missing',
        `The script's ${e.describe} is not on the board: place it as a ${e.primitive} element, ` +
          `exactly as written${takesPin(registries.primitives.get(e.primitive)) ? ', pinned to what it describes' : ' (it takes no pin)'}.`,
      ),
    );
  return [...changed, ...missing];
}

// --- Text the Generator writes -----------------------------------------------------------------

type WrittenLeaf = Leaf & { path: Path };

/**
 * Text and numbers on this beat's board that the Generator writes: every prop and param leaf
 * except those of the script's own primitives (checked against the script instead).
 */
function generatorLeaves(scene: BeatScene, i: number, registries: Registries): WrittenLeaf[] {
  const elements = scene.elements.flatMap((element: SceneElement, j) => {
    const definition = registries.primitives.get(element.primitive);
    if (!definition || isScriptPrimitive(element.primitive)) return [];
    return propLeaves(definition, element.props ?? {}).map((leaf) => ({
      ...leaf,
      path: ['scenes', i, 'elements', j, 'props', ...leaf.path],
    }));
  });
  const patterns = scene.patterns.flatMap((pattern, j) => {
    const definition = registries.patterns.get(pattern.pattern);
    if (!definition) return [];
    return paramLeaves(definition, pattern.params ?? {}).map((leaf) => ({
      ...leaf,
      path: ['scenes', i, 'patterns', j, 'params', ...leaf.path],
    }));
  });
  return [...elements, ...patterns];
}

/**
 * Numbers that count: not an identifier, and not an everyday small count (a lone "one", "two" or
 * "three", or the digits 0 to 3, as in "API 1" or "1 number").
 */
const countedKeys = (text: string) =>
  numberMentions(text)
    .filter((m) => !m.everyday)
    .map((m) => numberKey(m.value))
    .filter((key) => !EVERYDAY_VALUES.has(key));

type Allowed = {
  plain: ReadonlySet<string>;
  seconds: ReadonlySet<string>;
  shown: string[];
  /** The invented example values the board's beats so far may draw, as the plan writes them. */
  examples: string[];
};

/**
 * The research values this beat may show: the numbers its board's beats so far cite (`factIds`,
 * hook numbers, stat cards) or say (narration, source line, script text), as written and, for
 * times, in seconds.
 */
function allowedValues(spec: RenderableVideoSpec, notes: ResearchNotes, i: number): Allowed {
  const index = numberIndex(notes);
  const said = saidOnBoard(spec, notes, i);
  const ids = new Set(boardNumberIds(spec, notes, i));
  const numbers = notes.numbers.filter((n) => ids.has(n.id));
  const examples = exampleValuesOf(spec.story.beats, boardBeats(spec, i));
  const plain = new Set([
    ...numbers.flatMap((n) => [...(index.keysById.get(n.id) ?? [])]),
    ...said,
    ...examples.flatMap((e) => exampleValueKeys(e.value)),
  ]);
  const seconds = new Set(
    numbers.flatMap((n) => {
      const factor = SECONDS_PER_UNIT[n.unit.trim().toLowerCase()];
      if (factor === undefined) return [];
      return numberMentions(n.value).map((m) => numberKey(m.value * factor));
    }),
  );
  return {
    plain,
    seconds: new Set([...seconds, ...examples.flatMap((e) => exampleSecondKeys(e.value))]),
    shown: numbers.map((n) => `${n.value} ${n.unit}`.trim()),
    examples: examples.map((e) => e.value),
  };
}

/**
 * An example value written in a time unit, in seconds: a `sec` number leaf drawing the plan's
 * "a 30-second lease" shows 30, and a timer drawing "200 ms" shows 0.2.
 */
function exampleSecondKeys(value: string): string[] {
  const unit = Object.keys(SECONDS_PER_UNIT).find((u) =>
    new RegExp(`\\d[\\s-]*${u}s?\\b`, 'i').test(value),
  );
  const factor = unit === undefined ? undefined : SECONDS_PER_UNIT[unit];
  if (factor === undefined) return [];
  return exampleValueNumbers(value).map((n) => numberKey(n * factor));
}

/** Beat ids of the board beat `i` is on, up to and including it. */
function boardBeats(spec: RenderableVideoSpec, i: number): string[] {
  const scene = spec.scenes[i];
  return scene ? sceneChain(spec.scenes, scene.beatId).map((s) => s.beatId) : [];
}

/** Research values the board's beats so far say (narration, source line, script text). */
function saidOnBoard(spec: RenderableVideoSpec, notes: ResearchNotes, i: number): string[] {
  const research = researchValueKeys(notes);
  return boardBeats(spec, i)
    .flatMap((id) => saidKeys(spec, id))
    .filter((k) => research.has(k));
}

/**
 * The research numbers beat `i`'s board may show (`screen_number_not_in_notes`): those its
 * beats so far cite (`factIds`, hook numbers, stat cards) or say, in notes order. The
 * Generator's input lists exactly these.
 */
export function boardNumberIds(
  spec: RenderableVideoSpec,
  notes: ResearchNotes,
  i: number,
): string[] {
  const index = numberIndex(notes);
  const cited = boardBeats(spec, i).flatMap((id) => citedIds(spec, id));
  const said = saidOnBoard(spec, notes, i).flatMap((k) => index.idsByKey.get(k) ?? []);
  const ids = new Set([...cited, ...said]);
  return notes.numbers.filter((n) => ids.has(n.id)).map((n) => n.id);
}

function citedIds(spec: RenderableVideoSpec, beatId: string): string[] {
  const beat = spec.story.beats.find((b) => b.id === beatId);
  const script = spec.script.find((s) => s.beatId === beatId);
  return [
    ...(beat?.factIds.filter((id) => id.startsWith('num-')) ?? []),
    ...(beat?.hookNumberIds ?? []),
    ...(script?.statCards.map((c) => c.sourceRef) ?? []),
  ];
}

function saidKeys(spec: RenderableVideoSpec, beatId: string): string[] {
  const script = spec.script.find((s) => s.beatId === beatId);
  if (!script) return [];
  const texts = [
    script.narration,
    script.source ?? '',
    ...script.tags,
    ...script.statCards.flatMap((c) => [c.value, c.label]),
  ];
  return texts.flatMap(countedKeys);
}

function numberChecks(
  spec: RenderableVideoSpec,
  notes: ResearchNotes,
  i: number,
  leaves: readonly WrittenLeaf[],
): SpecError[] {
  const allowed = allowedValues(spec, notes, i);
  const list = allowed.shown.length > 0 ? allowed.shown.join(', ') : 'none';
  const examples =
    allowed.examples.length > 0
      ? ` The plan's example values for this board may be drawn as written: ${allowed.examples
          .map((v) => `"${v}"`)
          .join(', ')}.`
      : '';
  const hint =
    `Show only research numbers of this beat or earlier on this board (${list}); never one ` +
    `you worked out.${examples}`;
  return leaves.flatMap((leaf) => {
    if (leaf.kind === 'number') {
      const key = numberKey(leaf.value);
      const ok = leaf.unit === 'sec' ? allowed.seconds.has(key) : allowed.plain.has(key);
      if (ok || EVERYDAY_VALUES.has(key) || stepsFrom(leaf, allowed.plain)) return [];
      const shown = leaf.unit === 'sec' ? `${leaf.value} s` : String(leaf.value);
      const step = leaf.steps
        ? ` A counter may also step a research value by 1 to ${leaf.steps}.`
        : '';
      return [
        warning(
          leaf.path,
          'screen_number_not_in_notes',
          `${shown} is not a research value. ${hint}${step}`,
        ),
      ];
    }
    if (leaf.kind !== 'text') return [];
    const unknown = countedKeys(leaf.value).filter((k) => !allowed.plain.has(k));
    if (unknown.length === 0) return [];
    return [
      warning(
        leaf.path,
        'screen_number_not_in_notes',
        `"${leaf.value}" shows ${unknown.join(', ')}, not a research value. ${hint}`,
      ),
    ];
  });
}

/**
 * A counter's number that steps a research value by 1 to its `steps` (100 tokens, then 99 after
 * one is spent): the change the narration shows, not a number worked out.
 */
function stepsFrom(leaf: { value: number; steps?: number }, plain: ReadonlySet<string>): boolean {
  if (!leaf.steps) return false;
  return [...plain].some((key) => {
    const gap = Math.abs(leaf.value - Number(key));
    return Number.isInteger(gap) && gap >= 1 && gap <= (leaf.steps ?? 0);
  });
}

// --- Source lines for numbers on screen (P1C.8) -----------------------------------------------

/**
 * A board that shows a research number needs its beat's source line ("Source: …"): the
 * Scriptwriter sets `source` on every beat that shows a sourced number, and code draws it.
 * `source_missing_on_screen` (Scriptwriter) flags a beat whose own board text (what the
 * Generator writes this beat; stat cards are the Scriptwriter's own `source_missing`) shows one
 * with no source. Exempt: a beat marked `exampleNumbers` (code draws an EXAMPLE stamp instead),
 * and a value an earlier beat of the same board already cited or said (attributed there).
 * Everyday counts (0 to 3) and values the notes give only as dates are not sourced numbers.
 * One warning per beat. Pure.
 */
export function sourceMissingOnScreenWarnings(
  spec: RenderableVideoSpec,
  notes: ResearchNotes,
  registries: Registries = DEFAULT_REGISTRIES,
): SpecError[] {
  const index = numberIndex(notes);
  return spec.scenes.flatMap((scene, i) => {
    const story = spec.story.beats.find((b) => b.id === scene.beatId);
    const k = spec.script.findIndex((s) => s.beatId === scene.beatId);
    const script = spec.script[k];
    if (!script || script.source !== undefined || story?.exampleNumbers) return [];
    const carried = carriedKeys(spec, notes, i);
    const shown = generatorLeaves(scene, i, registries).flatMap((leaf) =>
      leafKeys(leaf)
        .filter((key) => index.idsByKey.has(key) && !carried.has(key))
        .map((key) => ({ leaf, key })),
    );
    const first = shown[0];
    if (!first) return [];
    const id = index.idsByKey.get(first.key)?.[0] ?? '';
    const number = notes.numbers.find((n) => n.id === id);
    const what = number ? `${id}: ${number.value} ${number.unit}`.trim() : id;
    const label = first.leaf.kind === 'text' ? `"${first.leaf.value}"` : first.key;
    return [
      warning(
        ['script', k, 'source'],
        'source_missing_on_screen',
        `The board shows ${label} (${what}), a research number, but beat ` +
          `${scene.beatId} has no source line. Set its \`source\` to the publisher and what ` +
          'it is, as for a stat card.',
      ),
    ];
  });
}

/** Counted values of a leaf: a number as is, a text's counted numbers (everyday ones aside). */
function leafKeys(leaf: WrittenLeaf): string[] {
  if (leaf.kind === 'number') {
    const key = numberKey(leaf.value);
    return EVERYDAY_VALUES.has(key) ? [] : [key];
  }
  return leaf.kind === 'text' ? countedKeys(leaf.value) : [];
}

/** Values earlier beats of beat `i`'s board cited or said: attributed (or stamped) there. */
function carriedKeys(spec: RenderableVideoSpec, notes: ResearchNotes, i: number): Set<string> {
  const index = numberIndex(notes);
  const earlier = boardBeats(spec, i).slice(0, -1);
  return new Set([
    ...earlier.flatMap((id) => saidKeys(spec, id)),
    ...earlier
      .flatMap((id) => citedIds(spec, id))
      .flatMap((id) => [...(index.keysById.get(id) ?? [])]),
  ]);
}

/** No label names a glossary term before the beat that introduces it. */
function termChecks(
  spec: RenderableVideoSpec,
  i: number,
  leaves: readonly WrittenLeaf[],
): SpecError[] {
  const { beats } = spec.story;
  const known = new Set(
    beats.slice(0, i + 1).flatMap((b) => b.newTerms.map((t) => t.toLowerCase())),
  );
  const later = beats
    .slice(i + 1)
    .flatMap((b) =>
      b.newTerms.filter((t) => !known.has(t.toLowerCase())).map((term) => ({ term, beatId: b.id })),
    );
  return leaves.flatMap((leaf) => {
    if (leaf.kind !== 'text') return [];
    const early = later.find(({ term }) => mentionsTerm(leaf.value, term));
    if (!early) return [];
    return [
      warning(
        leaf.path,
        'label_term_too_early',
        `"${leaf.value}" names "${early.term}", which beat ${early.beatId} introduces later. ` +
          'Use a plain word for it here.',
      ),
    ];
  });
}
