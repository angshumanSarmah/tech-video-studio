import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { basename, join, relative } from 'node:path';
import {
  applyScriptEdits,
  AssetDetailDtoSchema,
  AssetListResponseSchema,
  BacklogListResponseSchema,
  DraftListResponseSchema,
  GATE_IDS,
  RunLogosResponseSchema,
  ExportListResponseSchema,
  GateDtoSchema,
  LlmCallDetailDtoSchema,
  LlmCallListResponseSchema,
  MemoryRuleListResponseSchema,
  PromptPackDtoSchema,
  StageAnswerCheckDtoSchema,
  UsageSummarySchema,
  narrationWords,
  regenerateRunsLine,
  RunDetailDtoSchema,
  RunListResponseSchema,
  SeriesListResponseSchema,
  SettingsDtoSchema,
  WorkerStatusDtoSchema,
  type GateDto,
  type GateId,
  type MissingAssetRequest,
  type RenderableVideoSpec,
  type RunDto,
  type VideoSpec,
} from '@explainer-studio/shared';
import { eq } from 'drizzle-orm';
import { chromium, type Page } from 'playwright-core';
import { loadConfig } from '#core/config.ts';
import { closeDatabase, dbPathFor, openDatabase } from '#core/db/client.ts';
import { listEventsSince } from '#core/db/repositories/events.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { getRunStep } from '#core/db/repositories/run-steps.ts';
import { listRunsByStatus } from '#core/db/repositories/runs.ts';
import { jobs } from '#core/db/schema.ts';
import { readGate } from '#core/services/gates.ts';
import { failJob } from '#core/services/jobs.ts';
import { latestScript } from '#core/services/script.ts';
import { ANALYST_RESPONSES_DIR } from '#worker/agents/analyst/testing.ts';
import { draftAnswer, numberedDraftSvgs } from '#worker/agents/asset/testing.ts';
import {
  REFERENCE_RESPONSES_DIR,
  seedBreakdown,
  seedNames,
} from '#worker/agents/reference/testing.ts';
import { boardWithSemantic, reviewOf } from '#worker/agents/curator/testing.ts';
import { topicDryRunFixtures, writeDryRunDir } from '#worker/agents/fixture-dry-run.ts';
import { fixtureResponsesDir } from '#worker/agents/fixture-topics.ts';
import { recordedInOrder, type DryRunResponse } from '#worker/llm/dry-run.ts';
import { argValue, assertScratchDir, defaultScratchDir, SCRATCH_MARKER } from './ui-scratch.ts';
import {
  lastEventId,
  readSeedStamp,
  seedProblem,
  seedSourceHash,
  writeSeedStamp,
} from './ui-seed-stamp.ts';

/**
 * `pnpm --filter @explainer-studio/studio ui:screens [--data-dir <dir>] [--out <dir>]`
 * (Phase 1D U1): serves the `ui:seed` scratch dir (refused unless `ui:seed` made it) with the
 * server, a dry-run worker (`ui-worker.ts`: narration timed by the topic's fixture, as the seed's
 * was) and Vite on their own ports (4321, 4320: next to a running `pnpm dev`),
 * then, in the installed Google Chrome (headless; `UI_SCREENS_CHROME` names another binary):
 * - screenshots each page built so far into `--out` (default `<DATA_DIR>/ui/screens`);
 * - light mode: `lightModeCheck` (the page's OS preference is dark): the sidebar switch, the
 *   choice kept through a reload and on `<html>` before the app mounts, System following the OS
 *   live, a still the same pixels in both modes; `runs-light`, `g3-light`, `settings-light`;
 * - the live check: a dry-run run started through the API shows up on the open Runs page and
 *   moves to gate 1 there, then is cancelled, all without a reload;
 * - New run (U2) and the run page (U3): `newRunCheck`, `runPageLiveCheck`, `runPageCapCheck`;
 * - run errors: `runErrorCheck`: only a failed run shows its error on Runs, its JSON paths
 *   named in words; resumed past it, the error shows only on the timeline's failed visit;
 * - G1 (U4): `researchGateCheck`: a run stops on a disagreement shown at the top, re-fetch and
 *   Researcher regenerate from the page (each feedback in the prompt file), a stale approve
 *   keeping the notes, a proposed rule accepted from its card;
 * - G2 (U4): `beatSheetGateCheck`: card edits saved as the user's plan, approved, and the
 *   Scriptwriter writing from it;
 * - G3 (U5): `scenesGateCheck`, on the seeded run waiting there: a board-only regenerate of one
 *   beat shows its outcome line and only that beat's still changes (every other ETag the same);
 *   a narration edit is timed again and the gate comes back on the re-timed beat;
 * - readability: findings by name, never a JSON path, cited chunks folded to their matching
 *   sentence (`readabilityCheck`, G1), version labels in gate headers, G3's still overlay
 *   (`stillOverlayCheck`);
 * - G3's missing assets (U5): `missingAssetsCheck`, on the same run: a new icon drafted by hand
 *   and drawn on two boards by an edit shows in the panel (beats, request, variants, sheet,
 *   suggestions); approving a variant from the page redraws the stills of exactly the beats
 *   drawing it (b3, b4 on b3's board, b6), on the same subject, the others keeping their ETag;
 * - G4 and Exports (U6): `draftGateCheck`, on the seeded run waiting at G4: a still seeks the
 *   player; a board-only regenerate of one beat renders only its clip again (the other clips'
 *   ETags the same) and the player loads the new draft; Approve final is followed to the export;
 *   Exports shows it with its poster, and its MP4 and SRT download byte for byte; G4's exported
 *   view shows its metadata;
 * - export metadata (P1D.9): `exportMetadataCheck`: on Exports, a picked title and an edited
 *   description and hashtags saved, both Copy buttons, a Regenerate whose new answer arrives
 *   live, and `studio exports metadata` printing it;
 * - the export player: `playerCheck`, on an exported run: its poster on Exports plays it (metadata
 *   loaded, the SRT's cues on a showing subtitles track, a seek that lands), Esc closes it; Watch
 *   on Runs opens the same player in place, a click outside closes it;
 * - Assets (U9): `assetsPageCheck`: 24 drafts queued through the API arrive live on the open
 *   page and are approved at once (Select all, Approve selected); the library's editor saves
 *   tags and an SVG; an SVG is uploaded and a new asset drafted from the Add tab;
 *   `logoSlotCheck`: a logo slot declared at G3 is filled from the run page, and only the beat
 *   drawing it gets a new still on the same subject;
 * - Memory (U10): `memoryCheck`: the seeded export's usage (kept whole), a rule proposed from
 *   G3's note arriving live and accepted as edited, G1's rule switched off and deleted, a rule
 *   added by hand, the window changed;
 * - References and Backlog (U11): `referencesCheck`: a seed's breakdown pasted on the page turns
 *   ready live and puts its buildable items in the Backlog (P1D.7's acceptance);
 *   `backlogCheck`: those names rank first (two references each), and planning the top one
 *   from the page plans its whole group;
 * - the local-only check over the real socket: a rebound Host, a foreign Origin (SSE) and a
 *   file outside the served folders are refused.
 * Exits 1 when a check fails. A seed serves one pass: a seed built from other code, or already
 * used (by an earlier pass or through `pnpm dev`), is refused up front (`ui-seed-stamp.ts`).
 */

const TOPIC = 'tokenizer';
const API_PORT = Number(argValue(process.argv, '--api-port') ?? 4321);
const WEB_PORT = Number(argValue(process.argv, '--web-port') ?? 4320);
const BASE = `http://localhost:${WEB_PORT}`;
const STARTUP_TIMEOUT_MS = 90_000;
const LIVE_TIMEOUT_MS = 120_000;

const real = loadConfig();
const studioDir = join(real.workspaceRoot, 'apps', 'studio');
const scratch = assertScratchDir(
  argValue(process.argv, '--data-dir') ?? defaultScratchDir(real.dataDir),
  real.dataDir,
);
const out = argValue(process.argv, '--out') ?? join(real.dataDir, 'ui', 'screens');
const failures: string[] = [];
/** Settings' Test voice plays its sample without a click on the player. */
const AUDIO_ARGS = ['--autoplay-policy=no-user-gesture-required'];

function check(ok: boolean, what: string): void {
  console.log(`  ${ok ? '✓' : '✗'} ${what}`);
  if (!ok) failures.push(what);
}

/**
 * Researcher calls this script causes: one per run it starts (the live check, New run, the run
 * page's live run, its cap run, the run errors' run, G1's, G2's and the external stage's runs),
 * the run page's rerun of research, and G1's re-fetch, regenerate and the regenerate sent
 * elsewhere for the stale approve.
 */
const RESEARCH_REPLAYS = 12;
/**
 * Director calls: the run page's live run after gate 1, its cap run once raised, G1's and G2's
 * runs (the external stage's Director answer is pasted: no call).
 */
const DIRECTOR_REPLAYS = 4;

/**
 * The worker's recordings: the topic's, each Researcher and Director answer repeated once per
 * call this script causes (a dry-run worker replays each recorded answer once; the seed's runs
 * are past them).
 */
function screensDryRunDir(): string {
  const repeated = (role: 'researcher' | 'director', times: number) => {
    const recorded = recordedInOrder(fixtureResponsesDir(role, TOPIC), role);
    return Array.from({ length: times }, () => recorded).flat();
  };
  const fixtures = topicDryRunFixtures(TOPIC);
  return writeDryRunDir(
    {
      ...fixtures,
      ...scenesAnswers(fixtures.generator as Record<string, DryRunResponse[]>),
      researcher: repeated('researcher', RESEARCH_REPLAYS),
      director: repeated('director', DIRECTOR_REPLAYS),
      // G3's missing asset, drafted by hand; then the Assets check's drafts and its page's draft.
      asset: [
        draftAnswer(),
        ...Array.from({ length: ASSET_DRAFTS + 1 }, (_, n) => draftAnswer(numberedDraftSvgs(n))),
      ],
      // G4's final (the recorded answer), then the metadata check's Regenerate.
      metadata: [...(fixtures.metadata as DryRunResponse[]), regeneratedMetadataAnswer()],
      // G1's proposal (the Analyst's first recorded answer, a Scriptwriter rule), then the
      // Memory check's from G3's board note (its second, a Generator rule).
      analyst: recordedInOrder(join(real.workspaceRoot, ANALYST_RESPONSES_DIR), 'analyst').slice(
        0,
        2,
      ),
      // The References check's pasted breakdown: the analyst's recorded answer for it.
      reference: recordedInOrder(
        join(real.workspaceRoot, REFERENCE_RESPONSES_DIR),
        'reference',
      ).slice(REFERENCE_ANSWER, REFERENCE_ANSWER + 1),
    },
    join(scratch, 'dry-run', 'screens'),
  );
}

/** Server, worker and Vite on the scratch dir, in their own process groups. */
function startApp(): ChildProcess[] {
  const log = openSync(join(out, 'ui-screens.log'), 'w');
  const env = {
    ...process.env,
    DATA_DIR: scratch,
    LLM_DRY_RUN_DIR: screensDryRunDir(),
    // Set but empty: `.env` does not fill it in, and the config reads it as unset.
    DEEPSEEK_API_KEY: '',
    PORT: String(API_PORT),
    WEB_PORT: String(WEB_PORT),
  };
  const run = (args: string[]) =>
    spawn('pnpm', ['exec', ...args], {
      cwd: studioDir,
      env,
      detached: true,
      stdio: ['ignore', log, log],
    });
  return [run(['tsx', 'src/server/index.ts']), run(['tsx', 'scripts/ui-worker.ts']), run(['vite'])];
}

function stopApp(children: readonly ChildProcess[]): void {
  for (const child of children) {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}

async function api<T>(path: string, parse: (body: unknown) => T, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, init);
  if (!res.ok)
    throw new Error(`${init?.method ?? 'GET'} ${path}: HTTP ${res.status} ${await res.text()}`);
  return parse(await res.json());
}

const listRuns = () => api('/runs', (b) => RunListResponseSchema.parse(b).items);

/** Waits for Vite, its proxy, the server and a dry-run worker holding the lock. */
async function waitForApp(): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  for (;;) {
    try {
      const worker = await api('/worker', (b) => WorkerStatusDtoSchema.parse(b));
      if (worker.state === 'running' && worker.holder?.llmMode === 'dry_run') return;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline)
      throw new Error(`The app did not start: see ${join(out, 'ui-screens.log')}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function shot(page: Page, name: string, fullPage = true): Promise<string> {
  const path = join(out, `${name}.png`);
  await page.screenshot({ path, fullPage });
  console.log(`  screenshot ${relative(real.workspaceRoot, path)}`);
  return path;
}

/** Waits for the browser to lay out and paint twice (after a viewport change). */
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/**
 * The whole page: the app scrolls inside <main>, so the viewport grows to <main>'s content (at
 * most 4,000 px), is shot as it is (a full-page capture after a resize repeats stale tiles), then
 * goes back.
 */
async function tallShot(page: Page, name: string): Promise<string> {
  const viewport = page.viewportSize()!;
  const height = await page.evaluate(() => {
    const main = document.querySelector('main');
    return main ? main.scrollHeight + (window.innerHeight - main.clientHeight) : 0;
  });
  const tall = Math.min(4000, Math.max(height, viewport.height));
  await page.setViewportSize({ width: viewport.width, height: tall });
  try {
    await settle(page);
    return await shot(page, name, false);
  } finally {
    await page.setViewportSize(viewport);
  }
}

/** A run's page once its timeline shows, shot whole. */
async function runShot(page: Page, run: RunDto | undefined, name: string): Promise<void> {
  if (!run) return;
  await page.goto(`${BASE}/runs/${run.id}`);
  await page.getByTestId('timeline').waitFor();
  await tallShot(page, name);
}

async function screenshots(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Pages:');
  await page.goto(`${BASE}/runs`);
  await page.getByTestId('run-row').first().waitFor();
  await page.getByTestId('live-state').filter({ hasText: 'live' }).waitFor();
  await shot(page, 'runs');
  await runShot(page, runs.find((r) => r.waitingGate === 'research') ?? runs[0], 'run-page');
  const atG2 = runs.find((r) => r.waitingGate === 'beat_sheet');
  if (atG2) {
    await page.goto(`${BASE}/runs/${atG2.id}/gates/beat_sheet`);
    await page.getByTestId('beat-sheet-gate').waitFor();
    await shot(page, 'g2', false);
    await tallShot(page, 'g2-full');
  }
  const atG3 = runs.find((r) => r.waitingGate === 'scenes');
  if (atG3) {
    await page.goto(`${BASE}/runs/${atG3.id}/gates/scenes`);
    await page.getByTestId('scenes-gate').waitFor();
    await shot(page, 'g3', false);
    const flagged = page.locator('[data-testid="scene-beat"]:has([data-testid="count-advisory"])');
    if ((await flagged.count()) > 0) await flagged.first().click();
    await tallShot(page, 'g3-full');
  }
  const atG1 = runs.find((r) => r.waitingGate === 'research');
  if (atG1) {
    await page.goto(`${BASE}/runs/${atG1.id}/gates/research`);
    await page.getByTestId('research-gate').waitFor();
    await shot(page, 'g1', false);
    await tallShot(page, 'g1-full');
  }
  await runShot(
    page,
    runs.find((r) => r.waitingGate === 'draft'),
    'run-page-g4',
  );
  await runShot(
    page,
    runs.find((r) => r.status === 'done'),
    'run-page-done',
  );
}

/** The status the Runs page shows for a run, or null while its row is not there. */
const shownStatus = (page: Page, runId: number) =>
  page
    .locator(`[data-testid="run-row"][data-run-id="${runId}"] [data-testid="run-status"]`)
    .textContent({ timeout: 100 })
    .catch(() => null);

/** Polls the page until `done` holds for the run's shown status, recording each one seen. */
async function watchStatus(
  page: Page,
  runId: number,
  seen: string[],
  done: (status: string) => boolean,
): Promise<boolean> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const status = (await shownStatus(page, runId))?.trim() ?? null;
    if (status && seen.at(-1) !== status) seen.push(status);
    if (status && done(status)) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

async function liveCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Live check (Runs page open, no reload):');
  await page.goto(`${BASE}/runs`);
  await page.getByTestId('live-state').filter({ hasText: 'live' }).waitFor();
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  const { topicId, seriesId } = runs[0]!;
  const settings = {
    autoApprove: { research: false, beat_sheet: false, scenes: false, draft: false },
    video: { wordsPerSec: 2.7 },
  };
  const started = Date.now();
  const created = await api('/runs', (b) => b as RunDto, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topicId, seriesId, settings }),
  });
  const seen: string[] = [];
  const reached = await watchStatus(page, created.id, seen, (s) => s === 'awaiting review');
  check(
    reached,
    `run ${created.id} reached gate 1 on the page: ${seen.join(' → ')} (${((Date.now() - started) / 1000).toFixed(1)} s)`,
  );
  await shot(page, 'runs-live');
  await api(`/runs/${created.id}/cancel`, (b) => b, { method: 'POST' });
  const cancelled = await watchStatus(page, created.id, seen, (s) => s === 'cancelled');
  check(cancelled, `the cancel showed live: ${seen.at(-1) ?? 'nothing'}`);
  const kept = await page.evaluate(
    () => (window as unknown as { __noReload?: boolean }).__noReload,
  );
  check(kept === true, 'the page never reloaded');
}

/** The first job a run queued, read from the scratch DB (the API lists no jobs yet). */
function firstJobType(runId: number): string | undefined {
  const db = openDatabase(dbPathFor(scratch));
  try {
    return listRunJobs(db, runId)[0]?.type;
  } finally {
    closeDatabase(db);
  }
}

/**
 * New run (U2): the form with a close earlier topic warned about while typing; a source the
 * server refuses (one request answered 400 by the browser, as every input the server refuses is
 * already stopped in the page) keeping the topic; then a run started from the page on the seeded
 * topic (its sources reused), which queues ingest and reaches gate 1 on the Runs list.
 */
async function newRunCheck(page: Page): Promise<void> {
  console.log('New run (real form, real submit):');
  await page.goto(`${BASE}/runs/new`);
  await page.getByTestId('title').fill('How an LLM tokenizer works');
  await page.getByTestId('similar-topics').waitFor();
  check(true, 'a close earlier topic is warned about while the title is typed');
  await page.getByTestId('angle').fill('why a leading space makes a different token');
  await page.getByTestId('add-url').click();
  await page.getByTestId('source-url').fill('https://example.com/tokenizer-notes');
  await page.getByTestId('add-file').setInputFiles({
    name: 'vocab-notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Vocabulary\n\nMerges learned from a training corpus.\n'),
  });
  await page.getByTestId('add-text').click();
  await page.getByTestId('source-text-title').fill('Team notes');
  await page
    .getByTestId('source-text')
    .fill('Measured: the same word splits differently mid-sentence.');
  await shot(page, 'new-run');

  // One refusal from the server, then the page as the person sees it.
  await page.route(
    '**/api/topics/*/sources',
    (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'bad_request',
            message:
              'HTTP 403: the site blocks automated access, so paste its text as a source instead.',
          },
        }),
      }),
    { times: 1 },
  );
  await page.getByTestId('submit').click();
  await page.getByTestId('submit-error').waitFor();
  const kept = await page.getByTestId('topic-created').textContent();
  check(
    Boolean(kept?.includes('created')),
    `a failed source keeps the topic: ${kept ?? 'no topic'}`,
  );
  // The app scrolls inside <main>, so a full-page shot is the viewport: bring the source in.
  await page.getByTestId('source-error').scrollIntoViewIfNeeded();
  await shot(page, 'new-run-source-failed');

  await page.goto(`${BASE}/runs/new`);
  await page.getByTestId('topic-existing').check();
  await page.getByTestId('topic-select').selectOption({ label: '#1 How an LLM tokenizer works' });
  await page.getByTestId('existing-sources').waitFor();
  // The form starts on the default profile (gates 1-3 on auto, the draft the one review); this
  // run reviews every gate, so it stops at gate 1 below.
  const onAuto = await Promise.all(
    GATE_IDS.map((gate) => page.getByTestId(`auto-${gate}`).isChecked()),
  );
  check(
    onAuto.join() === 'true,true,true,false',
    `the gate checkboxes start on the default profile: ${onAuto.join(', ')}`,
  );
  for (const gate of ['research', 'beat_sheet', 'scenes'] as const) {
    await page.getByTestId(`auto-${gate}`).setChecked(false);
  }
  await page.getByTestId('submit').click();
  await page.waitForURL(/\/runs\/\d+$/);
  const runId = Number(new URL(page.url()).pathname.split('/').at(-1));
  await page.getByTestId('run-summary').waitFor();
  check(firstJobType(runId) === 'ingest', `run ${runId} started from the page queued ingest first`);
  await shot(page, 'new-run-started');
  await page.goto(`${BASE}/runs`);
  const seen: string[] = [];
  const reached = await watchStatus(page, runId, seen, (st) => st === 'awaiting review');
  check(reached, `run ${runId} shows in Runs and reaches gate 1: ${seen.join(' → ')}`);
}

/** Starts a run on the seeded topic through the API (as New run would). */
function startRunViaApi(runs: readonly RunDto[], settings: Record<string, unknown>) {
  const { topicId, seriesId } = runs[0]!;
  const body = { topicId, seriesId, settings: { video: { wordsPerSec: 2.7 }, ...settings } };
  return api('/runs', (b) => b as RunDto, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A text on the page, trimmed, or null while it is not there. */
const textOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .textContent({ timeout: 100 })
    .then((t) => t?.trim() ?? null)
    .catch(() => null);

/** Polls a text on the page until `done` holds, recording each value seen. */
async function watchText(
  page: Page,
  selector: string,
  seen: string[],
  done: (text: string) => boolean,
): Promise<boolean> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const text = await textOf(page, selector);
    if (text && seen.at(-1) !== text) seen.push(text);
    if (text && done(text)) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

/** Opens a run's page and marks the window, so a reload would show. */
async function openLive(page: Page, runId: number): Promise<void> {
  await page.goto(`${BASE}/runs/${runId}`);
  await page.getByTestId('stream-state').filter({ hasText: 'open' }).waitFor();
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
}

const neverReloaded = (page: Page) =>
  page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload === true);

/** Approves gate 1 on its current subject through the API (as the CLI or another tab would). */
async function approveResearch(runId: number): Promise<void> {
  const gate = await api(`/runs/${runId}/gates/research`, (b) => b as { subject: { id: number } });
  await api(`/runs/${runId}/gates/research`, (b) => b, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'approve', subjectId: gate.subject.id }),
  });
}

const timelineSteps = (page: Page) =>
  page
    .getByTestId('timeline-step')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-step')).join(','));

/**
 * The run page (U3), with the page open and never reloaded: a dry-run run reaches gate 1; Rerun
 * from research (Advanced) runs the Researcher again ("ran 2×") back to gate 1; gate 1 approved
 * elsewhere moves the page on through the Director to gate 2; the Researcher's call opens in
 * the LLM call viewer; the run is cancelled from the page.
 */
async function runPageLiveCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Run page (live, no reload):');
  const created = await startRunViaApi(runs, {
    autoApprove: { research: false, beat_sheet: false, scenes: false, draft: false },
  });
  await openLive(page, created.id);
  const activity = '[data-testid="run-activity"]';
  const seen: string[] = [];
  await watchText(page, activity, seen, (t) => t.includes('waiting at G1'));

  await page.getByTestId('advanced').locator('summary').click();
  await page.getByTestId('rerun-from').selectOption('research');
  await page.getByTestId('rerun').click();
  const visits = await page
    .locator('[data-step="research"] [data-testid="step-visits"]')
    .filter({ hasText: 'ran 2×' })
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const back = await watchText(page, activity, seen, (t) => t.includes('waiting at G1'));
  check(visits && back, `rerun from research on the page: research ran 2×, back at gate 1`);

  await approveResearch(created.id);
  const reached = await watchText(page, activity, seen, (t) => t.includes('waiting at G2'));
  check(reached, `run ${created.id}'s page moved live: ${seen.join(' → ')}`);
  const steps = await timelineSteps(page);
  check(
    steps === 'ingest,research,gate_research,direct,gate_beat_sheet',
    `its timeline lists each step entered: ${steps}`,
  );
  await tallShot(page, 'run-live');

  await page.locator('[data-step="research"] [data-testid="timeline-toggle"]').click();
  await page.getByTestId('llm-call-row').first().click();
  await page.getByTestId('llm-call-response').waitFor();
  const response = (await page.getByTestId('llm-call-response').textContent()) ?? '';
  const messages = await page.getByTestId('llm-call-message').count();
  const cost = (await page.getByTestId('llm-call-cost').textContent())?.trim() ?? '';
  check(
    response.includes('"mechanism"') && messages >= 2,
    `the LLM viewer shows the recorded Researcher call: ${messages} messages, its answer, ${cost}`,
  );
  await page.getByTestId('llm-call-viewer').scrollIntoViewIfNeeded();
  await shot(page, 'run-llm-call');

  await page.getByTestId('cancel').click();
  await page.getByTestId('cancel-confirm').click();
  const cancelled = await page
    .locator('[data-testid="run-banner"][data-kind="cancelled"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const status = await textOf(page, '[data-testid="run-status"]');
  check(cancelled && status === 'cancelled', `cancel from the page: the run is ${status ?? '?'}`);
  check(await neverReloaded(page), 'the run page never reloaded');
}

/**
 * A run with a cap below the Director's cost (research goes through with nothing spent yet, the
 * Director's call is stopped) pauses at `direct`; raising the cap from the banner sends it on to
 * gate 2, without a reload.
 */
async function runPageCapCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Run page, cost cap (live, no reload):');
  const capped = await startRunViaApi(runs, {
    autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
    budget: { maxRunUsd: 0.000001 },
  });
  await openLive(page, capped.id);
  const seen: string[] = [];
  const paused = await watchText(page, '[data-testid="run-activity"]', seen, (t) =>
    t.includes('paused at direct'),
  );
  check(paused, `run ${capped.id} paused at the cap: ${seen.join(' → ')}`);
  await tallShot(page, 'run-paused');
  const offered = await page.getByTestId('cap-input').inputValue();
  await page.getByTestId('raise-cap').click();
  const resumed = await watchText(page, '[data-testid="run-activity"]', seen, (t) =>
    t.includes('waiting at G2'),
  );
  check(resumed, `raising the cap to $${offered} from the banner resumed it: ${seen.join(' → ')}`);
  await tallShot(page, 'run-resumed');
  check(await neverReloaded(page), 'the run page never reloaded');
}

/** Polls the API until the run's status is `status`. */
async function waitForStatus(runId: number, status: RunDto['status']): Promise<boolean> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const run = await api(`/runs/${runId}`, (b) => RunDetailDtoSchema.parse(b));
    if (run.status === status) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

/** An agent's invalid answer, as the LLM client words it: a plan path the page must name. */
const DIRECTOR_FAILURE = [
  'director output is still invalid after 2 repair attempts:',
  '- $.story.beats[1].intent: names "<example-term>" before the beat that introduces it.',
].join('\n');

/**
 * Fails a run's queued job as its handler would (the job claimed, then failed with `error`),
 * straight in the scratch DB: the run is paused, so the worker leaves the job alone.
 */
function failQueuedJob(runId: number, type: string, error: string): boolean {
  return withScratchDb((db) => {
    const job = listRunJobs(db, runId).find((j) => j.type === type && j.status === 'queued');
    if (!job) return false;
    db.update(jobs).set({ status: 'running' }).where(eq(jobs.id, job.id)).run();
    return failJob(db, { ...job, status: 'running' }, error, { failsRun: true }) !== undefined;
  });
}

/** Whether the run's row on the open Runs page shows an error, or null while it is not listed. */
const rowError = (page: Page, runId: number) =>
  textOf(page, `[data-testid="run-row"][data-run-id="${runId}"] [data-testid="run-error"]`);

/**
 * Run errors: a run capped below the Director's cost pauses at `direct`; its Director job is
 * failed (an invalid answer naming a plan path), so the Runs page shows the failure with the path
 * in words, and only on failed rows. Resumed, it pauses at the cap again (no call is made): the
 * row shows no error, and the run page keeps it on the direct step's failed first visit.
 */
async function runErrorCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Run errors (Runs list and run page):');
  const run = await startRunViaApi(runs, {
    autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
    budget: { maxRunUsd: 0.000001 },
  });
  check(await waitForStatus(run.id, 'paused'), `run ${run.id} paused at direct (its cap)`);
  check(failQueuedJob(run.id, 'direct', DIRECTOR_FAILURE), 'its Director job failed');
  await page.goto(`${BASE}/runs`);
  await page.getByTestId('live-state').filter({ hasText: 'live' }).waitFor();
  const shown = await rowError(page, run.id);
  check(
    shown !== null && shown.includes('Beat 2 · intent') && !shown.includes('$.'),
    `the failed run shows its error with the path in words: ${shown ?? 'nothing'}`,
  );
  const rows = await page
    .getByTestId('run-row')
    .evaluateAll((els) =>
      els.map((el) => [
        el.querySelector('[data-testid="run-status"]')?.textContent?.trim() ?? '',
        el.querySelector('[data-testid="run-error"]') !== null,
      ]),
    );
  const strays = rows.filter(([status, hasError]) => hasError && status !== 'failed');
  check(strays.length === 0, `only failed runs show an error (${rows.length} rows)`);
  await shot(page, 'runs-failed');

  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  await api(`/runs/${run.id}/resume`, (b) => b, { method: 'POST' });
  check(await waitForStatus(run.id, 'paused'), 'resumed, it paused at its cap again');
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while ((await rowError(page, run.id)) !== null && Date.now() < deadline) {
    await page.waitForTimeout(100);
  }
  check((await rowError(page, run.id)) === null, 'its row no longer shows the error, live');
  check(await neverReloaded(page), 'the Runs page never reloaded');

  await page.goto(`${BASE}/runs/${run.id}`);
  const step = page.locator('[data-testid="timeline-step"][data-step="direct"]');
  await step.getByTestId('timeline-toggle').click();
  await step.getByTestId('step-visit-list').locator('button').first().click();
  const visitError = await step
    .getByTestId('visit-error')
    .textContent({ timeout: 5_000 })
    .catch(() => null);
  check(
    visitError !== null && visitError.includes('Beat 2 · intent') && !visitError.includes('$.'),
    `the run page keeps it on the failed visit, in words: ${visitError?.trim() ?? 'nothing'}`,
  );
  const failedLine = step.getByTestId('job-log-line').filter({ hasText: 'failed:' });
  const logLine = await failedLine.textContent({ timeout: 5_000 }).catch(() => null);
  check(
    logLine !== null && logLine.includes('Beat 2 · intent') && !logLine.includes('$.'),
    `its job log names the path in words: ${logLine?.trim() ?? 'nothing'}`,
  );
  await tallShot(page, 'run-page-failed-visit');
  await api(`/runs/${run.id}/cancel`, (b) => b, { method: 'POST' });
}

const gateOf = (runId: number, gateId: GateId = 'research') =>
  api(`/runs/${runId}/gates/${gateId}`, (b) => GateDtoSchema.parse(b));

/** Polls the API until a gate (gate 1 by default) waits again on a subject other than `subjectId`. */
async function waitForNewSubject(
  runId: number,
  subjectId: number,
  gateId: GateId = 'research',
): Promise<GateDto | null> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const gate = await gateOf(runId, gateId);
    if (gate.waiting && gate.subject && gate.subject.id !== subjectId) return gate;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

/**
 * `waitForNewSubject` for a decision sent from the page, which stops as soon as the page shows
 * the decision's error (a refused or failed save), so a failure reads as itself, not a timeout.
 */
async function decisionLanded(
  page: Page,
  runId: number,
  subjectId: number,
  gateId: GateId,
): Promise<{ gate: GateDto | null; error: string | null }> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  const error = page.getByTestId('decision-error');
  while (Date.now() < deadline) {
    if (await error.isVisible()) return { gate: null, error: (await error.textContent()) ?? '' };
    const gate = await gateOf(runId, gateId);
    if (gate.waiting && gate.subject && gate.subject.id !== subjectId) return { gate, error: null };
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { gate: null, error: null };
}

/** The newest Researcher call's user message, as its prompt file holds it. */
async function lastResearcherPrompt(runId: number): Promise<string> {
  const calls = await api(`/runs/${runId}/llm-calls`, (b) => LlmCallListResponseSchema.parse(b));
  const last = calls.items.filter((c) => c.role === 'researcher').at(-1);
  if (!last) return '';
  const call = await api(`/llm-calls/${last.id}`, (b) => LlmCallDetailDtoSchema.parse(b));
  return call.messages?.find((m) => m.role === 'user')?.content ?? '';
}

/** Types a note, clicks an action on the page, and waits for gate 1 to wait on a new subject. */
async function regenerateFromPage(
  page: Page,
  runId: number,
  note: string,
  click: () => Promise<void>,
): Promise<{ moved: boolean; prompt: string }> {
  const before = (await gateOf(runId)).subject!.id;
  await page.getByTestId('gate-notes').fill(note);
  await click();
  const next = await waitForNewSubject(runId, before);
  const shown = next
    ? await page
        .getByTestId('gate-subject')
        .filter({ hasText: `research version ${next.subject!.version}` })
        .waitFor({ timeout: LIVE_TIMEOUT_MS })
        .then(() => true)
        .catch(() => false)
    : false;
  return { moved: shown, prompt: await lastResearcherPrompt(runId) };
}

/** The job types a run queued, in order, from the scratch DB. */
function jobTypes(runId: number): string[] {
  return withScratchDb((db) => listRunJobs(db, runId).map((j) => j.type));
}

/** Whether the open gate page shows a JSON path anywhere (it must not: only in tooltips). */
const showsJsonPath = (page: Page) =>
  page.locator('main').evaluate((main) => /\$\.|\$\[/.test((main as HTMLElement).innerText));

/**
 * G1's readability: findings link to their items by name, no JSON path shows on the page, and
 * a cited chunk folds to the sentence that matches its item (marked when opened), which for at
 * least one chunk is not the chunk's opening.
 */
async function readabilityCheck(page: Page): Promise<void> {
  const link = (await page.getByTestId('issue-jump').first().textContent()) ?? '';
  const tooltip = (await page.getByTestId('issue-jump').first().getAttribute('title')) ?? '';
  check(
    !link.includes('$') && tooltip.startsWith('$') && !(await showsJsonPath(page)),
    `findings link by name ("${link.trim()}"), the path only in the tooltip (${tooltip})`,
  );
  const excerpts = await page.getByTestId('cited-chunk').evaluateAll((chunks) =>
    chunks.map((c) => {
      const excerpt = c.querySelector('[data-testid="chunk-excerpt"]')?.textContent?.trim() ?? '';
      const text = c.querySelector('[data-testid="chunk-text"]')?.textContent ?? '';
      return {
        excerpt,
        opening: text.replace(/\s+/g, ' ').trim().startsWith(excerpt),
        // It starts where a sentence does: the chunk's start, a sentence end, a blank line.
        sentenceStart: (() => {
          const head = excerpt
            .slice(0, 30)
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            .replace(/\s+/g, '\\s+');
          const at = text.search(new RegExp(head));
          const before = at < 0 ? null : text.slice(0, at);
          return before !== null && /(^\s*|[.!?]["')\]]*\s+|\n[ \t]*\n\s*)$/.test(before);
        })(),
      };
    }),
  );
  const notOpening = excerpts.filter((e) => e.excerpt && !e.opening).length;
  const midSentence = excerpts.filter((e) => !e.sentenceStart).map((e) => e.excerpt.slice(0, 40));
  check(
    excerpts.length > 0 && notOpening > 0 && midSentence.length === 0,
    `cited chunks fold to their matching sentence: ${notOpening} of ${excerpts.length} not the chunk's opening, ${midSentence.length} starting mid-sentence${midSentence.length ? `: ${midSentence.join(' | ')}` : ''}`,
  );
  const shown = page
    .getByTestId('cited-chunk')
    .filter({ has: page.getByTestId('chunk-match') })
    .first();
  await shown.locator('summary').click();
  await shown.scrollIntoViewIfNeeded();
  const markVisible = await shown.getByTestId('chunk-text').evaluate((box) => {
    const mark = box.querySelector('[data-testid="chunk-match"]');
    if (!mark) return false;
    const b = box.getBoundingClientRect();
    const m = mark.getBoundingClientRect();
    return m.top >= b.top - 1 && m.top < b.bottom;
  });
  check(markVisible, 'an opened chunk shows its marked sentence inside the box');
  await shot(page, 'g1-cited-chunk', false);
  await shown.locator('summary').click();
}

const FEEDBACK_HEADING = '## FEEDBACK';
const REFETCH_NOTE = 'Read the first source again and keep only what it states.';
const REGENERATE_NOTE = 'Say how many tokens a typical English word takes.';
const STALE_NOTE = 'Name the source next to every number the video shows.';

/**
 * G1 (U4), with the page never reloaded: a run with auto-approve on and every disagreement
 * blocking (`disagreementBlocks: all`) stops at gate 1 on the recorded disagreement; the run
 * page's banner opens the gate, which shows it at the top. Re-fetch on a source row and
 * Regenerate the Researcher each run again with the note as feedback (in the prompt file). A
 * regenerate sent elsewhere while the page holds the old subject (its gate reloads answered with
 * the old payload) makes the page's approve a 409: the notice shows, the notes stay, and stay
 * after Reload. Approving with "Also propose a style rule" shows the Analyst's rule on a card,
 * accepted from it.
 */
async function researchGateCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('G1 research (live, no reload):');
  const run = await startRunViaApi(runs, {
    autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
    research: { disagreementBlocks: 'all' },
  });
  await openLive(page, run.id);
  const seen: string[] = [];
  const stopped = await watchText(page, '[data-testid="run-activity"]', seen, (t) =>
    t.includes('waiting at G1'),
  );
  await page.getByTestId('open-gate').click();
  await page.getByTestId('research-gate').waitFor();
  const top = await page.getByTestId('blocking-issue').first().getAttribute('data-code');
  const reason = (await page.getByTestId('blocking-issue').first().textContent()) ?? '';
  check(
    stopped && top === 'sources_disagree',
    `run ${run.id} (auto-approve on) stopped at G1 on the disagreement, shown at the top: ${reason.slice(0, 90)}…`,
  );
  await shot(page, 'g1-disagreement', false);
  await readabilityCheck(page);

  const refetch = await regenerateFromPage(page, run.id, REFETCH_NOTE, () =>
    page.getByTestId('refetch').first().click(),
  );
  const jobs = jobTypes(run.id);
  check(
    refetch.moved && jobs.join(',') === 'ingest,research,ingest,research',
    `re-fetch from the source row: ${jobs.join(' → ')}, the gate shows the new notes`,
  );
  check(
    refetch.prompt.includes(FEEDBACK_HEADING) && refetch.prompt.includes(REFETCH_NOTE),
    'the re-fetch note reached the Researcher’s prompt file as feedback',
  );

  const regenerate = await regenerateFromPage(page, run.id, REGENERATE_NOTE, () =>
    page.getByTestId('regenerate-researcher').click(),
  );
  check(
    regenerate.moved && regenerate.prompt.includes(REGENERATE_NOTE),
    'Regenerate the Researcher: run again, its feedback in the prompt file',
  );

  const stale = await gateOf(run.id);
  const gateUrl = `**/api/runs/${run.id}/gates/research`;
  await page.route(gateUrl, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: stale }) : route.continue(),
  );
  await page.getByTestId('gate-notes').fill(STALE_NOTE);
  await api(`/runs/${run.id}/gates/research`, (b) => b, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'regenerate', target: 'researcher' }),
  });
  const moved = await waitForNewSubject(run.id, stale.subject!.id);
  await page.getByTestId('approve').click();
  const notice = await page
    .getByTestId('conflict-notice')
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  const kept = (await page.getByTestId('gate-notes').inputValue()) === STALE_NOTE;
  check(
    moved !== null && notice && kept,
    `a stale approve (the gate moved to research version ${moved?.subject?.version ?? '?'}) shows the 409 notice and keeps the notes`,
  );
  await shot(page, 'g1-conflict', false);
  await page.unroute(gateUrl);
  await page.getByTestId('conflict-reload').click();
  const reloaded = await page
    .getByTestId('gate-subject')
    .filter({ hasText: `research version ${moved?.subject?.version ?? 0}` })
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  const keptAfter = (await page.getByTestId('gate-notes').inputValue()) === STALE_NOTE;
  const marked = await page.getByTestId('draft-stale').isVisible();
  check(
    reloaded && keptAfter && marked,
    'Reload shows the new subject with the notes still in the box, marked as written earlier',
  );

  await page.getByTestId('propose-rule').check();
  await page.getByTestId('approve').click();
  const ruled = await page
    .locator('[data-testid="proposal-card"][data-state="rule"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const proposed = ruled ? ((await page.getByTestId('proposal-rule').textContent()) ?? '') : '';
  await page
    .getByTestId('proposal-accept')
    .click({ timeout: 5_000 })
    .catch(() => undefined);
  const accepted = await page
    .getByTestId('proposal-status')
    .filter({ hasText: 'active' })
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  const active = await api('/memory/rules?status=active', (b) =>
    MemoryRuleListResponseSchema.parse(b),
  );
  check(
    ruled && accepted && active.items.some((r) => r.text === proposed.trim()),
    `the proposed rule was accepted from its card: "${proposed.trim()}"`,
  );
  await shot(page, 'g1-proposal', false);
  check(await neverReloaded(page), 'the run and gate pages never reloaded');
}

/** Reads the scratch DB once: whether a step is the user's, and the newest script's plan step. */
function withScratchDb<T>(read: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(dbPathFor(scratch));
  try {
    return read(db);
  } finally {
    closeDatabase(db);
  }
}

/** Polls the scratch DB until the run's Scriptwriter step is done; its plan step id, or null. */
async function scriptPlanStep(runId: number): Promise<number | null> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const step = withScratchDb((db) => latestScript(db, scratch, runId)?.input.directStepId);
    if (step !== undefined) return step;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

const G2_INTENT_TAIL = ' Keep the viewer on one example.';

/**
 * Sets a run's cost cap just above what it has spent: the Scriptwriter's call (about $0.02 as
 * recorded) still starts under it, and the run then pauses before the Generator's first call.
 * Narration is timed at once (fixture TTS), so a cancel alone would come too late.
 */
async function capAfterScript(runId: number): Promise<void> {
  const detail = await api(`/runs/${runId}`, (b) => RunDetailDtoSchema.parse(b));
  await api(`/runs/${runId}/settings`, (b) => b, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      settings: { budget: { maxRunUsd: detail.cost.video.spentUsd + 0.005 } },
    }),
  });
}

/**
 * G2 (U4), with the page never reloaded: a run waits at gate 2 and the run page's banner opens
 * it; the second beat's intent and the third's seconds are edited on their cards and saved as
 * one edit, which the gate then reviews as the user's step; approving it sends the run on, and
 * the Scriptwriter writes from that plan. Its cap is set just above its spend first, so it pauses
 * at the Generator (which would use the answers G3's check needs), and it is then cancelled.
 */
async function beatSheetGateCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('G2 beat sheet (live, no reload):');
  const run = await startRunViaApi(runs, {
    autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
  });
  await openLive(page, run.id);
  const seen: string[] = [];
  const reached = await watchText(page, '[data-testid="run-activity"]', seen, (t) =>
    t.includes('waiting at G2'),
  );
  await page.getByTestId('open-gate').click();
  await page.getByTestId('beat-sheet-gate').waitFor();
  const cards = await page.getByTestId('beat-card').count();
  check(reached && cards > 0, `run ${run.id}'s banner opened G2: ${cards} beat cards`);

  const before = await api(`/runs/${run.id}/gates/beat_sheet`, (b) => GateDtoSchema.parse(b));
  if (before.content?.gate !== 'beat_sheet') throw new Error('G2 has no plan');
  const [, second, third] = before.content.plan.story.beats;
  const intent = `${second!.intent}${G2_INTENT_TAIL}`;
  await page.locator(`[data-beat-id="${second!.id}"] [data-testid="beat-intent"]`).fill(intent);
  await page
    .locator(`[data-beat-id="${third!.id}"] [data-testid="beat-seconds"]`)
    .fill(String(third!.targetSec + 1));
  const waiting = (await page.getByTestId('inline-edit-bar').textContent()) ?? '';
  check(waiting.includes('2 beats changed'), 'two card edits wait in the save bar');
  await shot(page, 'g2-editing', false);
  await page.getByTestId('inline-save').click();
  const saved = await waitForNewSubject(run.id, before.subject!.id, 'beat_sheet');
  const userStep = saved
    ? withScratchDb((db) => getRunStep(db, saved.subject!.id)?.createdBy)
    : undefined;
  const plan = saved?.content?.gate === 'beat_sheet' ? saved.content.plan : null;
  await page
    .getByTestId('gate-subject')
    .filter({ hasText: `beat sheet version ${saved?.subject?.version ?? 0}` })
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const shown = await page
    .locator(`[data-beat-id="${second!.id}"] [data-testid="beat-intent"]`)
    .inputValue();
  const bar = await page.getByTestId('inline-edit-bar').count();
  check(
    userStep === 'user' &&
      plan?.story.beats[1]?.intent === intent &&
      plan.story.beats[2]?.targetSec === third!.targetSec + 1 &&
      shown === intent &&
      bar === 0,
    `the edit is the user's plan (beat sheet version ${saved?.subject?.version ?? '?'}), and the gate reviews it`,
  );
  await shot(page, 'g2-saved', false);
  const subject = (await page.getByTestId('gate-subject').textContent())?.trim() ?? '';
  check(
    !(await showsJsonPath(page)) && /^reviews beat sheet version \d+$/.test(subject),
    `G2 shows no JSON path; its header reads "${subject}"`,
  );

  await capAfterScript(run.id);
  await page.getByTestId('approve').click();
  const scriptFrom = await scriptPlanStep(run.id);
  check(
    scriptFrom !== null && scriptFrom === saved?.subject?.id,
    `approved, the run carried on: the Scriptwriter wrote from step #${scriptFrom ?? '?'}`,
  );
  await api(`/runs/${run.id}/cancel`, (b) => b, { method: 'POST' });
  check(await neverReloaded(page), 'the run and gate pages never reloaded');
}

/** The chat model the external stage check's answers come from. */
const EXTERNAL_LABEL = 'chatgpt';

/** The tokenizer's recorded beat sheet (the check pastes it fenced, with prose, as a chat would). */
function directorAnswer(): string {
  const recorded = recordedInOrder(fixtureResponsesDir('director', TOPIC), 'director');
  const content = recorded.at(-1)?.content;
  if (!content) throw new Error('No recorded Director answer');
  return content;
}

/** The plan with its first beat's intent left out: a schema issue the panel names in words. */
function brokenPlan(plan: string): string {
  const value = JSON.parse(plan) as { story: { beats: Record<string, unknown>[] } };
  delete value.story.beats[0]!['intent'];
  return JSON.stringify(value, null, 2);
}

const clipboardText = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** The page shot in light mode too (the sidebar switch), then back to the OS preference (dark). */
async function shotBothModes(page: Page, name: string): Promise<void> {
  await shot(page, name, false);
  await page.getByTestId('color-mode-light').click();
  await page.waitForFunction(() => document.documentElement.className === 'light');
  await shot(page, `${name}-light`, false);
  await page.getByTestId('color-mode-system').click();
  await page.waitForFunction(() => document.documentElement.className === 'dark');
}

/**
 * The external stage panel (P1D.11, P1C.14 E10), with the page open and never reloaded: a run
 * with the Director external waits at `direct` and the banner says so; Copy pack puts exactly
 * the API's frozen pack on the clipboard; a broken paste lists its issues by name (no JSON path)
 * and Copy fix message puts the API's fix message on the clipboard; the recorded plan pasted
 * fenced and imported moves the run on to G2 live, the timeline and G2's header marked
 * "external · chatgpt", and no Director call made. Shot in dark and light.
 */
async function externalStageCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('External stage (live, no reload):');
  const run = await startRunViaApi(runs, {
    autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
    external: { stages: ['direct'], label: EXTERNAL_LABEL },
  });
  await openLive(page, run.id);
  const seen: string[] = [];
  const waiting = await watchText(page, '[data-testid="run-activity"]', seen, (t) =>
    t.includes('external answer'),
  );
  await page.getByTestId('pack-size').waitFor({ timeout: LIVE_TIMEOUT_MS });
  const banner = await page.getByTestId('run-banner').getAttribute('data-kind');
  check(
    waiting && banner === 'input',
    `run ${run.id} waits at the Director for an external answer, the banner asks for it: ${seen.join(' → ')}`,
  );

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await page.getByTestId('copy-pack').click();
  const copied = await clipboardText(page);
  const pack = await api(`/runs/${run.id}/stages/direct/prompt-pack`, (b) =>
    PromptPackDtoSchema.parse(b),
  );
  const size = (await textOf(page, '[data-testid="pack-size"]')) ?? '';
  check(
    copied === pack.text && size.includes(pack.chars.toLocaleString('en-US')),
    `Copy pack puts the API's frozen pack on the clipboard: ${size}`,
  );
  const waitingBadge = await textOf(page, '[data-step="direct"] [data-testid="step-external"]');
  check(
    waitingBadge === `external · ${EXTERNAL_LABEL}`,
    `the timeline marks the waiting step "${waitingBadge}"`,
  );

  const plan = directorAnswer();
  const broken = brokenPlan(plan);
  await page.getByTestId('answer-box').fill(broken);
  await page.getByTestId('check-answer').click();
  await page.getByTestId('answer-issue').first().waitFor();
  const issues = await page.getByTestId('answer-issue').allTextContents();
  await page.getByTestId('copy-fix').click();
  const fix = await clipboardText(page);
  const expected = await api(
    `/runs/${run.id}/stages/direct/import`,
    (b) => StageAnswerCheckDtoSchema.parse(b),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: broken, checkOnly: true, stepId: pack.stepId }),
    },
  );
  check(
    issues.length > 0 && fix === expected.fixMessage && !(await showsJsonPath(page)),
    `a broken paste lists ${issues.length} issue(s) by name ("${issues[0]?.trim()}"), no JSON ` +
      'path, and Copy fix message gives the API’s fix message',
  );
  await page.getByTestId('external-stage-panel').scrollIntoViewIfNeeded();
  await shotBothModes(page, 'external-stage');

  await page
    .getByTestId('answer-box')
    .fill(`Here is the beat sheet:\n\`\`\`json\n${plan}\n\`\`\`\n`);
  await page.getByTestId('import-answer').click();
  const moved: string[] = [];
  const atG2 = await watchText(page, '[data-testid="run-activity"]', moved, (t) =>
    t.includes('waiting at G2'),
  );
  const doneBadge = await textOf(page, '[data-step="direct"] [data-testid="step-external"]');
  const calls = await api(`/runs/${run.id}/llm-calls`, (b) => LlmCallListResponseSchema.parse(b));
  const director = calls.items.filter((c) => c.role === 'director').map((c) => c.model);
  check(
    atG2 && doneBadge === `external · ${EXTERNAL_LABEL}` && director.join() === 'external:chatgpt',
    `Import and continue: the run moves on live to G2 (${moved.join(' → ')}), the Director's ` +
      `step marked "${doneBadge}", its one call ${director.join(', ')}`,
  );
  await page.getByTestId('open-gate').click();
  await page.getByTestId('beat-sheet-gate').waitFor();
  const header = await textOf(page, '[data-testid="gate-external"]');
  check(header === `external · ${EXTERNAL_LABEL}`, `G2's header marks the plan "${header}"`);
  await shotBothModes(page, 'g2-external');
  await api(`/runs/${run.id}/cancel`, (b) => b, { method: 'POST' });
  check(await neverReloaded(page), 'the run and gate pages never reloaded');
}

/** G3's beats: a board-only regenerate on one, a narration edit on another. */
const G3_BOARD_BEAT = 'b6';
const G3_BOARD_ELEMENT = 'rare-card';
const G3_BOARD_NOTE = 'Draw the rare card as the concept, not in the focus colour.';
const G3_EDIT_BEAT = 'b3';
const G3_NARRATION_TAIL = ' That is the whole trick.';

interface ScenesPlan {
  readonly spec: RenderableVideoSpec;
  /** The semantic the regenerate's board gives the element (another than it has now). */
  readonly semantic: string;
  readonly narration: string;
}

/**
 * What G3's check will do, read from the seeded run waiting there before the app starts, or
 * null.
 */
function scenesPlan(): ScenesPlan | null {
  return withScratchDb((db) => {
    const run = listRunsByStatus(db, ['awaiting_review']).find(
      (r) => r.pipelineStep === 'gate_scenes',
    );
    const content = run && readGate(db, scratch, run.id, 'scenes').content;
    if (content?.gate !== 'scenes') return null;
    const spec = content.spec as RenderableVideoSpec;
    const element = spec.scenes
      .find((s) => s.beatId === G3_BOARD_BEAT)
      ?.elements.find((e) => e.id === G3_BOARD_ELEMENT);
    const current = (element?.props as { semantic?: string } | undefined)?.semantic;
    const old = spec.script.find((b) => b.beatId === G3_EDIT_BEAT)?.narration ?? '';
    return {
      spec,
      semantic: current === 'concept' ? 'neutral' : 'concept',
      narration: `${old}${G3_NARRATION_TAIL}`,
    };
  });
}

/**
 * A quiet review of `spec` for one curate job: the claims pass, then the story pass with room for
 * its repairs. The seeded curation leaves review issues standing, so a scoped round's story pass
 * also owes a status per earlier issue: the quiet answer fails that twice and is taken on the
 * last, soft attempt, and the next job's answers must not be used up by those repairs.
 */
function quietReview(spec: RenderableVideoSpec) {
  const [claims, story] = reviewOf(spec);
  return [claims!, story!, story!, story!];
}

/**
 * G3's and G4's answers: each regenerated beat's new board (in place of the recording, which
 * would redraw it unchanged), queued per beat in the order the checks regenerate them, then the
 * Curator's quiet reviews in the order its rounds run: G3's regenerate's scoped round, its
 * narration edit's and the missing-assets check's icon edit's, then G4's regenerate's.
 */
function scenesAnswers(generator: Record<string, DryRunResponse[]>) {
  const plan = scenesPlan();
  const g4 = draftPlan();
  const boards: Record<string, DryRunResponse[]> = {};
  const board = (beatId: string, answer: DryRunResponse) => {
    boards[beatId] = [...(boards[beatId] ?? []), answer];
  };
  const curator: DryRunResponse[] = [];
  if (plan) {
    const edited = applyScriptEdits(plan.spec, { [G3_EDIT_BEAT]: { narration: plan.narration } });
    board(
      G3_BOARD_BEAT,
      boardWithSemantic(plan.spec, G3_BOARD_BEAT, G3_BOARD_ELEMENT, plan.semantic),
    );
    // The icon edit is a board-only change: the same narration and drawn values as the
    // narration edit's spec.
    curator.push(...quietReview(plan.spec), ...quietReview(edited), ...quietReview(edited));
  }
  if (g4) {
    board(G4_BOARD_BEAT, boardWithSemantic(g4.spec, G4_BOARD_BEAT, G4_BOARD_ELEMENT, g4.semantic));
    curator.push(...quietReview(g4.spec));
  }
  // The logo check's edit at G3 (a board-only change, last of all the checks).
  if (plan) {
    const edited = applyScriptEdits(plan.spec, { [G3_EDIT_BEAT]: { narration: plan.narration } });
    curator.push(...quietReview(edited));
  }
  if (curator.length === 0) return {};
  return { generator: { ...generator, ...boards }, curator };
}

/** Each still a gate shows, by beat, with the ETag the file route serves it with. */
async function stillETags(gate: GateDto): Promise<Record<string, string>> {
  const tags: Record<string, string> = {};
  for (const still of gate.stills) {
    const res = await fetch(`${BASE}/api/files/${still.path}`);
    await res.arrayBuffer();
    tags[still.beatId] = res.ok ? (res.headers.get('etag') ?? '') : `HTTP ${res.status}`;
  }
  return tags;
}

/** The beats whose still is served with another ETag (or is new, or gone). */
function changedStills(before: Record<string, string>, after: Record<string, string>): string[] {
  const beats = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...beats].filter((b) => before[b] !== after[b]);
}

const sceneBeat = (page: Page, beatId: string) =>
  page.locator(`[data-testid="scene-beat"][data-beat-id="${beatId}"]`);

/**
 * G3 (U5), on the seeded run waiting there, with the page never reloaded: the run page's banner
 * opens G3; a board note on one beat preselects "board" and says only the Generator runs; the
 * regenerate lands with its outcome line, and only that beat's still is served with a new ETag.
 * Then a narration edit on another beat is saved; the run times it again and the gate comes back
 * on the re-timed version, its new words timed.
 */
async function scenesGateCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('G3 scenes (live, no reload):');
  const run = runs.find((r) => r.waitingGate === 'scenes');
  const plan = scenesPlan();
  if (!run || !plan) {
    check(false, 'the seed has a run waiting at G3');
    return;
  }
  await openLive(page, run.id);
  await page.getByTestId('open-gate').click();
  await page.getByTestId('scenes-gate').waitFor();
  const before = await gateOf(run.id, 'scenes');
  const etags = await stillETags(before);
  const listed = await page.getByTestId('scene-beat').count();
  check(
    listed === plan.spec.story.beats.length && Object.keys(etags).length === listed,
    `run ${run.id}'s banner opened G3: ${listed} beats, ${Object.keys(etags).length} stills`,
  );

  await sceneBeat(page, G3_BOARD_BEAT).click();
  await page.getByTestId('gate-notes').fill(G3_BOARD_NOTE);
  const runsLine = await textOf(page, '[data-testid="regenerate-runs"]');
  const board = await page.getByTestId('regenerate-choice-board').isChecked();
  check(
    board && runsLine === regenerateRunsLine(G3_BOARD_BEAT, ['board']),
    `the note preselects the board: "${runsLine ?? ''}"`,
  );
  await shot(page, 'g3-regenerate', false);
  await page.getByTestId('regenerate-beat-send').click();
  const regenerated = await waitForNewSubject(run.id, before.subject!.id, 'scenes');
  const line = `↻ ${G3_BOARD_BEAT} board: changed`;
  const shown = await page
    .getByTestId('outcome-line')
    .filter({ hasText: line })
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(regenerated !== null && shown, `the regenerate landed: "${line}" on the page`);
  const changed = regenerated ? changedStills(etags, await stillETags(regenerated)) : [];
  check(
    changed.length === 1 && changed[0] === G3_BOARD_BEAT,
    `only ${G3_BOARD_BEAT}'s still changed (ETags): ${changed.join(', ') || 'none'}`,
  );
  await page
    .locator(`[data-testid="beat-still"][src*="v=${regenerated?.subject?.id ?? 0}"]`)
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  await shot(page, 'g3-regenerated', false);
  if (!regenerated) return;

  await page.getByTestId('gate-notes').fill('');
  await sceneBeat(page, G3_EDIT_BEAT).click();
  await page.getByTestId('beat-narration').fill(plan.narration);
  const bar = (await page.getByTestId('inline-edit-bar').textContent()) ?? '';
  check(bar.includes('1 beat changed'), 'the narration edit waits in the save bar');
  await shot(page, 'g3-editing', false);
  await page.getByTestId('inline-save').click();
  const saved = await decisionLanded(page, run.id, regenerated.subject!.id, 'scenes');
  if (saved.error !== null) check(false, `the narration edit was saved: "${saved.error}"`);
  const back = saved.gate;
  const spec = back?.content?.gate === 'scenes' ? back.content.spec : null;
  const timed = spec?.timing?.beats.find((b) => b.beatId === G3_EDIT_BEAT);
  const timedRight =
    spec?.script?.find((b) => b.beatId === G3_EDIT_BEAT)?.narration === plan.narration &&
    JSON.stringify(timed?.words.map((w) => w.text)) ===
      JSON.stringify(narrationWords(plan.narration));
  const version = back?.subject?.kind === 'spec_version' ? back.subject.version : 0;
  await page
    .getByTestId('gate-subject')
    .filter({ hasText: `scenes version ${version}` })
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  await sceneBeat(page, G3_EDIT_BEAT).click();
  const onPage = await page
    .getByTestId('beat-narration')
    .inputValue()
    .catch(() => '');
  check(
    timedRight && onPage === plan.narration && back?.waiting === true,
    `the edit was timed again and G3 came back on scenes version ${version}, the new words timed`,
  );
  await shot(page, 'g3-edited', false);
  await stillOverlayCheck(page);
  check(await neverReloaded(page), 'the run and gate pages never reloaded');
}

/** The missing-assets check's cards (beat → element): b3's board continues on b4. */
const G3_ICON_CARDS: Readonly<Record<string, string>> = { b3: 'merge', b6: 'rare-card' };
/** The beats whose stills draw the new icon. */
const G3_ICON_DRAWN = ['b3', 'b4', 'b6'];
const G3_ICON_DESCRIPTION = 'An open phrasebook: a small book with a speech mark on its cover.';

/** The new icon: a fresh seed's library has no row for it (`seedRefusal` refuses a used seed). */
const G3_ICON_ID = 'phrasebook';

/** The spec with each card drawn with `id`, and b3's board asking for it as a board would. */
function withNewIcon(spec: VideoSpec, id: string): VideoSpec {
  const request: MissingAssetRequest = {
    assetId: id,
    description: G3_ICON_DESCRIPTION,
    family: 'object',
    closest: 'globe',
  };
  return {
    ...spec,
    scenes: spec.scenes?.map((scene) => {
      const elementId = G3_ICON_CARDS[scene.beatId];
      if (!elementId) return scene;
      return {
        ...scene,
        elements: scene.elements.map((e) =>
          e.id === elementId ? { ...e, props: { ...e.props, icon: id } } : e,
        ),
        ...(scene.beatId === 'b3' ? { missingAssetRequests: [request] } : {}),
      };
    }),
  };
}

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** Polls the API until the draft has a round drawn and its sheet rendered. */
async function waitForDraft(id: string): Promise<boolean> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const asset = await api(`/assets/${id}`, (b) => AssetDetailDtoSchema.parse(b));
    if (asset.state === 'ready' && asset.sheetPath) return true;
    if (asset.state === 'failed') return false;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

/**
 * G3's missing assets (U5), on the run waiting there, the page open since `scenesGateCheck` and
 * never reloaded: a new icon is drafted by hand (the drafter's job has no run, so it goes first:
 * the page hears of its run's events only), then an edit draws two cards with it. The panel shows
 * it with its beats, request, variants, sheet and suggestions; approving a variant from the page
 * renders the stills again on the same subject, and only the beats drawing it get new ETags.
 */
async function missingAssetsCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('G3 missing assets (live, no reload):');
  const run = runs.find((r) => r.waitingGate === 'scenes');
  const before = run ? await gateOf(run.id, 'scenes') : null;
  const spec = before?.content?.gate === 'scenes' ? before.content.spec : null;
  if (!run || !before?.waiting || !spec) {
    check(false, 'the G3 run waits there again');
    return;
  }
  const id = G3_ICON_ID;
  await api('/assets/drafts', (b) => b, {
    ...postJson({ id, name: 'Phrasebook', family: 'object', description: G3_ICON_DESCRIPTION }),
  });
  check(await waitForDraft(id), `${id} drafted by hand: its variants and preview sheet`);

  await api(`/runs/${run.id}/gates/scenes`, (b) => b, {
    ...postJson({ action: 'edit', subjectId: before.subject!.id, content: withNewIcon(spec, id) }),
  });
  const back = await waitForNewSubject(run.id, before.subject!.id, 'scenes');
  const card = page.locator(`[data-testid="missing-asset"][data-asset-id="${id}"]`);
  const shown = await card
    .locator('[data-testid="draft-line"][data-state="ready"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const variants = await card.getByTestId('draft-variant').count();
  const suggestions = await card.getByTestId('swap-suggestion').count();
  const beats = (await card.getByTestId('missing-asset-beats').textContent()) ?? '';
  check(
    back !== null && shown && variants === 3 && suggestions > 0 && beats.includes('b4'),
    `the panel shows ${id}: ${variants} variants, ${suggestions} suggestions, "${beats.replace(/\s+/g, ' ').trim()}"`,
  );
  await page.getByTestId('missing-assets').scrollIntoViewIfNeeded();
  await shot(page, 'g3-missing-assets', false);
  await card.locator('details summary').click();
  await card.getByTestId('draft-sheet').waitFor();
  await page.getByTestId('missing-assets').screenshot({ path: join(out, 'g3-missing-sheet.png') });
  console.log(`  screenshot ${relative(real.workspaceRoot, join(out, 'g3-missing-sheet.png'))}`);
  if (!back) return;

  const etags = await stillETags(back);
  await card.getByTestId('approve-variant').first().click();
  const resolved = page.locator(`[data-testid="resolved-asset"][data-asset-id="${id}"]`);
  const done = await page
    .locator(`[data-testid="resolved-asset"][data-asset-id="${id}"][data-done="true"]`)
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const after = await gateOf(run.id, 'scenes');
  const changed = changedStills(etags, await stillETags(after)).sort();
  const followed = await resolved
    .getByTestId('redraw-beat')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-beat-id')).join(','));
  check(
    done && followed === G3_ICON_DRAWN.join(','),
    `the panel followed the stills of ${followed || 'nothing'} as they were drawn again`,
  );
  check(
    after.waiting && after.subject?.id === back.subject?.id,
    `G3 waits on the same subject (#${after.subject?.id ?? 0})`,
  );
  check(
    changed.join(',') === G3_ICON_DRAWN.join(','),
    `only ${G3_ICON_DRAWN.join(', ')} changed (ETags): ${changed.join(', ') || 'none'}`,
  );
  await page.getByTestId('missing-assets').scrollIntoViewIfNeeded();
  await shot(page, 'g3-asset-approved', false);
  check(await neverReloaded(page), 'the gate page never reloaded');
}

/**
 * G3's still opens full size from the beat's detail and from a list thumbnail; Esc or a click
 * closes it. No JSON path shows on the page.
 */
async function stillOverlayCheck(page: Page): Promise<void> {
  const overlay = page.getByTestId('still-overlay');
  await page.getByTestId('beat-still-open').click();
  await overlay.waitFor({ timeout: 5_000 });
  const src = (await overlay.locator('img').getAttribute('src')) ?? '';
  await shot(page, 'g3-still-full', false);
  await page.keyboard.press('Escape');
  const escClosed = await overlay
    .waitFor({ state: 'detached', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  await sceneBeat(page, 'b1').getByTestId('scene-beat-still').click();
  const thumbOpened = await overlay
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  await overlay.click();
  const clickClosed = await overlay
    .waitFor({ state: 'detached', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  check(
    src.includes('/stills/') && escClosed && thumbOpened && clickClosed,
    'a still opens full size from the detail and a thumbnail; Esc and a click close it',
  );
  check(!(await showsJsonPath(page)), 'G3 shows no JSON path');
}

/** G4's beat: a board-only regenerate on the seeded run waiting there (its clip alone renders). */
const G4_BOARD_BEAT = 'b6';
const G4_BOARD_ELEMENT = 'rare-card';
const G4_BOARD_NOTE = 'Draw the rare card in another colour, not in the focus colour.';
/** A beat the stills strip seeks to. */
const G4_SEEK_BEAT = 'b3';
/** The final renders at 1080x1920 @ 30 fps: allow it minutes. */
const FINAL_TIMEOUT_MS = 15 * 60_000;

interface DraftPlan {
  readonly runId: number;
  readonly spec: RenderableVideoSpec;
  /** The semantic the regenerate's board gives the element (another than it has now). */
  readonly semantic: string;
}

/** What G4's check will do, read from the seeded run waiting there before the app starts. */
function draftPlan(): DraftPlan | null {
  return withScratchDb((db) => {
    const run = listRunsByStatus(db, ['awaiting_review']).find(
      (r) => r.pipelineStep === 'gate_draft',
    );
    const content = run && readGate(db, scratch, run.id, 'draft').content;
    if (!run || content?.gate !== 'draft') return null;
    const spec = content.spec as RenderableVideoSpec;
    const element = spec.scenes
      .find((s) => s.beatId === G4_BOARD_BEAT)
      ?.elements.find((e) => e.id === G4_BOARD_ELEMENT);
    const current = (element?.props as { semantic?: string } | undefined)?.semantic;
    return { runId: run.id, spec, semantic: current === 'concept' ? 'neutral' : 'concept' };
  });
}

/** Each beat's draft clip, with the ETag the file route serves it with (one byte fetched). */
async function clipETags(runId: number, beatIds: readonly string[]) {
  const tags: Record<string, string> = {};
  for (const beatId of beatIds) {
    const res = await fetch(`${BASE}/api/files/runs/${runId}/beats/${beatId}.draft.mp4`, {
      headers: { range: 'bytes=0-0' },
    });
    await res.arrayBuffer();
    tags[beatId] = res.ok ? (res.headers.get('etag') ?? '') : `HTTP ${res.status}`;
  }
  return tags;
}

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Waits for the page's player to load the draft's metadata (a new `src` loads again). */
const playerReady = (page: Page) =>
  page.getByTestId('draft-player').evaluate(
    (el) =>
      new Promise<boolean>((done) => {
        const video = el as HTMLVideoElement;
        if (video.readyState >= 1) return done(true);
        video.addEventListener('loadedmetadata', () => done(true), { once: true });
        setTimeout(() => done(false), 15_000);
      }),
  );

/**
 * G4 and Exports (U6), on the seeded run waiting at G4, with the page never reloaded: the run
 * page's banner opens G4; a still seeks the player to its beat; a board-only regenerate of one
 * beat renders only that beat's clip again (every other clip's ETag the same) and the player
 * loads the new draft; Approve final follows the render to its export; Exports lists it with its
 * poster, and its MP4 and SRT download byte for byte as they are on disk.
 */
async function draftGateCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('G4 draft and Exports (live, no reload):');
  const run = runs.find((r) => r.waitingGate === 'draft');
  const plan = draftPlan();
  if (!run || !plan || plan.runId !== run.id) {
    check(false, 'the seed has a run waiting at G4');
    return;
  }
  const beatIds = plan.spec.story.beats.map((b) => b.id);
  await openLive(page, run.id);
  await page.getByTestId('open-gate').click();
  await page.getByTestId('draft-gate').waitFor();
  const before = await gateOf(run.id, 'draft');
  const clips = await clipETags(run.id, beatIds);
  const src = (await page.getByTestId('draft-player').getAttribute('src')) ?? '';
  const markers = await page.getByTestId('beat-marker').count();
  check(
    src.includes(`v=${before.subject!.id}`) &&
      (await playerReady(page)) &&
      markers === beatIds.length &&
      Object.values(clips).every((tag) => !tag.startsWith('HTTP')),
    `run ${run.id}'s banner opened G4: the draft plays, ${markers} beat markers, ${beatIds.length} clips`,
  );
  await page.locator(`[data-testid="draft-still"][data-beat-id="${G4_SEEK_BEAT}"]`).click();
  const at = await page
    .getByTestId('draft-player')
    .evaluate((el) => (el as HTMLVideoElement).currentTime);
  const start = plan.spec.timing?.beats.find((b) => b.beatId === G4_SEEK_BEAT)?.startSec ?? -1;
  check(
    Math.abs(at - start) < 0.1,
    `${G4_SEEK_BEAT}'s still seeks the player to its start: ${at.toFixed(2)} s`,
  );
  check(!(await showsJsonPath(page)), 'G4 shows no JSON path');
  await shot(page, 'g4', false);
  await tallShot(page, 'g4-full');

  await page.locator(`[data-testid="draft-still"][data-beat-id="${G4_BOARD_BEAT}"]`).click();
  await page.getByTestId('gate-notes').fill(G4_BOARD_NOTE);
  const runsLine = await textOf(page, '[data-testid="regenerate-runs"]');
  check(
    runsLine === regenerateRunsLine(G4_BOARD_BEAT, ['board']),
    `the note preselects the board: "${runsLine ?? ''}"`,
  );
  await page.getByTestId('regenerate-beat-send').click();
  const regenerated = await waitForNewSubject(run.id, before.subject!.id, 'draft');
  const changed = regenerated ? changedStills(clips, await clipETags(run.id, beatIds)) : [];
  check(
    changed.length === 1 && changed[0] === G4_BOARD_BEAT,
    `the regenerate rendered only ${G4_BOARD_BEAT}'s clip again (ETags): ${changed.join(', ') || 'none'}`,
  );
  const reloaded =
    regenerated !== null &&
    (await page
      .locator(`[data-testid="draft-player"][src*="v=${regenerated.subject!.id}"]`)
      .waitFor({ timeout: LIVE_TIMEOUT_MS })
      .then(() => playerReady(page))
      .catch(() => false));
  const outcome = `↻ ${G4_BOARD_BEAT} board: changed`;
  const shown = await page.getByTestId('outcome-line').filter({ hasText: outcome }).isVisible();
  check(reloaded && shown, `the player loaded the new draft; "${outcome}" on the page`);
  await shot(page, 'g4-regenerated', false);
  if (!regenerated) return;

  await page.getByTestId('gate-notes').fill('');
  const approve = page.getByTestId('approve');
  check(
    (await approve.textContent())?.trim() === 'Approve final',
    'G4 approves as "Approve final"',
  );
  await approve.click();
  const following = await page
    .getByTestId('final-render')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  await page
    .getByTestId('final-progress')
    .filter({ hasText: '%' })
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .catch(() => undefined);
  await shot(page, 'g4-final-rendering', false);
  const started = Date.now();
  const exported = await page
    .getByTestId('final-export')
    .waitFor({ timeout: FINAL_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const [item] = await api(
    `/exports?runId=${run.id}`,
    (b) => ExportListResponseSchema.parse(b).items,
  );
  check(
    following && exported && item !== undefined,
    `Approve final: the page followed the final (${Math.round((Date.now() - started) / 1000)} s after the first progress) to ${item?.mp4Path ?? 'no export'}`,
  );
  const panel = page.getByTestId('export-metadata');
  const g4Metadata = await page
    .locator('[data-testid="export-metadata"][data-status="ready"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(
    g4Metadata &&
      (await panel.getByTestId('metadata-title-input').count()) === 3 &&
      item?.metadata?.status === 'ready',
    `G4's exported view shows the export's metadata: 3 titles, "${item?.metadata?.titles[0] ?? 'none'}" first`,
  );
  await shot(page, 'g4-exported', false);
  if (!item) return;

  await page.getByTestId('final-export-link').click();
  const row = page.locator(`[data-testid="export-row"][data-run-id="${run.id}"]`);
  await row.waitFor();
  const posterWidth = await row.getByTestId('export-thumbnail').evaluate(
    (el) =>
      new Promise<number>((done) => {
        const img = el as HTMLImageElement;
        if (img.complete) return done(img.naturalWidth);
        img.addEventListener('load', () => done(img.naturalWidth), { once: true });
        img.addEventListener('error', () => done(0), { once: true });
      }),
  );
  check(
    posterWidth > 0 && item.thumbnailPath !== null,
    `Exports lists it with its poster (${posterWidth} px wide)`,
  );
  await shot(page, 'exports', false);

  const downloads = join(out, 'downloads');
  mkdirSync(downloads, { recursive: true });
  for (const [testId, rel] of [
    ['download-mp4', item.mp4Path],
    ['download-srt', item.srtPath],
  ] as const) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      row.getByTestId(testId).click(),
    ]);
    const saved = join(downloads, download.suggestedFilename());
    await download.saveAs(saved);
    const onDisk = join(scratch, rel);
    check(
      download.suggestedFilename() === basename(rel) && sha256(saved) === sha256(onDisk),
      `${testId}: ${download.suggestedFilename()} is the file on disk byte for byte (${statSync(saved).size} bytes)`,
    );
  }
  check(await neverReloaded(page), 'the run, gate and Exports pages never reloaded');
}

/** The regenerate's answer: told apart from the recorded one by its first title. */
const REGENERATED_TITLE = 'Why the same word gets new token counts';

function regeneratedMetadataAnswer(): DryRunResponse {
  return {
    content: JSON.stringify({
      titles: [REGENERATED_TITLE, 'How text turns into tokens', 'Budget in tokens, not words'],
      description:
        'How a tokenizer cuts text into tokens, and why counts change with spaces and capitals.\n' +
        'Sources: A field guide to subword merges; glyphcut; Field notes: counting tokens before you pay for them',
      hashtags: ['#tokenizer', '#ai', '#llm', '#shorts'],
    }),
  };
}

/**
 * Export metadata (P1D.9) on Exports, for G4's export, with the page never reloaded: a title
 * picked, the description and hashtags edited and saved (`edited`); Copy title and Copy
 * description + hashtags put exactly that on the clipboard; Regenerate is queued and the
 * worker's new answer arrives live; `studio exports metadata` prints it.
 */
async function exportMetadataCheck(page: Page): Promise<void> {
  console.log('Export metadata (live, no reload):');
  const items = await api('/exports', (b) => ExportListResponseSchema.parse(b).items);
  const item = items.find((e) => e.metadata?.status === 'ready');
  if (!item) {
    check(false, "an export with metadata (G4's final)");
    return;
  }
  const row = page.locator(`[data-testid="export-row"][data-run-id="${item.runId}"]`);
  const panel = row.getByTestId('export-metadata');
  await panel.waitFor();
  const titles = await panel
    .getByTestId('metadata-title-input')
    .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  check(
    JSON.stringify(titles) === JSON.stringify(item.metadata!.titles),
    `Exports shows its 3 title options: ${titles.map((t) => `"${t}"`).join(', ')}`,
  );

  await panel.getByTestId('metadata-title-pick').nth(1).check();
  const description = `${item.metadata!.description}`.replace(
    /^([^\n]*)/,
    '$1 Edited on the page.',
  );
  await panel.getByTestId('metadata-description').fill(description);
  await panel.getByTestId('metadata-hashtags').fill('#tokenizer #ai #shorts');
  await panel.getByTestId('metadata-save').click();
  await row.locator('[data-testid="export-metadata"][data-status="edited"]').waitFor({
    timeout: LIVE_TIMEOUT_MS,
  });
  const saved = (await api('/exports', (b) => ExportListResponseSchema.parse(b).items)).find(
    (e) => e.id === item.id,
  )?.metadata;
  check(
    saved?.status === 'edited' &&
      saved.chosenTitle === 1 &&
      saved.description === description &&
      saved.hashtags.join(' ') === '#tokenizer #ai #shorts',
    `a picked title, an edited description and hashtags are saved as "edited"`,
  );
  await shot(page, 'exports-metadata', false);

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await panel.getByTestId('metadata-copy-title').click();
  const copiedTitle = await clipboard();
  await panel.getByTestId('metadata-copy-description').click();
  const copiedDescription = await clipboard();
  check(
    copiedTitle === item.metadata!.titles[1] &&
      copiedDescription === `${description}\n\n#tokenizer #ai #shorts`,
    `Copy title copies the picked one ("${copiedTitle}"); Copy description adds the hashtags`,
  );

  const [queued] = await Promise.all([
    page.waitForResponse((res) => res.url().endsWith(`/exports/${item.id}/metadata/regenerate`)),
    panel.getByTestId('metadata-regenerate').click(),
  ]);
  const ready = await row
    .locator('[data-testid="export-metadata"][data-status="ready"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const first = ready ? await panel.getByTestId('metadata-title-input').first().inputValue() : '';
  check(
    queued.status() === 202 && ready && first === REGENERATED_TITLE,
    `Regenerate: queued (${queued.status()}), then the worker's new answer live ("${first}")`,
  );

  const cli = spawnSync('pnpm', ['studio', 'exports', 'metadata', String(item.id)], {
    cwd: real.workspaceRoot,
    env: { ...process.env, DATA_DIR: scratch },
    encoding: 'utf8',
  });
  check(
    cli.status === 0 && cli.stdout.includes(`* 1. ${REGENERATED_TITLE}`),
    `studio exports metadata ${item.id} prints it, the picked title marked`,
  );
  check(await neverReloaded(page), 'Exports never reloaded');
}

/** Where the player seeks to, as a share of the video's length. */
const SEEK_SHARE = 0.6;

interface PlayerState {
  readonly src: string;
  readonly duration: number;
  readonly cues: number;
  readonly trackMode: string;
}

/** The open player's video as it is now (no named functions inside: tsx would wrap them). */
const readPlayer = (page: Page) =>
  page.getByTestId('export-video').evaluate((el): PlayerState => {
    const video = el as HTMLVideoElement;
    const track = video.textTracks[0];
    return {
      src: video.currentSrc,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      cues: track?.cues?.length ?? 0,
      trackMode: track?.mode ?? 'none',
    };
  });

/** The open player's video once its metadata and subtitle cues have loaded (or 20 s passed). */
async function playerState(page: Page): Promise<PlayerState> {
  const deadline = Date.now() + 20_000;
  let state = await readPlayer(page);
  while (!(state.duration > 0 && state.cues > 0) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    state = await readPlayer(page);
  }
  return state;
}

/** Seeks the open player to `share` of its length; where it landed, once a frame is there. */
async function seekPlayer(page: Page, share: number): Promise<{ target: number; at: number }> {
  return page.getByTestId('export-video').evaluate(
    (el, s) =>
      new Promise<{ target: number; at: number }>((done) => {
        const video = el as HTMLVideoElement;
        video.pause();
        const target = video.duration * s;
        const timer = setTimeout(() => done({ target, at: -1 }), 10_000);
        video.addEventListener(
          'seeked',
          () => {
            clearTimeout(timer);
            done({ target, at: video.readyState >= 2 ? video.currentTime : -1 });
          },
          { once: true },
        );
        video.currentTime = target;
      }),
    share,
  );
}

const detached = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .waitFor({ state: 'detached', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);

/**
 * The export player on an exported run: Exports' poster opens it with the MP4 from the file
 * route, the SRT's cues on a hidden subtitles track (the captions are burned in; CC turns it
 * on) and a seek that lands; Esc closes it. Watch
 * on Runs opens the same video in place, and a click outside it closes it.
 */
async function playerCheck(page: Page): Promise<void> {
  console.log('Export player:');
  const run = (await listRuns()).find((r) => r.exportId !== null);
  const [item] = run
    ? await api(`/exports?runId=${run.id}`, (b) => ExportListResponseSchema.parse(b).items)
    : [];
  check(run !== undefined && item !== undefined, `an exported run to play (${run?.id ?? 'none'})`);
  if (!run || !item) return;

  await page.goto(`${BASE}/exports`);
  await page
    .locator(`[data-testid="export-row"][data-run-id="${run.id}"]`)
    .getByTestId('export-play')
    .click();
  await page.getByTestId('export-player').waitFor({ timeout: 5_000 });
  const state = await playerState(page);
  check(
    state.src !== '' && new URL(state.src).pathname === `/api/files/${item.mp4Path}`,
    `the poster plays ${item.mp4Path} from the file route`,
  );
  check(
    state.duration > 0 && Math.abs(state.duration - item.durationSec) < 1,
    `its metadata loads (${state.duration.toFixed(1)} s; exported ${item.durationSec} s)`,
  );
  check(
    state.cues > 0 && state.trackMode === 'hidden',
    `its SRT loads as a hidden subtitles track, off until CC (${state.cues} cues, ${state.trackMode})`,
  );
  const seek = await seekPlayer(page, SEEK_SHARE);
  check(
    seek.at >= 0 && Math.abs(seek.at - seek.target) < 0.5,
    `a seek to ${seek.target.toFixed(1)} s lands at ${seek.at.toFixed(1)} s`,
  );
  await shot(page, 'export-player', false);
  await page.keyboard.press('Escape');
  check(await detached(page, 'export-player'), 'Esc closes the player');

  await page.goto(`${BASE}/runs`);
  await page.locator(`[data-testid="watch-export"][data-run-id="${run.id}"]`).click();
  await page.getByTestId('export-player').waitFor({ timeout: 5_000 });
  const fromRuns = await playerState(page);
  check(
    fromRuns.src === state.src && fromRuns.duration > 0 && new URL(page.url()).pathname === '/runs',
    'Watch on Runs opens the same video in place',
  );
  await page.mouse.click(8, 8);
  check(await detached(page, 'export-player'), 'a click outside the video closes it');
}

const SETTINGS_LONG_LABEL = 'DISTRIBUTED SYSTEMS AND DATABASES';
const SETTINGS_PACE = '2.8';

const putJsonInit = (body: unknown): RequestInit => ({
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const readSettingsDto = () => api('/settings', (b) => SettingsDtoSchema.parse(b));
const resolvedOf = (runId: number) =>
  api(`/runs/${runId}`, (b) => RunDetailDtoSchema.parse(b).resolvedSettings);

/**
 * U7: Settings. A model and a pace saved from the page reach a run started after (and not one
 * started before); a series label too long for the HUD is refused with its room on the page;
 * Test voice plays the worker's sample; a save naming a key is refused and changes nothing. The
 * settings and the series are put back afterwards, so the next ui:screens starts the same.
 */
async function settingsCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Settings check:');
  const original = (await readSettingsDto()).settings;
  const series = await api('/series', (b) => SeriesListResponseSchema.parse(b).items);
  const older = runs.find((r) => r.waitingGate === 'research') ?? runs[0]!;
  try {
    await page.goto(`${BASE}/settings`);
    await page.getByTestId('api-key-status').waitFor();
    await tallShot(page, 'settings');
    const keyText = (await textOf(page, '[data-testid="api-key"]')) ?? '';
    check(
      keyText.includes('not edited here'),
      `the key shows only its status: "${keyText.slice(0, 60)}…"`,
    );
    check((await page.getByTestId('api-key').locator('input').count()) === 0, 'no key input');

    await page.locator('#setting-llm-models-director').selectOption('deepseek-flash');
    await page.locator('#setting-video-wordsPerSec').fill(SETTINGS_PACE);
    await page.getByTestId('settings-save').click();
    await page.getByTestId('settings-saved').waitFor();
    const saved = (await readSettingsDto()).settings;
    check(
      saved.llm.models.director === 'deepseek-flash' && saved.video.wordsPerSec === 2.8,
      `saved: director ${saved.llm.models.director}, ${saved.video.wordsPerSec} words/s`,
    );
    const { topicId, seriesId } = older;
    const next = await api('/runs', (b) => b as RunDto, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topicId, seriesId }),
    });
    const [after, before] = await Promise.all([resolvedOf(next.id), resolvedOf(older.id)]);
    await api(`/runs/${next.id}/cancel`, (b) => b, { method: 'POST' });
    check(
      after.llm.models.director === 'deepseek-flash' && after.video.wordsPerSec === 2.8,
      `the next run's snapshot: director ${after.llm.models.director}, ${after.video.wordsPerSec} words/s`,
    );
    check(
      before.llm.models.director === original.llm.models.director,
      `run ${older.id}, started before, keeps director ${before.llm.models.director}`,
    );

    const card = page.getByTestId('series-ai');
    await card.getByTestId('series-label').fill(SETTINGS_LONG_LABEL);
    await card.getByTestId('series-save').click();
    await card.getByTestId('series-refusal').waitFor();
    const refusal = (await card.getByTestId('series-refusal').textContent()) ?? '';
    check(
      /leaves \d+ px \(about \d+ characters\) for the video title/.test(refusal),
      `a too-long series label is refused with its room: "${refusal.slice(0, 90)}…"`,
    );
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'settings-series-refused', false);
    const stored = await api('/series', (b) => SeriesListResponseSchema.parse(b).items);
    check(stored.find((s) => s.tag === 'ai')?.label === 'AI', 'the refused label was not saved');

    await page.getByTestId('test-voice-button').scrollIntoViewIfNeeded();
    await page.getByTestId('test-voice-button').click();
    const audio = page.getByTestId('test-voice-audio');
    await audio.waitFor({ timeout: LIVE_TIMEOUT_MS });
    const played = await audio.evaluate(async (el: HTMLAudioElement) => {
      const loaded = await new Promise<string>((done) => {
        if (el.readyState >= 1) return done('ok');
        el.addEventListener('loadedmetadata', () => done('ok'));
        el.addEventListener('error', () => done(`media error ${el.error?.code ?? '?'}`));
        setTimeout(() => done('not loaded after 10 s'), 10_000);
      });
      if (loaded !== 'ok') return { loaded, duration: 0, time: 0 };
      await el.play().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 400));
      return { loaded, duration: el.duration, time: el.currentTime };
    });
    check(
      played.duration > 0 && played.time > 0,
      `Test voice plays (${played.loaded}): ${played.duration.toFixed(1)} s sample, at ${played.time.toFixed(2)} s`,
    );
    await shot(page, 'settings-test-voice', false);

    const before2 = JSON.stringify((await readSettingsDto()).settings);
    const keyed = await fetch(
      `${BASE}/api/settings`,
      putJsonInit({ settings: { ...original, llm: { ...original.llm, apiKey: 'sk-from-ui' } } }),
    );
    const after2 = JSON.stringify((await readSettingsDto()).settings);
    check(
      keyed.status === 400 && before2 === after2,
      `a save naming a key: ${keyed.status}, nothing changed`,
    );
  } finally {
    await api('/settings', (b) => b, putJsonInit({ settings: original }));
    for (const s of series) {
      const { name, label, accentColour } = s;
      await api(`/series/${s.id}`, (b) => b, putJsonInit({ name, label, accentColour }));
    }
  }
}

/** Drafts the Assets check queues through the API and approves at once from the page. */
const ASSET_DRAFTS = 24;
const ASSET_DRAFT_TIMEOUT_MS = 10 * 60_000;
const assetDraftId = (n: number) => `seal_${n}`;

/** Polls the API until every one of `ids` is a ready draft (each drawn, its sheet rendered). */
async function waitForDrafts(ids: readonly string[]): Promise<boolean> {
  const deadline = Date.now() + ASSET_DRAFT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const drafts = await api('/assets/drafts', (b) => DraftListResponseSchema.parse(b).items);
    const ready = new Set(
      drafts.filter((d) => d.state === 'ready' && d.sheetPath).map((d) => d.id),
    );
    if (ids.every((id) => ready.has(id))) return true;
    if (drafts.some((d) => ids.includes(d.id) && d.state === 'failed')) return false;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

const approvedIds = async (q: string) =>
  (
    await api(
      `/assets?status=approved&q=${encodeURIComponent(q)}`,
      (b) => AssetListResponseSchema.parse(b).items,
    )
  ).map((a) => a.id);

/** Polls the API until the asset's SVG edit is saved (its source `edited:`), then returns it. */
async function waitForEdited(id: string) {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  for (;;) {
    const asset = await api(`/assets/${id}`, (b) => AssetDetailDtoSchema.parse(b));
    if (asset.source.startsWith('edited:') || Date.now() > deadline) return asset;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const UPLOAD_ID = 'ui_check_badge';
const UPLOAD_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"><title>Badge</title><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M9 9h6" /></svg>';
const EDITED_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="8" /><path d="M8 12h8" /><path d="M12 8v8" /></svg>';

/**
 * U9: Assets. The page is open on the drafts queue while 24 drafts are queued through the API;
 * they arrive there live (the drafter's jobs have no run) and are approved at once with "Select
 * all" and "Approve selected". The library finds one, its tags and SVG are edited from its
 * editor (a live preview first; the source becomes `edited:`); an SVG is uploaded, and a new
 * asset drafted, from the Add tab.
 */
async function assetsPageCheck(page: Page): Promise<void> {
  console.log('Assets check (live, no reload):');
  await page.goto(`${BASE}/assets`);
  await page.getByTestId('bulk-bar').waitFor();
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  const ids = Array.from({ length: ASSET_DRAFTS }, (_, n) => assetDraftId(n));
  for (let n = 0; n < ASSET_DRAFTS; n++) {
    await api('/assets/drafts', (b) => b, {
      ...postJson({
        id: assetDraftId(n),
        name: `Seal ${n}`,
        family: 'object',
        description: `A wax seal, number ${n}, pressed on a letter.`,
      }),
    });
  }
  const drawn = await waitForDrafts(ids);
  const cards = page.locator('[data-testid="draft-card"][data-state="ready"]');
  const shown = await page
    .waitForFunction(
      (want) =>
        document.querySelectorAll('[data-testid="draft-card"][data-state="ready"]').length >= want,
      ASSET_DRAFTS,
      { timeout: LIVE_TIMEOUT_MS },
    )
    .then(() => true)
    .catch(() => false);
  check(drawn && shown, `${await cards.count()} ready drafts arrived on the open page`);
  await shot(page, 'assets-drafts', false);

  await page.getByTestId('select-all').check();
  const label = (await page.getByTestId('bulk-approve').textContent()) ?? '';
  await page.getByTestId('bulk-approve').click();
  const result = await page
    .getByTestId('bulk-result')
    .textContent({ timeout: LIVE_TIMEOUT_MS })
    .catch(() => '');
  const approved = await approvedIds('seal');
  check(
    ids.every((id) => approved.includes(id)) &&
      (result ?? '').startsWith(`${ASSET_DRAFTS} approved`),
    `bulk approve from the page ("${label.trim()}"): ${result?.trim() ?? 'no result'}; ${approved.length} seals approved`,
  );
  const left = await page
    .getByTestId('drafts-empty')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  check(left, 'the queue is empty after the bulk approve');
  await shot(page, 'assets-bulk-approved', false);

  await page.getByTestId('tab-library').click();
  await page.getByTestId('library-search').fill('seal_1');
  const tile = page.locator(`[data-testid="library-tile"][data-asset-id="${assetDraftId(1)}"]`);
  await tile.waitFor({ timeout: LIVE_TIMEOUT_MS });
  await tile.click();
  await page.getByTestId('edit-tags').fill('seal, wax, letter');
  await page.getByTestId('editor-save').click();
  await page.getByTestId('editor-saved').waitFor({ timeout: LIVE_TIMEOUT_MS });
  await page.getByTestId('edit-svg-open').click();
  await page.locator('[data-testid="edit-svg"] [data-testid="svg-text"]').fill(EDITED_SVG);
  await page.locator('[data-testid="edit-svg"] [data-testid="svg-ok"]').waitFor();
  await shot(page, 'assets-editor', false);
  await page.getByTestId('editor-save').click();
  const edited = await waitForEdited(assetDraftId(1));
  check(
    edited.tags.join(',') === 'seal,wax,letter' && edited.source.startsWith('edited:drafted:'),
    `${edited.id} edited from the page: tags ${edited.tags.join(', ')}; source ${edited.source}`,
  );
  await page.getByTestId('library-search').fill('');
  await page.getByTestId('library-count').filter({ hasNotText: 'loading' }).waitFor();
  await shot(page, 'assets-library', false);

  await page.getByTestId('tab-add').click();
  await page.getByTestId('upload-name').fill('UI check badge');
  await page.locator('[data-testid="upload-svg"] [data-testid="svg-text"]').fill(UPLOAD_SVG);
  await page.locator('[data-testid="upload-svg"] [data-testid="svg-ok"]').waitFor();
  await page.getByTestId('upload-tags').fill('badge, card');
  await page.getByTestId('upload-add').click();
  await page.getByTestId('upload-added').waitFor({ timeout: LIVE_TIMEOUT_MS });
  check((await approvedIds(UPLOAD_ID)).includes(UPLOAD_ID), `${UPLOAD_ID} uploaded and approved`);
  await page.getByTestId('draft-name').fill('Sealing wax');
  await page.getByTestId('draft-description').fill('A stick of sealing wax with a lit wick.');
  await page.getByTestId('draft-create').click();
  await page.getByTestId('draft-queued').waitFor({ timeout: LIVE_TIMEOUT_MS });
  const queued = await waitForDrafts(['sealing_wax']);
  check(queued, 'Draft new asset from the page: sealing_wax drawn and waiting in the queue');
  await tallShot(page, 'assets-add');
  check(await neverReloaded(page), 'the Assets page never reloaded');
}

const LOGO_SLOT = 'logo_example_co';
const LOGO_FILE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect width="120" height="40" rx="6" fill="#1d4ed8"/><circle cx="20" cy="20" r="10" fill="#f8fafc"/></svg>';

/** The spec with a logo slot declared and G3's rare card drawing it. */
function withLogoSlot(spec: VideoSpec): VideoSpec {
  return {
    ...spec,
    logos: [{ id: LOGO_SLOT, label: 'Example Co' }],
    scenes: spec.scenes?.map((scene) =>
      scene.beatId !== G3_BOARD_BEAT
        ? scene
        : {
            ...scene,
            elements: scene.elements.map((e) =>
              e.id === G3_BOARD_ELEMENT ? { ...e, props: { ...e.props, icon: LOGO_SLOT } } : e,
            ),
          },
    ),
  };
}

/**
 * P1D.6's logo slots, on the run waiting at G3: an edit declares a slot drawn by b6's card; the
 * run page lists it as a placeholder, the user's SVG is uploaded there, and the gate renders the
 * stills again on the same subject with only b6's still changed.
 */
async function logoSlotCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Logo slots (run page, no reload):');
  const run = runs.find((r) => r.waitingGate === 'scenes');
  const before = run ? await gateOf(run.id, 'scenes') : null;
  const spec = before?.content?.gate === 'scenes' ? before.content.spec : null;
  if (!run || !before?.waiting || !spec) {
    check(false, 'the G3 run waits there for the logo check');
    return;
  }
  await api(`/runs/${run.id}/gates/scenes`, (b) => b, {
    ...postJson({ action: 'edit', subjectId: before.subject!.id, content: withLogoSlot(spec) }),
  });
  const back = await waitForNewSubject(run.id, before.subject!.id, 'scenes');
  if (!back) {
    check(false, 'the logo edit came back to G3');
    return;
  }
  await openLive(page, run.id);
  const slot = page.locator(`[data-testid="logo-slot"][data-slot-id="${LOGO_SLOT}"]`);
  await slot.waitFor({ timeout: LIVE_TIMEOUT_MS });
  const placeholder = (await slot.getByTestId('logo-state').textContent()) ?? '';
  const etags = await stillETags(back);
  await slot.getByTestId('logo-file').setInputFiles({
    name: 'example-co.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(LOGO_FILE),
  });
  await slot.getByTestId('logo-image').waitFor({ timeout: LIVE_TIMEOUT_MS });
  const line = (await slot.getByTestId('logo-line').textContent()) ?? '';
  const after = await waitForGateWaiting(run.id);
  const changed = after ? changedStills(etags, await stillETags(after)).sort() : [];
  const logos = await api(`/runs/${run.id}/logos`, (b) => RunLogosResponseSchema.parse(b));
  check(
    placeholder.startsWith('placeholder') && logos.slots[0]?.path !== null,
    `the slot was a placeholder, now the user's file: "${line.trim()}"`,
  );
  check(
    after?.subject?.id === back.subject?.id && changed.join(',') === G3_BOARD_BEAT,
    `G3 waits on the same subject; only ${changed.join(', ') || 'nothing'} changed (ETags)`,
  );
  await page.getByTestId('logo-slots').scrollIntoViewIfNeeded();
  await shot(page, 'run-page-logo', false);
  check(await neverReloaded(page), 'the run page never reloaded');
}

/** Polls until the G3 run waits at gate 3 again (its stills drawn), or null. */
async function waitForGateWaiting(runId: number): Promise<GateDto | null> {
  const deadline = Date.now() + LIVE_TIMEOUT_MS;
  await new Promise((resolve) => setTimeout(resolve, 500));
  while (Date.now() < deadline) {
    const gate = await gateOf(runId, 'scenes');
    if (gate.waiting && gate.stills.every((s) => s.version !== null)) return gate;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return null;
}

/** The newest gate decision with a note at a run's gate (what the CLI's `rules propose` reads). */
function latestNoteEvent(runId: number, gate: GateId): number | null {
  return withScratchDb((db) => {
    const noted = listEventsSince(db, { runId, afterId: 0, limit: 100_000 }).filter(
      (e) => e.type === 'gate' && e.payload.gate === gate && e.payload.decision?.note,
    );
    return noted.at(-1)?.id ?? null;
  });
}

const listAllRules = () => api('/memory/rules', (b) => MemoryRuleListResponseSchema.parse(b).items);
const MEMORY_EDITED_RULE = 'Show only the elements a beat’s narration names.';
const MEMORY_HAND_RULE = 'Flag a number on a board that no source line backs.';

/**
 * U10: Memory. The seeded export (the rate limiter, its usage kept) is in the usage table with
 * its hook and devices, marked recent; no hook repeats across the videos. A rule proposed from
 * G3's board note arrives live on the open page and is accepted as edited; the rule accepted at
 * G1 is switched off and deleted; a rule is added by hand; the window changes to 5 videos.
 */
async function memoryCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Memory check (live, no reload):');
  const exported = runs.find((r) => r.status === 'done');
  await page.goto(`${BASE}/memory`);
  await page.getByTestId('usage-panel').waitFor();
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  const usage = await api('/memory/usage?videos=10', (b) => UsageSummarySchema.parse(b));
  const row = page.locator(`[data-testid="usage-video"][data-run-id="${exported?.id ?? 0}"]`);
  const hook =
    (await row
      .getByTestId('usage-hooks')
      .textContent()
      .catch(() => '')) ?? '';
  const recent = await row.getByTestId('usage-recent').count();
  const devices = usage.counts.device.map((c) => c.value);
  check(
    exported !== undefined && hook.startsWith('problem/') && recent === 1 && devices.length > 0,
    `the seeded export's usage: hook ${hook || 'none'}, ${devices.length} devices, marked recent`,
  );
  const hooksLine =
    (await page.locator('[data-testid="usage-repeat"][data-field="hooks"]').textContent()) ?? '';
  check(
    usage.videos.length >= 2 && hooksLine.trim() === 'No hook repeats.',
    `${usage.videos.length} videos, "${hooksLine.trim()}"`,
  );
  await tallShot(page, 'memory-usage');

  const g3 = runs.find((r) => r.waitingGate === 'scenes');
  const eventId = g3 ? latestNoteEvent(g3.id, 'scenes') : null;
  if (eventId === null) {
    check(false, 'a G3 decision with a note to propose a rule from');
    return;
  }
  await api('/memory/rules/propose', (b) => b, { ...postJson({ eventId }) });
  const card = page.locator('[data-testid="proposed-rules"] [data-testid="rule-card"]').first();
  const arrived = await card
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const source = arrived ? ((await card.getByTestId('rule-source').textContent()) ?? '') : '';
  check(
    arrived && source.includes(`run #${g3!.id} at G3`),
    `a proposal arrived live: "${source.trim()}"`,
  );
  await page.getByTestId('proposed-rules').scrollIntoViewIfNeeded();
  await shot(page, 'memory-proposal', false);
  await card.getByTestId('rule-edit').click();
  await card.getByTestId('rule-edit-text').fill(MEMORY_EDITED_RULE);
  await card.getByTestId('rule-accept').click();
  await page.getByTestId('proposed-empty').waitFor({ timeout: LIVE_TIMEOUT_MS });
  const accepted = (await listAllRules()).find((r) => r.text === MEMORY_EDITED_RULE);
  check(
    accepted?.status === 'active',
    `accepted as edited: ${accepted?.scope ?? '?'} "${accepted?.text ?? ''}"`,
  );

  const g1Rule = (await listAllRules()).find(
    (r) => r.status === 'active' && r.scope === 'scriptwriter',
  );
  if (g1Rule) {
    const active = page.locator(`[data-testid="active-rules"] [data-rule-id="${g1Rule.id}"]`);
    await active.getByTestId('rule-toggle').click();
    const off = page.locator(`[data-testid="inactive-rules"] [data-rule-id="${g1Rule.id}"]`);
    await off.waitFor({ timeout: LIVE_TIMEOUT_MS });
    await off.getByTestId('rule-delete').click();
    await off.getByTestId('rule-delete-confirm').click();
    await off.waitFor({ state: 'detached', timeout: LIVE_TIMEOUT_MS });
  }
  const gone = g1Rule !== undefined && !(await listAllRules()).some((r) => r.id === g1Rule.id);
  check(gone, `G1's accepted rule switched off, then deleted (${g1Rule?.text ?? 'none found'})`);

  await page.getByTestId('add-rule-scope').selectOption('curator');
  await page.getByTestId('add-rule-text').fill(MEMORY_HAND_RULE);
  await page.getByTestId('add-rule-submit').click();
  await page
    .locator('[data-testid="scope-group"][data-scope="curator"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS });
  const hand = (await listAllRules()).find((r) => r.text === MEMORY_HAND_RULE);
  check(hand?.status === 'active' && hand.scope === 'curator', 'a curator rule added by hand');
  await tallShot(page, 'memory');

  await page.getByTestId('usage-videos').selectOption('5');
  await page.waitForURL(/videos=5/);
  check(await neverReloaded(page), 'the Memory page never reloaded');
}

/** The breakdown the References check pastes (a seed's), and its recorded analyst answer. */
const REFERENCE_SLUG = 'ride-hailing-demand-heatmap';
const REFERENCE_ANSWER = 8;
const REFERENCE_TITLE = 'Ride demand map, pasted';
/** Its buildable missing items: the seeded reference asked for the same ones. */
const REFERENCE_BUILDABLE = [
  'cell_density_heatmap',
  'hex_grid_equidistance',
  'offline_signal_prop',
  'three_d_crowd_scene',
];

/**
 * U11: References (P1D.7's acceptance). A seed's breakdown is pasted on the open page with its
 * names to avoid; the analyst (its recorded answer) brings it to ready live, its record shows,
 * and it has put its four buildable missing items in the Backlog.
 */
async function referencesCheck(page: Page): Promise<void> {
  console.log('References check (live, no reload):');
  await page.goto(`${BASE}/references`);
  await page.getByTestId('reference-detail').waitFor();
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  const seeded = await page.locator('[data-testid="ref-row"][data-status="ready"]').count();
  check(seeded >= 6, `${seeded} seeded references listed, ready`);
  await tallShot(page, 'references');

  await page.getByTestId('ref-add-open').click();
  await page.getByTestId('ref-title').fill(REFERENCE_TITLE);
  await page.getByTestId('ref-breakdown').fill(seedBreakdown(REFERENCE_SLUG));
  await page.getByTestId('ref-names').fill(
    seedNames(REFERENCE_SLUG)
      .map((n) => `${n.kind}: ${n.text}`)
      .join('\n'),
  );
  await page.getByTestId('ref-add').click();
  const ready = await page
    .locator('[data-testid="reference-detail"][data-status="ready"]')
    .waitFor({ timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const rows = await page
    .getByTestId('ref-backlog-name')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''));
  check(
    ready && rows.sort().join(',') === REFERENCE_BUILDABLE.join(','),
    `the pasted reference turned ready live; its backlog rows: ${rows.join(', ') || 'none'}`,
  );
  await tallShot(page, 'reference-added');
  check(await neverReloaded(page), 'the References page never reloaded');
}

/**
 * U11: Backlog. The four names both references now ask for rank first (2 references each); the
 * top one is planned from the page, which plans its whole group (every request) and moves it
 * out of the open list.
 */
async function backlogCheck(page: Page): Promise<void> {
  console.log('Backlog check (live, no reload):');
  await page.goto(`${BASE}/backlog`);
  await page.getByTestId('backlog-group').first().waitFor();
  await page.evaluate(() => Object.assign(window, { __noReload: true }));
  const keys = await page
    .getByTestId('backlog-group')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-key') ?? ''));
  const topDemand = (await page.getByTestId('backlog-demand').first().textContent()) ?? '';
  check(
    keys.slice(0, REFERENCE_BUILDABLE.length).sort().join(',') === REFERENCE_BUILDABLE.join(',') &&
      topDemand.includes('2 references'),
    `ranked first: ${keys.slice(0, REFERENCE_BUILDABLE.length).join(', ')} ("${topDemand.trim()}")`,
  );
  await tallShot(page, 'backlog');

  const top = keys[0]!;
  await page
    .locator(`[data-testid="backlog-group"][data-key="${top}"]`)
    .getByTestId('backlog-to-planned')
    .click();
  const gone = await page
    .locator(`[data-testid="backlog-group"][data-key="${top}"]`)
    .waitFor({ state: 'detached', timeout: LIVE_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false);
  const planned = await api('/backlog?status=planned', (b) => BacklogListResponseSchema.parse(b));
  const group = planned.items.find((g) => g.key === top);
  check(
    gone && group !== undefined && group.items.every((i) => i.status === 'planned'),
    `${top} planned from the page: ${group?.items.length ?? 0} requests planned, gone from open`,
  );
  await page.getByTestId('backlog-filter-planned').click();
  await page.locator(`[data-testid="backlog-group"][data-key="${top}"]`).waitFor();
  await shot(page, 'backlog-planned', false);
  check(await neverReloaded(page), 'the Backlog page never reloaded');
}

/** A raw request to the server's own port, with exactly these headers. */
function rawStatus(path: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: API_PORT, path, headers }, (res) => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    });
    req.on('error', reject);
    req.end();
  });
}

async function localOnlyCheck(): Promise<void> {
  console.log('Local-only check (real socket):');
  const own = `127.0.0.1:${API_PORT}`;
  check((await rawStatus('/api/health', { host: own })) === 200, 'own Host: 200');
  const rebound = await rawStatus('/api/health', { host: `rebind.example:${API_PORT}` });
  check(rebound === 403, `rebound Host refused: ${rebound}`);
  const foreign = await rawStatus('/api/events', { host: own, origin: 'https://evil.example' });
  check(foreign === 403, `SSE from a foreign Origin refused: ${foreign}`);
  const config = await rawStatus('/api/files/config.json', { host: own });
  check(config === 403, `config.json not served: ${config}`);
  const db = await rawStatus('/api/files/studio.db', { host: own });
  check(db === 403, `studio.db not served: ${db}`);
}

/**
 * Why the scratch dir cannot be served (no seed, a stale one or a used one), or null. A seed is
 * single-use: the checks move its runs on and use up its one-shot replays.
 */
function seedRefusal(): string | null {
  if (!existsSync(join(scratch, SCRATCH_MARKER))) return 'it holds no seed.';
  const now = {
    sourceHash: seedSourceHash(real.workspaceRoot),
    lastEventId: withScratchDb((db) => lastEventId(db)),
  };
  return seedProblem(readSeedStamp(scratch), now);
}

/** Marks the seed used before anything can change it, so a crashed pass counts too. */
function markSeedUsed(): void {
  const stamp = readSeedStamp(scratch)!;
  writeSeedStamp(scratch, { ...stamp, usedAt: new Date().toISOString() });
}

/**
 * The pixels of an element's inside, to compare across modes: 4 px in, clear of its border and
 * of the antialiased rounded corners, which take the mode's line colour.
 */
async function innerPixels(page: Page, selector: string): Promise<Buffer | null> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) return null;
  const clip = { x: box.x + 4, y: box.y + 4, width: box.width - 8, height: box.height - 8 };
  return page.screenshot({ clip });
}

/** The root's colour-mode class as the app mounted (recorded by `MOUNT_CLASS_PROBE`). */
const MOUNT_CLASS_PROBE = () => {
  const probe = window as unknown as { classAtMount?: string };
  new MutationObserver((_, observer) => {
    const app = document.getElementById('app');
    if (!app || app.childElementCount === 0) return;
    probe.classAtMount = document.documentElement.className;
    observer.disconnect();
  }).observe(document, { childList: true, subtree: true });
};

const rootClass = (page: Page) => page.evaluate(() => document.documentElement.className);

const waitForImage = (page: Page, selector: string) =>
  page.waitForFunction((sel) => {
    const img = document.querySelector<HTMLImageElement>(sel);
    return img?.complete === true && img.naturalWidth > 0;
  }, selector);

/**
 * G3's still drawn in dark, then light by the sidebar switch on the same page load (so the
 * layout is the same): the same pixels. Both PNGs are kept in `--out` when they differ.
 */
async function stillSameInBothModes(page: Page, g3: string): Promise<void> {
  const still = '[data-testid="beat-still"]';
  await page.goto(g3);
  await page.getByTestId('scenes-gate').waitFor();
  await page.locator(still).first().waitFor();
  await waitForImage(page, still);
  await settle(page);
  const dark = await innerPixels(page, still);
  await page.getByTestId('color-mode-light').click();
  await settle(page);
  const light = await innerPixels(page, still);
  const same = dark !== null && light !== null && dark.equals(light);
  if (!same && dark && light) {
    writeFileSync(join(out, 'still-dark.png'), dark);
    writeFileSync(join(out, 'still-light.png'), light);
  }
  check(same, 'A still is the same pixels in light as in dark (content keeps its look)');
  await shot(page, 'g3-light', false);
}

/**
 * Light mode (the page's OS preference is dark, so System reads dark): the sidebar switch turns
 * the UI light, a still is drawn pixel for pixel as in dark, the choice survives a reload and is
 * on `<html>` before the app mounts (no flash), and System follows the OS live. Shoots the Runs
 * page, G3 and Settings light. Leaves the page on System (dark) for the later checks.
 */
async function lightModeCheck(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Light mode check:');
  await page.goto(`${BASE}/runs`);
  await page.getByTestId('run-row').first().waitFor();
  check((await rootClass(page)) === 'dark', 'System with a dark OS preference starts dark');
  const atG3 = runs.find((r) => r.waitingGate === 'scenes');
  if (atG3) await stillSameInBothModes(page, `${BASE}/runs/${atG3.id}/gates/scenes`);
  else await page.getByTestId('color-mode-light').click();
  check((await rootClass(page)) === 'light', 'The sidebar switch turns the UI light at once');

  await page.addInitScript(MOUNT_CLASS_PROBE);
  await page.goto(`${BASE}/runs`);
  await page.getByTestId('run-row').first().waitFor();
  const atMount = await page.evaluate(
    () => (window as unknown as { classAtMount?: string }).classAtMount,
  );
  check(
    atMount === 'light',
    `The choice survives a reload, on <html> before the app mounts (no flash): "${atMount}"`,
  );
  await page.getByTestId('live-state').filter({ hasText: 'live' }).waitFor();
  await shot(page, 'runs-light');

  await page.goto(`${BASE}/settings`);
  await page.getByTestId('api-key-status').waitFor();
  await tallShot(page, 'settings-light');

  await page.getByTestId('color-mode-system').click();
  check((await rootClass(page)) === 'dark', 'System again: dark, as the OS prefers');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.className === 'light');
  check(true, 'System follows the OS preference live (dark to light, no reload)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.className === 'dark');
}

async function main(): Promise<number> {
  const refusal = seedRefusal();
  if (refusal) {
    const dir = relative(real.workspaceRoot, scratch);
    console.error(
      `Refusing the UI seed in ${dir}: ${refusal} Run: pnpm --filter @explainer-studio/studio ui:seed`,
    );
    return 1;
  }
  markSeedUsed();
  mkdirSync(out, { recursive: true });
  const children = startApp();
  const browser = await chromium.launch(
    process.env['UI_SCREENS_CHROME']
      ? { executablePath: process.env['UI_SCREENS_CHROME'], args: AUDIO_ARGS }
      : { channel: 'chrome', args: AUDIO_ARGS },
  );
  try {
    await waitForApp();
    const runs = await listRuns();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      // Playwright's default is light; System then reads dark, as the earlier shots were.
      colorScheme: 'dark',
    });
    await screenshots(page, runs);
    await lightModeCheck(page, runs);
    await liveCheck(page, runs);
    await newRunCheck(page);
    await runPageLiveCheck(page, runs);
    await runPageCapCheck(page, runs);
    await runErrorCheck(page, runs);
    await researchGateCheck(page, runs);
    await beatSheetGateCheck(page, runs);
    await externalStageCheck(page, runs);
    await scenesGateCheck(page, runs);
    await missingAssetsCheck(page, runs);
    await draftGateCheck(page, runs);
    await exportMetadataCheck(page);
    await playerCheck(page);
    await settingsCheck(page, runs);
    await logoSlotCheck(page, runs);
    await assetsPageCheck(page);
    await memoryCheck(page, runs);
    await referencesCheck(page);
    await backlogCheck(page);
    await localOnlyCheck();
  } finally {
    await browser.close();
    stopApp(children);
  }
  console.log(
    failures.length === 0 ? '\nAll checks passed.' : `\n${failures.length} check(s) failed.`,
  );
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
