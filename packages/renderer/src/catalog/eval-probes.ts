import {
  containsPhrase,
  effectiveTiming,
  type EffectiveTiming,
  type RenderableVideoSpec,
} from '@explainer-studio/shared';
import { applyRect, type Transform } from '../layout/fit.ts';
import { cameraAt } from '../layout/camera-track.ts';
import { coverShare, union } from '../layout/rect.ts';
import { specLayout, type BeatLayout } from '../layout/spec-layout.ts';
import { boxOf, type PlacedItem } from '../layout/types.ts';
import type { ElementEvent } from '../primitives/element-state.ts';
import { connectorLabelRect } from '../primitives/connector/label.ts';
import { renderedWorld } from '../scene/rendered-world.ts';
import type { WorldItem } from '../scene/beat-world.ts';
import type { Rect, Theme } from '../theme/index.ts';
import { beatKeyFrame } from './key-frame.ts';
import { DEFAULT_REGISTRIES, type Registries } from './registries.ts';
import { paramLeaves, propLeaves } from './schema-leaves.ts';
import { SCRIPT_PRIMITIVES } from './screen-checks.ts';

/**
 * Measures for the reliability eval (`studio eval report`): what U8 found by eye, counted on a
 * finished spec. They report and never gate: no agent, check or repair reads them. Each is a
 * heuristic and the report says so. Pure.
 *
 * Every per-beat measure is taken at the beat's key frame (`beatKeyFrame`, the frame its still
 * shows): the elements present then, under the camera then.
 */

/** Seconds are what matter; any fps works for the key frame. */
const PROBE_FPS = 30;

type Spec = RenderableVideoSpec;

/** A beat's board at its key frame: the chain's layout, the camera and the present items. */
type KeyView = {
  beatId: string;
  layout: BeatLayout;
  camera: Transform;
  world: readonly WorldItem[];
  present: ReadonlySet<string>;
};

function keyViews(spec: Spec, theme: Theme, registries: Registries): KeyView[] {
  const timing = effectiveTiming(spec);
  const layout = specLayout(spec, theme, registries);
  return timing.beats.flatMap((beat) => {
    const beatLayout = layout.beats.get(beat.beatId);
    if (!beatLayout) return [];
    const frame = beatKeyFrame(spec, beat.beatId, PROBE_FPS, { themeId: theme.id, registries });
    const sec = beatStartSec(timing, beat.beatId) + frame / PROBE_FPS;
    const world = renderedWorld(spec, timing, beat.beatId, PROBE_FPS, registries, theme);
    return [
      {
        beatId: beat.beatId,
        layout: beatLayout,
        camera: cameraAt(beatLayout.chain.cameras, sec),
        world,
        present: presentKeys(world, sec),
      },
    ];
  });
}

/** The beat's clip start, as `beatFrameSpans` cuts it (the key frame is relative to it). */
function beatStartSec(timing: EffectiveTiming, beatId: string): number {
  return timing.beats.find((b) => b.beatId === beatId)?.startSec ?? 0;
}

/** Top-level items on screen at `sec`: present from the start unless their first toggle enters. */
function presentKeys(world: readonly WorldItem[], sec: number): Set<string> {
  const out = new Set<string>();
  for (const item of world) {
    if (item.kind === 'primitive' && presentAt(item.events, sec)) out.add(item.key);
  }
  return out;
}

export function presentAt(events: readonly Pick<ElementEvent, 'action' | 'sec'>[], sec: number) {
  const toggles = events
    .filter((e) => e.action === 'enter' || e.action === 'exit')
    .sort((a, b) => a.sec - b.sec);
  let present = toggles[0]?.action !== 'enter';
  for (const t of toggles) if (t.sec <= sec) present = t.action === 'enter';
  return present;
}

// ── Vertical fill ────────────────────────────────────────────────────────────────────────────

export type BeatFill = {
  beatId: string;
  /** Height of what the beat shows (under its camera), over the board frame's height. */
  ofBoard: number;
  /** The same height over the whole canvas height. */
  ofFrame: number;
  /** The board frame's height over the canvas height (the most a board can fill). */
  boardOfFrame: number;
};

/**
 * How much of the board's height each beat fills at its key frame (U8: boards seemed to fill only
 * the top 60%). Board items go through the camera; overlays are drawn centred in the frame, as
 * `BeatScene` draws them. A beat showing nothing fills 0.
 */
export function boardFill(
  spec: Spec,
  theme: Theme,
  registries: Registries = DEFAULT_REGISTRIES,
): BeatFill[] {
  const canvas = theme.canvas.height;
  return keyViews(spec, theme, registries).map((view) => {
    const board = view.layout.chain.board;
    const rects = [
      ...board.items
        .filter((i) => view.present.has(i.key))
        .map((i) => applyRect(view.camera, i.rect)),
      ...board.overlays.filter((i) => view.present.has(i.key)).map((i) => i.rect),
    ];
    const height = union(rects)?.height ?? 0;
    return {
      beatId: view.beatId,
      ofBoard: ratio(height, board.frame.height),
      ofFrame: ratio(height, canvas),
      boardOfFrame: ratio(board.frame.height, canvas),
    };
  });
}

function ratio(a: number, b: number): number {
  return b > 0 ? a / b : 0;
}

// ── Labels over cards ────────────────────────────────────────────────────────────────────────

/** A label counts as drawn over a card past this share of its own area. */
export const LABEL_OVERLAP_MIN_SHARE = 0.15;

export type LabelOverlap = {
  beatId: string;
  /** The connector or pinned element whose text is covered. */
  label: string;
  text: string;
  /** Solid elements it is drawn over, with the share of the label's area each covers. */
  over: { key: string; share: number }[];
};

/**
 * Labels drawn over cards at each beat's key frame (U8: a connector's midpoint label across two
 * leaf cards, with no `overlap` or `text_covered` warning). Checks a connector's label (placed
 * as `Connector.tsx` draws it: centred on the connector's box, its baseline `space.sm` above the
 * path's middle) and every pinned element against the beat's present solid elements other than
 * its host.
 */
export function labelOverlaps(
  spec: Spec,
  theme: Theme,
  registries: Registries = DEFAULT_REGISTRIES,
): LabelOverlap[] {
  return keyViews(spec, theme, registries).flatMap((view) => {
    const board = view.layout.chain.board;
    const items = new Map(
      view.world.flatMap((w) => (w.kind === 'primitive' ? [[w.key, w] as const] : [])),
    );
    const present = board.items.filter((p) => view.present.has(p.key));
    const solids = present.filter((p) => p.role === 'solid');
    return present.flatMap((placed) => {
      const item = items.get(placed.key);
      const label = item ? labelOf(item, placed, theme) : undefined;
      if (!item || !label) return [];
      const hosts = new Set(pinHosts(item));
      const over = solids.flatMap((s) => {
        if (s.key === placed.key || hosts.has(s.key)) return [];
        const share = coverShare(label.rect, s.rect);
        return share >= LABEL_OVERLAP_MIN_SHARE ? [{ key: s.key, share: round2(share) }] : [];
      });
      return over.length > 0
        ? [{ beatId: view.beatId, label: placed.key, text: label.text, over }]
        : [];
    });
  });
}

type Label = { rect: Rect; text: string };

function labelOf(item: WorldItem & { kind: 'primitive' }, placed: PlacedItem, theme: Theme) {
  if (placed.role === 'pin') return { rect: placed.rect, text: firstText(item) } satisfies Label;
  if (item.definition.id !== 'connector' || !placed.path) return undefined;
  const text = (item.props as { label?: unknown }).label;
  return typeof text === 'string' && text.trim() ? connectorLabel(text, placed, theme) : undefined;
}

/** The connector's label as `Connector.tsx` draws it (`connectorLabelRect`), in canvas px. */
function connectorLabel(text: string, placed: PlacedItem, theme: Theme): Label {
  const box = connectorLabelRect(text, boxOf(placed), placed.path ?? [], theme);
  return {
    text,
    rect: {
      x: placed.rect.x + box.x * placed.scale,
      y: placed.rect.y + box.y * placed.scale,
      width: box.width * placed.scale,
      height: box.height * placed.scale,
    },
  };
}

function pinHosts(item: WorldItem & { kind: 'primitive' }): string[] {
  const refs = item.definition.elementRefs?.(item.props) ?? [];
  return refs.filter((r) => r.pin !== undefined).map((r) => hostKey(item.key, r.id));
}

/** A pattern's inner element refs are namespaced like their own key (`<instance>/<id>`). */
function hostKey(key: string, id: string): string {
  const slash = key.lastIndexOf('/');
  return slash < 0 ? id : `${key.slice(0, slash)}/${id}`;
}

function firstText(item: WorldItem & { kind: 'primitive' }): string {
  return propLeaves(item.definition, item.props).find((l) => l.kind === 'text')?.value as string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ── Generic stand-ins ────────────────────────────────────────────────────────────────────────

/** Words that name a slot rather than the thing in it ("row", "item 2", "key_b"). */
const PLACEHOLDER_WORDS = [
  'row',
  'rows',
  'item',
  'items',
  'value',
  'values',
  'val',
  'data',
  'key',
  'keys',
  'node',
  'nodes',
  'entry',
  'entries',
  'record',
  'records',
  'thing',
  'things',
  'object',
  'field',
  'element',
  'foo',
  'bar',
  'baz',
  'qux',
  'placeholder',
  'sample',
  'text',
  'label',
  'name',
  'id',
];

const PLACEHOLDER = new RegExp(
  `^(?:[a-z]|\\d{1,2}|(?:${PLACEHOLDER_WORDS.join('|')})(?:[ _-]?(?:\\d{1,2}|[a-z]))?)$`,
  'i',
);

/** A board reads as placeholders from this many slot-like texts. */
export const STAND_IN_MIN_TEXTS = 2;

export type BoardText = {
  beatId: string;
  /** Texts the Generator wrote on the beat's new elements and patterns (script items left out). */
  texts: number;
  /** Those that name a slot ("A", "row", "item 2"). */
  placeholders: string[];
  /** A text shares a word or number with the video's running example. */
  mentionsExample: boolean;
  /**
   * A text draws one of the plan's example literals word for word (`exampleLiterals`). Always
   * false while no beat carries them; `mentionsExample` is the proxy to read instead.
   */
  showsExample: boolean;
  /** `placeholders.length >= STAND_IN_MIN_TEXTS`. */
  standIn: boolean;
};

/**
 * The concrete values the plan marks for its beats to show (`story.beats[].exampleValues`),
 * deduped, in beat order. That field is the simpler-beginner plan's step (d) and is not in the
 * story schema yet, so this reads it tolerantly and gives nothing until it is: a report counting
 * boards by it falls back to `mentionsExample` meanwhile and needs no change when it lands.
 */
export function exampleLiterals(spec: Spec): string[] {
  const seen = new Map<string, string>();
  for (const beat of spec.story.beats) {
    for (const value of beatExampleValues(beat)) seen.set(value.toLowerCase(), value);
  }
  return [...seen.values()];
}

function beatExampleValues(beat: unknown): string[] {
  const value = (beat as { exampleValues?: unknown }).exampleValues;
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
}

/**
 * Generic stand-ins (U8: an index drawn as `"a": "row"` and leaves as A-F while the running
 * example was an ISBN lookup): per beat, the board texts the Generator wrote that name a slot,
 * and whether any text names the running example.
 */
export function boardTexts(spec: Spec, registries: Registries = DEFAULT_REGISTRIES): BoardText[] {
  const example = exampleWords(spec.story.runningExample ?? '');
  const literals = exampleLiterals(spec);
  return spec.scenes.map((scene) => {
    const texts = generatorTexts(scene, registries);
    const placeholders = texts.filter((t) => PLACEHOLDER.test(t.trim()));
    return {
      beatId: scene.beatId,
      texts: texts.length,
      placeholders,
      mentionsExample: texts.some((t) => words(t).some((w) => example.has(w))),
      showsExample: texts.some((t) => literals.some((literal) => containsPhrase(t, literal))),
      standIn: placeholders.length >= STAND_IN_MIN_TEXTS,
    };
  });
}

type Scene = Spec['scenes'][number];

function generatorTexts(scene: Scene, registries: Registries): string[] {
  const fromElements = (scene.elements ?? []).flatMap((el) => {
    const definition = registries.primitives.get(el.primitive);
    if (!definition) return [];
    const scripted = (SCRIPT_PRIMITIVES as Record<string, string>)[el.primitive];
    return propLeaves(definition, el.props ?? {}).flatMap((leaf) =>
      leaf.kind === 'text' && leaf.path[0] !== scripted ? [leaf.value] : [],
    );
  });
  const fromPatterns = (scene.patterns ?? []).flatMap((p) => {
    const definition = registries.patterns.get(p.pattern);
    if (!definition) return [];
    return paramLeaves(definition, p.params ?? {}).flatMap((leaf) =>
      leaf.kind === 'text' ? [leaf.value] : [],
    );
  });
  return [...fromElements, ...fromPatterns];
}

const STOPWORDS = new Set(
  'a an and the of in on at to for by with from into one its it is are was were that this than then who what which when where how per each every'.split(
    ' ',
  ),
);

/** Content words (3+ letters) and numbers of the running example, lower case. */
function exampleWords(text: string): Set<string> {
  return new Set(words(text).filter((w) => !STOPWORDS.has(w) && (w.length >= 3 || /\d/.test(w))));
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

// ── Thin continuing beats ────────────────────────────────────────────────────────────────────

export type ThinBeat = {
  beatId: string;
  /** What the beat adds: each pinned element as `<primitive>: <its text>`. */
  adds: string[];
};

/**
 * Continuing beats whose only additions are pinned annotations (U8: the write cost, half the
 * angle, kept the B-tree board and added one tag). `beat_without_change` passes them, since a new
 * element counts as a change. A continuing beat that adds nothing is listed with no additions.
 */
export function thinContinuingBeats(
  spec: Spec,
  registries: Registries = DEFAULT_REGISTRIES,
): ThinBeat[] {
  return spec.scenes.flatMap((scene) => {
    if (!scene.continuesPrevious || (scene.patterns ?? []).length > 0) return [];
    const elements = scene.elements ?? [];
    const pinned = elements.every((el) => {
      const definition = registries.primitives.get(el.primitive);
      const parsed = definition?.propsSchema.safeParse(el.props ?? {});
      if (!definition || !parsed?.success) return false;
      return (definition.elementRefs?.(parsed.data) ?? []).some((r) => r.pin !== undefined);
    });
    if (!pinned) return [];
    return [
      {
        beatId: scene.beatId,
        adds: elements.map((el) => {
          const definition = registries.primitives.get(el.primitive);
          const text = definition
            ? propLeaves(definition, el.props ?? {}).find((l) => l.kind === 'text')?.value
            : undefined;
          return text ? `${el.primitive}: ${String(text)}` : el.primitive;
        }),
      },
    ];
  });
}
