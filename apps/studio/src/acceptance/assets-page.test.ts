import {
  BulkApproveResponseSchema,
  DraftListResponseSchema,
  EditAssetResponseSchema,
  LogoChangeResponseSchema,
  RunLogosResponseSchema,
  type MissingAssetRequest,
  type RenderableVideoSpec,
  type VideoSpec,
} from '@explainer-studio/shared';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDataJson } from '#core/data-files.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { getLatestSpecVersion } from '#core/db/repositories/spec-versions.ts';
import { assetRow } from '#core/services/asset-drafts.ts';
import { latestCuration } from '#core/services/curation.ts';
import { draftAnswer, DRAFT_SVGS, numberedDraftSvgs } from '#worker/agents/asset/testing.ts';
import { curateRound, reviewOf } from '#worker/agents/curator/testing.ts';
import { decided, Harness } from './harness.ts';

/**
 * The Assets page's API (Phase 1D U9, P1D.6): bulk approve on more than 20 drafts, the one a run
 * waiting at gate 3 asked for drawn in its stills at once; an approved asset's SVG edited, the
 * stills of the beats drawing it rendered again; and a run's logo slot filled with the user's
 * file, only the beat drawing it re-rendered, and emptied again.
 */

const UP_TO_SCENES = { research: true, beat_sheet: true };
const ID = 'phrasebook';
const REQUEST: MissingAssetRequest = {
  assetId: ID,
  description: 'An open phrasebook: a small book with a speech mark on its cover.',
  family: 'object',
  closest: 'globe',
};
/** Drafts asked for by hand, beside the run's own: 25 drafts in all. */
const BY_HAND = 24;

let h: Harness;
beforeEach(() => {
  h = new Harness('tokenizer');
});
afterEach(() => h.cleanup());

async function call(method: string, path: string, body?: unknown) {
  const res = await h.app.request(`/api${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  return { status: res.status, json: (await res.json()) as unknown };
}

function latestSpec(runId: number): VideoSpec {
  const latest = getLatestSpecVersion(h.t.db, runId)!;
  return readDataJson(h.t.dataDir, latest.jsonPath) as VideoSpec;
}

/** The assets each still of the beat was drawn with, every render so far. */
const drawnWith = (beatId: string) =>
  h.renders.stills
    .filter((s) => (s.inputProps as { beatId: string }).beatId === beatId)
    .map((s) => (s.inputProps as { assets: { id: string; kind: string }[] }).assets);

/** The beats the latest drain's worker drew stills of (each drain has its own fake engine). */
const stillsOf = () => h.renders.stills.map((s) => (s.inputProps as { beatId: string }).beatId);

/** A run waiting at gate 3 whose b6 card draws the new icon (drafted by the run). */
async function runAtScenes(): Promise<number> {
  h.useNewIcon({ b6: 'rare-card' }, REQUEST);
  const runId = h.start({ autoApprove: UP_TO_SCENES });
  await h.drain({ ...curateRound('tokenizer'), asset: [draftAnswer()] });
  expect(getRun(h.t.db, runId)?.pipelineStep).toBe('gate_scenes');
  return runId;
}

describe('bulk approve', () => {
  it('approves 25 drafts in one request, reports the ones it cannot, refreshes the run', async () => {
    const runId = await runAtScenes();
    for (let n = 0; n < BY_HAND; n++) {
      const body = { name: `Stamp ${n}`, family: 'object', description: `Rubber stamp ${n}.` };
      expect((await call('POST', '/assets/drafts', body)).status).toBe(202);
    }
    const answers = Array.from({ length: BY_HAND }, (_, n) => draftAnswer(numberedDraftSvgs(n)));
    await h.drain({ asset: answers });
    // One more, still queued: it cannot be approved while it is being drafted.
    const late = { name: 'Late stamp', family: 'object', description: 'A stamp not drawn yet.' };
    expect((await call('POST', '/assets/drafts', late)).status).toBe(202);

    const drafts = DraftListResponseSchema.parse((await call('GET', '/assets/drafts')).json);
    expect(drafts.items).toHaveLength(BY_HAND + 2);
    const ready = drafts.items.filter((d) => d.state === 'ready');
    expect(ready).toHaveLength(BY_HAND + 1);
    expect(ready.every((d) => d.variants.length === 3)).toBe(true);
    expect(drafts.items.find((d) => d.id === ID)?.requests).toMatchObject([
      { runId, beatIds: ['b6'] },
    ]);

    const items = [
      ...ready.map((d) => ({ id: d.id, variant: d.variants[1]!.number })),
      { id: 'late_stamp', variant: 1 },
      { id: 'nope', variant: 1 },
    ];
    const res = await call('POST', '/assets/drafts/bulk-approve', { items, note: 'Batch.' });
    expect(res.status).toBe(200);
    const bulk = BulkApproveResponseSchema.parse(res.json);
    expect(bulk.approved).toHaveLength(BY_HAND + 1);
    expect(bulk.failed).toEqual([
      { id: 'late_stamp', message: expect.stringContaining('being drafted') as unknown },
      { id: 'nope', message: 'Asset nope not found' },
    ]);
    expect(bulk.refreshed).toEqual([runId]);
    expect(assetRow(h.t.db, 'stamp_7')).toMatchObject({ status: 'approved', approvedVariant: 2 });
    expect(assetRow(h.t.db, 'stamp_7')!.notes.at(-1)).toMatchObject({ text: 'Batch.' });
    expect(assetRow(h.t.db, 'late_stamp')?.status).toBe('draft');
    const left = DraftListResponseSchema.parse((await call('GET', '/assets/drafts')).json);
    expect(left.items.map((d) => d.id)).toEqual(['late_stamp']);

    expect(getRun(h.t.db, runId)).toMatchObject({ status: 'running', pipelineStep: 'stills' });
    await h.drain({ asset: [draftAnswer(numberedDraftSvgs(BY_HAND))] });
    expect(drawnWith('b6').at(-1)).toContainEqual(
      expect.objectContaining({ id: ID, kind: 'library' }),
    );
    expect((await h.gate(runId, 'scenes')).waiting).toBe(true);
  });

  it('refuses a request it cannot read, and the same draft twice', async () => {
    const empty = await call('POST', '/assets/drafts/bulk-approve', { items: [] });
    expect(empty.status).toBe(400);
    const twice = await call('POST', '/assets/drafts/bulk-approve', {
      items: [
        { id: 'a', variant: 1 },
        { id: 'a', variant: 2 },
      ],
    });
    expect(twice.status).toBe(400);
  });
});

describe('editing an approved asset', () => {
  it('a new SVG is sanitized, marked edited, and the stills drawing it render again', async () => {
    const runId = await runAtScenes();
    await call('POST', `/assets/drafts/${ID}/approve`, { variant: 1 });
    await h.drain();
    const subject = (await h.gate(runId, 'scenes')).subject!.id;

    const tagsOnly = await call('PUT', `/assets/${ID}`, { tags: ['book', 'travel'] });
    expect(EditAssetResponseSchema.parse(tagsOnly.json)).toMatchObject({
      asset: { tags: ['book', 'travel'] },
      refreshed: [],
    });
    const svg = DRAFT_SVGS[2].replace('>', '><title>Phrasebook</title>');
    const saved = EditAssetResponseSchema.parse((await call('PUT', `/assets/${ID}`, { svg })).json);
    expect(saved.refreshed).toEqual([runId]);
    expect(saved.fixes.length).toBeGreaterThan(0);
    expect(saved.asset.source).toMatch(/^edited:drafted:/);
    expect(assetRow(h.t.db, ID)?.licence).toBe('LicenseRef-own');
    await h.drain();
    expect(stillsOf()).toEqual(['b6']);
    expect((await h.gate(runId, 'scenes')).subject!.id).toBe(subject);

    const again = EditAssetResponseSchema.parse((await call('PUT', `/assets/${ID}`, { svg })).json);
    expect(again.refreshed).toEqual([]);
    expect(again.asset.source).toBe(saved.asset.source);
  });

  it('refuses a draft, taken aliases, a refused SVG and an empty edit, writing nothing', async () => {
    await call('POST', '/assets/drafts', {
      name: 'Ledger',
      family: 'data',
      description: 'A book.',
    });
    expect((await call('PUT', '/assets/ledger', { tags: ['x'] })).status).toBe(409);
    expect((await call('PUT', '/assets/globe', { aliases: ['server'] })).status).toBe(400);
    const script = '<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>';
    const refused = await call('PUT', '/assets/globe', { svg: script });
    expect(refused.status).toBe(400);
    expect(assetRow(h.t.db, 'globe')?.source).toMatch(/^lucide@/);
    expect((await call('PUT', '/assets/globe', {})).status).toBe(400);
    expect((await call('PUT', '/assets/nope', { tags: ['x'] })).status).toBe(404);

    const check = await call('POST', '/assets/svg-check', { svg: script });
    expect(check).toMatchObject({ status: 200, json: { ok: false, svg: null } });
    const ok = await call('POST', '/assets/svg-check', { svg: DRAFT_SVGS[0] });
    expect(ok.json).toMatchObject({ ok: true, problems: [] });
  });
});

const SLOT = 'logo_acme';
const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect width="120" height="40" rx="6" fill="#1d4ed8"/></svg>';

/** The gate's spec with a logo slot declared and b6's card drawing it. */
function withLogoSlot(spec: VideoSpec): VideoSpec {
  return {
    ...spec,
    logos: [{ id: SLOT, label: 'Acme' }],
    scenes: spec.scenes?.map((scene) =>
      scene.beatId !== 'b6'
        ? scene
        : {
            ...scene,
            elements: scene.elements.map((e) =>
              e.id === 'rare-card' ? { ...e, props: { ...e.props, icon: SLOT } } : e,
            ),
          },
    ),
  };
}

function putLogo(runId: number, slot: string, name: string, body: string) {
  const form = new FormData();
  form.set('file', new File([body], name));
  return h.app.request(`/api/runs/${runId}/logos/${slot}`, { method: 'PUT', body: form });
}

describe('a run’s logo slots', () => {
  it('filled with the user’s file: only the beat drawing it renders again; emptied after', async () => {
    const runId = await h.runUntilWaiting(UP_TO_SCENES, curateRound('tokenizer'));
    const gate = await h.gate(runId, 'scenes');
    const spec = gate.content?.gate === 'scenes' ? gate.content.spec : null;
    await decided(
      await h.post(runId, 'scenes', {
        action: 'edit',
        subjectId: gate.subject!.id,
        content: withLogoSlot(spec!),
      }),
    );
    const earlier = latestCuration(h.t.db, h.t.dataDir, runId)!.report.review?.issues ?? [];
    const previous = earlier.map((_, i) => ({ id: `issue-${i + 1}`, status: 'not_fixed' }));
    const edited = latestSpec(runId) as RenderableVideoSpec;
    await h.drain({ curator: reviewOf(edited, [], previous) });
    const subject = (await h.gate(runId, 'scenes')).subject!.id;

    const listed = RunLogosResponseSchema.parse((await call('GET', `/runs/${runId}/logos`)).json);
    expect(listed).toMatchObject({
      editable: true,
      slots: [{ id: SLOT, label: 'Acme', path: null, beatIds: ['b6'], problem: null }],
    });

    const res = await putLogo(runId, SLOT, 'acme.svg', LOGO_SVG);
    expect(res.status).toBe(200);
    const filled = LogoChangeResponseSchema.parse(await res.json());
    expect(filled).toMatchObject({
      refreshed: true,
      slot: { path: `runs/${runId}/logos/${SLOT}.svg`, mime: 'image/svg+xml' },
    });
    expect(h.logs(runId).join('\n')).toContain(`Logo ${SLOT} filled with your file.`);
    await h.drain();
    expect(stillsOf()).toEqual(['b6']);
    expect(drawnWith('b6').at(-1)).toContainEqual(
      expect.objectContaining({ id: SLOT, kind: 'logo' }),
    );
    expect((await h.gate(runId, 'scenes')).subject!.id).toBe(subject);

    const script = '<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>';
    expect((await putLogo(runId, SLOT, 'acme.svg', script)).status).toBe(400);
    expect((await putLogo(runId, SLOT, 'acme.gif', 'GIF89a')).status).toBe(400);
    expect((await putLogo(runId, 'logo_other', 'a.svg', LOGO_SVG)).status).toBe(404);

    const removed = await call('DELETE', `/runs/${runId}/logos/${SLOT}`);
    expect(LogoChangeResponseSchema.parse(removed.json).slot.path).toBeNull();
    expect(existsSync(join(h.t.dataDir, `runs/${runId}/logos/${SLOT}.svg`))).toBe(false);
    await h.drain();
    expect((await h.gate(runId, 'scenes')).waiting).toBe(true);
  });
});
