import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceQuality } from '@explainer-studio/shared';
import type { AppConfig } from '#core/config.ts';
import type { Db } from '#core/db/client.ts';
import { listRuns } from '#core/db/repositories/runs.ts';
import { listSeries } from '#core/db/repositories/series.ts';
import type { Source } from '#core/db/repositories/sources.ts';
import type { EvalBatch, EvalManifest } from '#core/eval/batch.ts';
import type { GitState } from '#core/eval/git.ts';
import { describeLock, isHeld, readWorkerLock } from '#core/services/worker-lock.ts';
import { ingestSource } from '../ingest/ingest-source.ts';

/**
 * `studio eval preflight` (and the start of `eval run`): everything an unattended batch needs,
 * checked before any run exists. Each source is fetched and extracted through the run's own
 * ingest (`ingestSource`) into a scratch dir that is removed after, so a page that refuses the
 * app, is thin or is built by JavaScript shows up here and not at gate 1.
 */

export interface PreflightCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface SourceCheck {
  readonly topic: number;
  readonly url: string;
  readonly ok: boolean;
  readonly title: string | null;
  readonly chars: number;
  readonly chunks: number;
  /** `sourceQuality` reasons (short, mostly_boilerplate, points_at_image), empty when fine. */
  readonly thin: readonly string[];
  readonly pointsAtImage: boolean;
  readonly error: string | null;
}

export interface PreflightResult {
  readonly ok: boolean;
  readonly checks: readonly PreflightCheck[];
  readonly sources: readonly SourceCheck[];
}

export interface PreflightDeps {
  readonly config: AppConfig;
  readonly db: Db;
  readonly batch: EvalBatch;
  /** This batch's manifest in the data dir, when a batch run already started. */
  readonly manifest: EvalManifest | undefined;
  readonly git: GitState;
  /** `pnpm tts:doctor` by default. */
  readonly ttsCheck?: () => Promise<PreflightCheck>;
  /** Fetches and extracts one URL; `ingestSource` into a scratch dir by default. */
  readonly checkSource?: (url: string) => Promise<Omit<SourceCheck, 'topic' | 'url'>>;
  readonly signal?: AbortSignal;
}

export async function preflight(deps: PreflightDeps): Promise<PreflightResult> {
  const checkSource = deps.checkSource ?? ingestCheck(deps.signal);
  const sources: SourceCheck[] = [];
  for (const [i, topic] of deps.batch.topics.entries()) {
    for (const url of topic.sources) {
      sources.push({ topic: i + 1, url, ...(await checkSource(url)) });
    }
  }
  const checks = [
    apiKeyCheck(deps.config),
    dataDirCheck(deps),
    gitCheck(deps.git),
    lockCheck(deps.db),
    seriesCheck(deps),
    await (deps.ttsCheck ?? ttsDoctor(deps.config.workspaceRoot))(),
    sourcesCheck(sources),
    ...budgetChecks(deps, sources),
  ];
  return { ok: checks.every((c) => c.ok), checks, sources };
}

function apiKeyCheck(config: AppConfig): PreflightCheck {
  const set = Boolean(config.llm.apiKey);
  return {
    name: 'API key',
    ok: set,
    detail: set ? 'set' : 'no API key: set DEEPSEEK_API_KEY in .env',
  };
}

/** The data dir holds no run but this batch's: a batch never mixes with real videos' memory. */
export function dataDirCheck(deps: Pick<PreflightDeps, 'config' | 'db' | 'manifest'>) {
  const ours = new Set(deps.manifest?.entries.map((e) => e.runId) ?? []);
  const foreign = listRuns(deps.db).filter(
    (r) => !ours.has(r.id) && !ours.has(r.parentRunId ?? -1),
  );
  return {
    name: 'Data dir',
    ok: foreign.length === 0,
    detail:
      foreign.length === 0
        ? `${deps.config.dataDir} (${ours.size} runs of this batch)`
        : `${deps.config.dataDir} holds ${foreign.length} other runs (e.g. run ${foreign[0]!.id}); ` +
          'run the batch in its own data dir: DATA_DIR=data/eval/<batch> …',
  } satisfies PreflightCheck;
}

export function gitCheck(git: GitState): PreflightCheck {
  return {
    name: 'Git tree',
    ok: git.dirty.length === 0,
    detail:
      git.dirty.length === 0
        ? `clean at ${git.head.slice(0, 12)} (untracked files ignored)`
        : `tracked files modified or staged: ${git.dirty.slice(0, 5).join(', ')}` +
          `${git.dirty.length > 5 ? ` and ${git.dirty.length - 5} more` : ''}; commit or stash them`,
  };
}

/** Every topic's series exists in the data dir (a fresh eval dir has only the seeded ones). */
export function seriesCheck(deps: Pick<PreflightDeps, 'db' | 'batch'>): PreflightCheck {
  const known = new Set(listSeries(deps.db).map((s) => s.tag));
  const missing = [...new Set(deps.batch.topics.map((t) => t.series))].filter(
    (tag) => !known.has(tag),
  );
  return {
    name: 'Series',
    ok: missing.length === 0,
    detail:
      missing.length === 0
        ? `${[...known].join(', ')}`
        : `not in this data dir: ${missing.join(', ')}; create each with DATA_DIR=<this dir> ` +
          'pnpm studio series add <tag> --name "<name>" --label "<HUD LABEL>" --accent <#rrggbb>',
  };
}

function lockCheck(db: Db): PreflightCheck {
  const lock = readWorkerLock(db);
  const held = lock && isHeld(lock, { host: hostname() }, new Date());
  return {
    name: 'Worker',
    ok: !held,
    detail: held
      ? `${describeLock(lock)} holds the worker lock on this data dir; stop it first`
      : 'no other worker on this data dir',
  };
}

function sourcesCheck(sources: readonly SourceCheck[]): PreflightCheck {
  const bad = sources.filter((s) => !s.ok);
  return {
    name: 'Sources',
    ok: bad.length === 0,
    detail:
      bad.length === 0
        ? `${sources.length} fetched and extracted, none thin`
        : `${bad.length} of ${sources.length} failed or thin: ${bad.map((s) => s.url).join(', ')}`,
  };
}

/** Per topic: the sources' estimated tokens against the Researcher's budget (4 characters each). */
function budgetChecks(deps: PreflightDeps, sources: readonly SourceCheck[]): PreflightCheck[] {
  const budget = deps.config.research.sourceTokenBudget;
  return deps.batch.topics.map((topic, i) => {
    const tokens = Math.round(
      sources.filter((s) => s.topic === i + 1).reduce((sum, s) => sum + s.chars, 0) / 4,
    );
    return {
      name: `Topic ${i + 1} input`,
      ok: true,
      detail:
        `"${topic.title}": about ${tokens.toLocaleString('en')} tokens of sources ` +
        (tokens > budget
          ? `(over the ${budget.toLocaleString('en')} budget: the Researcher reads the most relevant chunks)`
          : `(budget ${budget.toLocaleString('en')})`),
    };
  });
}

function ingestCheck(signal: AbortSignal | undefined) {
  return async (url: string): Promise<Omit<SourceCheck, 'topic' | 'url'>> => {
    const scratch = mkdtempSync(join(tmpdir(), 'eval-preflight-'));
    try {
      const source = { id: 1, topicId: 1, kind: 'url', url } as Source;
      const result = await ingestSource(source, signal ?? new AbortController().signal, {
        dataDir: scratch,
      });
      const text = readFileSync(join(scratch, result.textPath), 'utf8');
      const quality = sourceQuality(text);
      return {
        ok: quality.thin.length === 0,
        title: result.title,
        chars: text.length,
        chunks: result.chunkCount,
        thin: quality.thin,
        pointsAtImage: quality.pointsAtImage,
        error: null,
      };
    } catch (error) {
      return {
        ok: false,
        title: null,
        chars: 0,
        chunks: 0,
        thin: [],
        pointsAtImage: false,
        error: (error as Error).message,
      };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
}

/** Runs `pnpm tts:doctor` (Kokoro end to end, in its own temporary data dir). */
function ttsDoctor(workspaceRoot: string): () => Promise<PreflightCheck> {
  return () =>
    new Promise((resolve) => {
      const child = spawn('pnpm', ['tts:doctor'], { cwd: workspaceRoot, stdio: 'pipe' });
      let output = '';
      child.stdout.on('data', (d: Buffer) => (output += d.toString()));
      child.stderr.on('data', (d: Buffer) => (output += d.toString()));
      child.on('error', (error) =>
        resolve({
          name: 'TTS',
          ok: false,
          detail: `could not run pnpm tts:doctor: ${error.message}`,
        }),
      );
      child.on('close', (code) => {
        const last = output.trim().split('\n').filter(Boolean).at(-1) ?? '';
        resolve({
          name: 'TTS',
          ok: code === 0,
          detail:
            code === 0
              ? `pnpm tts:doctor passed (${last.trim()})`
              : `pnpm tts:doctor failed:\n${output.trim()}`,
        });
      });
    });
}
