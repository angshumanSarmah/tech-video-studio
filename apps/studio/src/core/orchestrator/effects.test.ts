import {
  primitivesBoardSpec,
  rateLimiterSpec,
  withFormat,
} from '@explainer-studio/renderer/fixtures';
import type { RunSettingsInput, VideoSpec } from '@explainer-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listRunAssetRequests } from '../db/repositories/asset-requests.ts';
import { listRunEventsOfTypes } from '../db/repositories/events.ts';
import { createRun, getRun } from '../db/repositories/runs.ts';
import { listSeries } from '../db/repositories/series.ts';
import { createTopic } from '../db/repositories/topics.ts';
import { createTestDb, TEST_APP_SETTINGS, type TestDb } from '../db/testing.ts';
import { getLatestSpecVersion } from '../db/repositories/spec-versions.ts';
import { readDataJson } from '../data-files.ts';
import { saveSpecVersion } from '../services/spec-versions.ts';
import { EFFECTS } from './effects.ts';

function newRun(settings: RunSettingsInput = {}) {
  return createRun(t.db, {
    app: TEST_APP_SETTINGS,
    topicId: createTopic(t.db, { title: 'Vaults' }).id,
    seriesId: listSeries(t.db)[0]!.id,
    settings,
  });
}

/** Runs the transition on the run's latest spec version and returns that version afterwards. */
function runBoardBacklog(runId: number) {
  const ctx = { tx: t.db, dataDir: t.dataDir, run: getRun(t.db, runId)!, advancePart: () => {} };
  expect(EFFECTS.board_backlog!(ctx, 'retime')).toBe('retime');
  const latest = getLatestSpecVersion(t.db, runId)!;
  return { latest, spec: readDataJson(t.dataDir, latest.jsonPath) as VideoSpec };
}

let t: TestDb;
beforeEach(() => {
  t = createTestDb();
});
afterEach(() => t.cleanup());

describe('board_backlog', () => {
  it("records the latest spec's asset requests in asset_requests, once per id", () => {
    const run = newRun();
    const spec = structuredClone(rateLimiterSpec) as VideoSpec;
    const scene = spec.scenes![0]!;
    scene.elements.push({
      id: 'vault',
      primitive: 'node_card',
      props: { title: 'Vault', icon: 'vault_door' },
    });
    scene.missingAssetRequests = [
      {
        assetId: 'vault_door',
        description: 'A round vault door.',
        family: 'security',
        closest: 'lock',
      },
    ];
    saveSpecVersion(t.db, t.dataDir, { runId: run.id, spec, createdBy: 'agent' });
    runBoardBacklog(run.id);
    runBoardBacklog(run.id);
    expect(listRunAssetRequests(t.db, run.id)).toEqual([
      expect.objectContaining({
        assetId: 'vault_door',
        beatIds: ['hook'],
        family: 'security',
        closest: 'lock',
        topicId: null,
      }),
    ]);
  });
});

/**
 * The card window only reads with a nearly empty board, and an `--auto` run shows nobody its
 * boards: with the scenes gate on auto, a card format the Director recommended is demoted to
 * `full` once a board holds more than `CARD_MAX_BOARD_UNITS` things at once. The rate limiter
 * fixture has two such boards (4 and 5); the primitives board has none.
 */
describe('board_backlog: the card format in an auto run', () => {
  const AUTO: RunSettingsInput = { autoApprove: { scenes: true } };

  function seedCard(settings: RunSettingsInput, spec = rateLimiterSpec) {
    const run = newRun(settings);
    saveSpecVersion(t.db, t.dataDir, {
      runId: run.id,
      spec: withFormat(spec, 'card'),
      createdBy: 'agent',
    });
    return run;
  }

  it('demotes a too-full card board to full, as the next version, with a warning', () => {
    const run = seedCard(AUTO);
    const { latest, spec } = runBoardBacklog(run.id);
    expect(spec.meta.format).toBe('full');
    expect(latest.version).toBe(2);
    expect(latest.note).toContain('bucket-intro (4), payoff (5)');
    expect(latest.note).toContain('more than 3 things at once');
    const warnings = listRunEventsOfTypes(t.db, run.id, ['log'])
      .map((e) => e.payload as { level: string; message: string })
      .filter((p) => p.level === 'warn')
      .map((p) => p.message);
    expect(warnings).toEqual([expect.stringContaining('Card format demoted to full')]);
  });

  it('runs once: the demoted spec is not card any more', () => {
    const run = seedCard(AUTO);
    runBoardBacklog(run.id);
    expect(runBoardBacklog(run.id).latest.version).toBe(2);
  });

  it('keeps the card when every board fits the window', () => {
    const run = seedCard(AUTO, primitivesBoardSpec);
    const { latest, spec } = runBoardBacklog(run.id);
    expect(spec.meta.format).toBe('card');
    expect(latest.version).toBe(1);
  });

  it("keeps the card the run itself asked for: it is the person's choice", () => {
    const run = seedCard({ ...AUTO, format: 'card' });
    expect(runBoardBacklog(run.id).spec.meta.format).toBe('card');
  });

  it('keeps the card when the scenes gate waits for a review', () => {
    const run = seedCard({ autoApprove: { scenes: false } });
    expect(runBoardBacklog(run.id).spec.meta.format).toBe('card');
  });
});
