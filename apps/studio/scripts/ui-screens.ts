import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, openSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join, relative } from 'node:path';
import {
  RunListResponseSchema,
  WorkerStatusDtoSchema,
  type RunDto,
} from '@explainer-studio/shared';
import { chromium, type Page } from 'playwright-core';
import { loadConfig } from '#core/config.ts';
import { closeDatabase, dbPathFor, openDatabase } from '#core/db/client.ts';
import { listRunJobs } from '#core/db/repositories/jobs.ts';
import { topicDryRunFixtures, writeDryRunDir } from '#worker/agents/fixture-dry-run.ts';
import { fixtureResponsesDir } from '#worker/agents/fixture-topics.ts';
import { recordedInOrder } from '#worker/llm/dry-run.ts';
import { argValue, assertScratchDir, defaultScratchDir, SCRATCH_MARKER } from './ui-scratch.ts';

/**
 * `pnpm --filter @explainer-studio/studio ui:screens [--data-dir <dir>] [--out <dir>]`
 * (Phase 1D U1): serves the `ui:seed` scratch dir (refused unless `ui:seed` made it) with the
 * server, a dry-run worker and Vite on their own ports (4321, 4320: next to a running `pnpm dev`),
 * then, in the installed Google Chrome (headless; `UI_SCREENS_CHROME` names another binary):
 * - screenshots each page built so far into `--out` (default `<DATA_DIR>/ui/screens`);
 * - the live check: a dry-run run started through the API shows up on the open Runs page and
 *   moves to gate 1 there, then is cancelled, all without a reload;
 * - the local-only check over the real socket: a rebound Host, a foreign Origin (SSE) and a
 *   file outside the served folders are refused.
 * Exits 1 when a check fails.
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

function check(ok: boolean, what: string): void {
  console.log(`  ${ok ? '✓' : '✗'} ${what}`);
  if (!ok) failures.push(what);
}

/** Runs this script starts (the live check, New run): each replays the Researcher once. */
const RUNS_STARTED = 2;

/**
 * The worker's recordings: the topic's, with the Researcher's answers once per run this script
 * starts (a dry-run worker replays each recorded answer once; the seed's runs are past research).
 */
function screensDryRunDir(): string {
  const recorded = recordedInOrder(fixtureResponsesDir('researcher', TOPIC), 'researcher');
  const researcher = Array.from({ length: RUNS_STARTED }, () => recorded).flat();
  return writeDryRunDir(
    { ...topicDryRunFixtures(TOPIC), researcher },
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
  return [run(['tsx', 'src/server/index.ts']), run(['tsx', 'src/worker/index.ts']), run(['vite'])];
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

async function shot(page: Page, name: string): Promise<string> {
  const path = join(out, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot ${relative(real.workspaceRoot, path)}`);
  return path;
}

async function screenshots(page: Page, runs: readonly RunDto[]): Promise<void> {
  console.log('Pages:');
  await page.goto(`${BASE}/runs`);
  await page.getByTestId('run-row').first().waitFor();
  await page.getByTestId('live-state').filter({ hasText: 'live' }).waitFor();
  await shot(page, 'runs');
  const waiting = runs.find((r) => r.waitingGate === 'research') ?? runs[0]!;
  await page.goto(`${BASE}/runs/${waiting.id}`);
  await page.getByTestId('run-summary').waitFor();
  await shot(page, 'run-page');
  await page.goto(`${BASE}/settings`);
  await page.getByTestId('placeholder').waitFor();
  await shot(page, 'placeholder');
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

async function main(): Promise<number> {
  if (!existsSync(join(scratch, SCRATCH_MARKER))) {
    throw new Error(`${scratch} has no seed: run ui:seed first.`);
  }
  mkdirSync(out, { recursive: true });
  const children = startApp();
  const browser = await chromium.launch(
    process.env['UI_SCREENS_CHROME']
      ? { executablePath: process.env['UI_SCREENS_CHROME'] }
      : { channel: 'chrome' },
  );
  try {
    await waitForApp();
    const runs = await listRuns();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    await screenshots(page, runs);
    await liveCheck(page, runs);
    await newRunCheck(page);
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
