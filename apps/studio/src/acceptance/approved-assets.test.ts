import {
  curatorCodeChecks,
  DEFAULT_REGISTRIES,
  SEED_ASSETS,
  specAssetUses,
  type Registries,
} from '@explainer-studio/renderer/catalog';
import { getTheme } from '@explainer-studio/renderer/theme';
import {
  DEFAULT_VIDEO_SETTINGS,
  validateVideoSpec,
  type VideoSpec,
} from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approvedRegistries } from '#core/assets/library.ts';
import { assetSeed, seedAssets } from '#core/assets/seed.ts';
import { approveDraft, createDraft } from '#core/services/asset-drafts.ts';
import { draftAnswer, draftRunner } from '#worker/agents/asset/testing.ts';
import { curateRound } from '#worker/agents/curator/testing.ts';
import { FIXTURE_WORDS_PER_SEC, fixtureTopic } from '#worker/agents/fixture-topics.ts';
import { generatorCheck } from '#worker/agents/generator/check.ts';
import {
  fixtureGeneratedSpec,
  fixtureScriptedSpec,
  recordedNotes,
  storeBoard,
} from '#worker/agents/generator/testing.ts';
import { decided, Harness } from './harness.ts';

/**
 * P1C.12: every check reads the approved library (`approvedRegistries`: the core seed, the
 * Lucide import, uploads, approved drafts), the same source as the final-render check. An
 * imported Lucide icon and an approved draft raise no `unknown_asset` in a gate 3 edit, the
 * Generator's check or the Curator's code checks; an id the library lacks still does. The test
 * DB seeds the core set plus one imported icon through the real import and seed path (the full
 * import would make each library load of the pipeline test about 80 ms slower).
 */

const UNKNOWN = 'not_in_library';

let h: Harness;
let imported: string;
let drafted: string;

beforeEach(async () => {
  h = new Harness('rate-limiter');
  imported = seedOneImport();
  drafted = await approvedDraft();
});
afterEach(() => h.cleanup());

/** One icon of the Lucide import that is not a core one, seeded as `db:migrate` seeds it. */
function seedOneImport(): string {
  const core = new Set(SEED_ASSETS.map((a) => a.id));
  const full = assetSeed();
  const icon = full.assets.find((a) => a.source.startsWith('lucide@') && !core.has(a.id));
  if (!icon) throw new Error('No imported icon outside the core set.');
  seedAssets(h.t.db, h.t.dataDir, {
    assets: [...SEED_ASSETS, icon],
    aliases: full.aliases,
    hash: `core and ${icon.id}`,
  });
  return icon.id;
}

/** A draft drawn (dry run) and approved; before any run, so the drafter runs its job alone. */
async function approvedDraft(): Promise<string> {
  const { row } = h.t.db.transaction((tx) =>
    createDraft(tx, { name: 'Example thread', family: 'dev', description: 'One line of work.' }),
  );
  await draftRunner(h.t.db, h.t.dataDir, [draftAnswer()]).next();
  h.t.db.transaction((tx) => approveDraft(tx, h.t.dataDir, row.id, { variant: 1 }));
  return row.id;
}

/** The spec with its first loose icons (each on another beat) set to `ids`, in order. */
function withIcons<S extends VideoSpec>(spec: S, ids: readonly string[]): S {
  const copy = structuredClone(spec);
  const beats = new Set<string>();
  const picked = specAssetUses(copy)
    .filter((u) => u.path[2] === 'elements' && !beats.has(u.beatId) && beats.add(u.beatId))
    .slice(0, ids.length);
  if (picked.length < ids.length) throw new Error('Not enough icon slots.');
  picked.forEach((use, i) => {
    const holder = use.path
      .slice(0, -1)
      .reduce<unknown>((node, key) => (node as Record<PropertyKey, unknown>)[key], copy);
    (holder as Record<PropertyKey, unknown>)[use.path.at(-1)!] = ids[i];
  });
  return copy;
}

/** The asset ids `unknown_asset` issues name. */
const unknownAssetIds = (issues: readonly { code: string; message: string }[]) =>
  issues.filter((i) => i.code === 'unknown_asset').map((i) => /"([^"]+)"/.exec(i.message)?.[1]);

describe('the approved library in every check', () => {
  it('a gate 3 edit: only an id the library lacks is unknown', async () => {
    const runId = await h.runUntilWaiting(
      { research: true, beat_sheet: true },
      curateRound('rate-limiter'),
    );
    const gate = await h.gate(runId, 'scenes');
    if (gate.content?.gate !== 'scenes') throw new Error('No spec at gate 3.');
    const edited = withIcons(gate.content.spec, [imported, drafted, UNKNOWN]);
    const res = await decided(
      await h.post(runId, 'scenes', {
        action: 'edit',
        subjectId: gate.subject!.id,
        content: edited,
      }),
    );
    expect(res.saved).not.toBeNull();
    expect(unknownAssetIds(res.issues)).toEqual([UNKNOWN]);
  });

  it('the Curator code checks: only an id the library lacks is unknown', () => {
    const spec = withIcons(fixtureGeneratedSpec('rate-limiter'), [imported, drafted, UNKNOWN]);
    const checks = (registries: Registries) =>
      curatorCodeChecks(spec, {
        theme: getTheme(),
        notes: recordedNotes('rate-limiter'),
        topicTitle: fixtureTopic('rate-limiter').topic.title,
        series: { name: 'System Design', label: 'SYSTEM DESIGN' },
        channelHandle: null,
        video: { ...DEFAULT_VIDEO_SETTINGS, wordsPerSec: FIXTURE_WORDS_PER_SEC },
        pauses: { beatGapSec: 0, landingSec: 0 },
        recent: { combos: [], patterns: [] },
        registries,
      });
    expect(unknownAssetIds(checks(approvedRegistries(h.t.db, h.t.dataDir)))).toEqual([UNKNOWN]);
    // The core set alone (what these checks used to read) does not know the two.
    expect(unknownAssetIds(checks(DEFAULT_REGISTRIES))).toEqual([imported, drafted, UNKNOWN]);
  });

  it('the Generator check: a board with an imported icon and an approved draft passes', () => {
    const spec = validateVideoSpec(fixtureScriptedSpec('rate-limiter')).spec!;
    const board = storeBoard();
    const icons = board.elements.filter((e) => e.primitive === 'node_card');
    icons[0]!.props = { ...icons[0]!.props, icon: imported };
    icons[1]!.props = { ...icons[1]!.props, icon: drafted };
    const check = (registries: Registries) =>
      generatorCheck({
        spec,
        scenes: [],
        beatIndex: 2,
        notes: recordedNotes('rate-limiter'),
        registries,
      })(board);

    expect(check(approvedRegistries(h.t.db, h.t.dataDir))).toEqual([]);
    // With the core set alone the check would ask for requests.
    const withSeedOnly = check(DEFAULT_REGISTRIES).map((i) => i.code);
    expect(withSeedOnly).toContain('unknown_asset');
    expect(withSeedOnly).toContain('asset_without_request');
  });
});
