import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAssetRegistry, DEFAULT_REGISTRIES } from '@explainer-studio/renderer/catalog';
import { getTheme, type Theme } from '@explainer-studio/renderer/theme';
import {
  BeatSceneSchema,
  GeneratorOutputSchema,
  ResearchNotesSchema,
  validateVideoSpec,
  type BeatScene,
  type GeneratorOutput,
} from '@explainer-studio/shared';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { OutputIssue } from '#core/agents/types.ts';
import { assetSeed } from '#core/assets/seed.ts';
import { generatorCheck, generatorSceneCheck, type GeneratorCheckDeps } from './check.ts';
import {
  boardFallback,
  chooseLayoutFallback,
  layoutCandidates,
  type CheckedAnswer,
} from './layout-fallback.ts';

const value = (id: string): GeneratorOutput =>
  GeneratorOutputSchema.parse({ elements: [{ id, primitive: 'tag', props: { text: id } }] });

const issue = (code: string, soft = false): OutputIssue => ({
  path: '$',
  code,
  message: code,
  ...(soft ? { soft: true } : {}),
});

const answer = (id: string, codes: string[], final = false): CheckedAnswer => ({
  value: value(id),
  issues: codes.map((c) => issue(c)),
  final,
});

describe('layoutCandidates', () => {
  it('is empty unless the last attempt failed on layout codes only', () => {
    expect(layoutCandidates([answer('a', ['text_too_small'])])).toEqual([]); // not final
    expect(
      layoutCandidates([
        answer('a', ['text_too_small']),
        answer('b', ['text_too_small', 'pin_unresolved'], true),
      ]),
    ).toEqual([]);
    expect(layoutCandidates([answer('a', ['script_text_missing'], true)])).toEqual([]);
    expect(layoutCandidates([answer('a', [], true)])).toEqual([]);
  });

  it('never counts soft issues, and orders by fewest failing issues, the later attempt on a tie', () => {
    const a = answer('a', ['text_too_small', 'overlap']);
    const b = answer('b', ['screen_number_not_in_notes']);
    const c = answer('c', ['text_too_small']);
    const d: CheckedAnswer = {
      ...answer('d', ['avoid_zone'], true),
      issues: [issue('avoid_zone'), issue('unknown_asset', true)],
    };
    expect(layoutCandidates([a, b, c, d]).map((x) => x.value.elements[0]?.id)).toEqual([
      'd',
      'c',
      'a',
    ]);
  });
});

const scene = (id: string): BeatScene =>
  BeatSceneSchema.parse({
    beatId: 'b2',
    kind: 'board',
    continuesPrevious: true,
    elements: [{ id, primitive: 'tag', props: { text: id } }],
  });

describe('chooseLayoutFallback', () => {
  const answers = [answer('a', ['text_too_small']), answer('b', ['text_too_small'], true)];

  it('keeps the best candidate that splits cleanly, marked as a split with its codes', () => {
    const chosen = chooseLayoutFallback(answers, {
      toScene: (v) => scene(v.elements[0]!.id),
      split: (s) => ({ scene: { ...s, continuesPrevious: false }, carried: ['host'] }),
    });
    expect(chosen?.fallback).toEqual({ kind: 'split', codes: ['text_too_small'] });
    expect(chosen?.scene).toMatchObject({ continuesPrevious: false, fallback: chosen?.fallback });
    expect(chosen?.scene.elements[0]?.id).toBe('b');
    expect(chosen?.carried).toEqual(['host']);
  });

  it('keeps the best attempt as it is when no split passes', () => {
    const chosen = chooseLayoutFallback(answers, {
      toScene: (v) => scene(v.elements[0]!.id),
      split: () => undefined,
    });
    expect(chosen?.fallback).toEqual({ kind: 'kept_best', codes: ['text_too_small'] });
    expect(chosen?.scene).toMatchObject({ continuesPrevious: true, fallback: chosen?.fallback });
  });

  it('does nothing when another code fails the last attempt', () => {
    const steps = {
      toScene: (v: GeneratorOutput) => scene(v.elements[0]!.id),
      split: () => undefined,
    };
    expect(
      chooseLayoutFallback([answer('a', ['overlap', 'unknown_element'], true)], steps),
    ).toBeUndefined();
  });
});

/**
 * reliability-1's Generator failures, each beat step's context (pinned spec, the boards drawn
 * before it, the plan's notes) and its three saved answers: runs 1 and 6 were continuing beats
 * that could not fit their board (split), run 5's beat4 a board too big on its own (kept_best).
 * Trimmed to what the check reads: the answers, the boards and the script of the beat's board as
 * saved; the other beats' narration a placeholder of the same length (timed word for word), their
 * on-screen items gone, the plan's prose and the notes' prose placeholders. The check gives the
 * same issues on every answer as on the saved context, before the fallback and after.
 */
const FixtureSchema = z.object({
  runId: z.number(),
  beatId: z.string(),
  beatIndex: z.number(),
  spec: z.unknown(),
  scenes: z.array(BeatSceneSchema.nullable()),
  notes: ResearchNotesSchema,
  answers: z.array(z.unknown()),
});

/** The approved library the batch ran with: the core set and the Lucide import. */
const registries = { ...DEFAULT_REGISTRIES, assets: buildAssetRegistry(assetSeed().assets) };

/** The stage the batch ran on, before the band trim gave boards more room. */
const batchTheme: Theme = (() => {
  const base = getTheme();
  const safeArea = { ...base.safeArea, hudBand: 200, headlineBand: 140, subtitleBand: 180 };
  return { ...base, id: `${base.id}-untrimmed`, safeArea: { ...safeArea, subtitleLift: 0 } };
})();

function fixture(name: string, theme: Theme = batchTheme) {
  const path = join(import.meta.dirname, 'fixtures', 'reliability-1', `${name}.json`);
  const raw = FixtureSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const spec = validateVideoSpec(raw.spec).spec;
  if (!spec) throw new Error(`${name}: invalid spec`);
  const deps: GeneratorCheckDeps = {
    spec,
    scenes: raw.scenes.map((s) => s ?? undefined),
    beatIndex: raw.beatIndex,
    notes: raw.notes,
    registries,
    theme,
  };
  const check = generatorCheck(deps);
  const last = raw.answers.length - 1;
  const answers = raw.answers.map((v, i): CheckedAnswer => {
    const final = i === last;
    return { value: GeneratorOutputSchema.parse(v), issues: check(v, { final }), final };
  });
  return { deps, answers, beatId: raw.beatId };
}

describe('boardFallback on reliability-1 (saved contexts and answers)', () => {
  it.each([
    ['run-1-b5_first_byte', ['viewer', 'pop', 'link_serve', 'regional_cache', 'origin']],
    ['run-6-beat-3', ['primary', 'replica', 'wal', 'repl_link']],
  ])(
    '%s: every answer fails on text_too_small; split onto a fresh board, it passes',
    (name, carried) => {
      const { deps, answers } = fixture(name);
      expect(answers).toHaveLength(3);
      expect(
        answers.every((a) => a.issues.some((i) => !i.soft && i.code === 'text_too_small')),
      ).toBe(true);

      const chosen = boardFallback(deps, answers);
      expect(chosen?.fallback).toEqual({ kind: 'split', codes: ['text_too_small'] });
      expect([...(chosen?.carried ?? [])].sort()).toEqual([...carried].sort());
      expect(chosen?.scene.continuesPrevious).toBe(false);
      expect(chosen?.scene.events[0]).toEqual({
        at: { type: 'word', index: 0 },
        action: 'enter',
        targets: chosen?.carried,
      });
      expect(generatorSceneCheck(deps, chosen!.scene).filter((i) => !i.soft)).toEqual([]);
    },
  );

  it('run-6-beat-3: on the trimmed stage, its last answer reads; only its stat card pin fails', () => {
    const { answers } = fixture('run-6-beat-3', getTheme());
    const codes = answers
      .at(-1)
      ?.issues.filter((i) => !i.soft)
      .map((i) => i.code);
    expect(codes).toEqual(['pin_host_refused']);
  });

  it('run-5-beat4: a first board too big on its own is kept as its best attempt', () => {
    const { deps, answers } = fixture('run-5-beat4');
    const chosen = boardFallback(deps, answers);
    expect(chosen?.fallback).toEqual({ kind: 'kept_best', codes: ['text_too_small'] });
    expect(chosen?.scene.continuesPrevious).toBe(false);
    expect(chosen?.carried).toBeUndefined();
  });
});
