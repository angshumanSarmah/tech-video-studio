import { existsSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { Db } from '#core/db/client.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import type { EvalManifest } from './batch.ts';
import { collectVideoFacts } from './collect.ts';
import { batchTotals, videoMetrics } from './metrics.ts';
import type { EvalReport } from './report.ts';

/**
 * The eval report's data for a batch (from its manifest) or for any runs (`--runs`, e.g. to
 * check the report on earlier videos). Each video's run-less calls are those made from its start
 * to the next video's start (the last: to the batch's end, else now).
 */

export type ReportSubject =
  | { readonly kind: 'batch'; readonly manifest: EvalManifest }
  | { readonly kind: 'runs'; readonly runIds: readonly number[] };

export interface BuildOptions {
  readonly db: Db;
  readonly dataDir: string;
  readonly workspaceRoot: string;
  readonly now: Date;
}

export function buildEvalReport(subject: ReportSubject, options: BuildOptions): EvalReport {
  const videos = videosOf(subject, options).map((v, i, all) => {
    const toMs = all[i + 1]?.fromMs ?? v.endMs;
    const facts = collectVideoFacts(options.db, options.dataDir, v.runId, {
      index: v.index,
      window: { fromMs: v.fromMs, toMs },
    });
    return videoMetrics(facts);
  });
  const manifest = subject.kind === 'batch' ? subject.manifest : undefined;
  return {
    batchId: manifest?.batchId ?? `runs-${subject.kind === 'runs' ? subject.runIds.join('-') : ''}`,
    generatedAt: options.now.toISOString(),
    gitHead: manifest?.gitHead ?? 'n/a',
    promptVersions: manifest?.promptVersions ?? {},
    dataDir: shownPath(options.workspaceRoot, options.dataDir),
    startedAt: manifest?.startedAt ?? null,
    finishedAt: manifest?.finishedAt ?? null,
    stoppedEarly: manifest?.stoppedEarly ?? null,
    costLimitUsd: manifest?.costLimitUsd ?? null,
    videos,
    totals: batchTotals(videos),
  };
}

interface VideoRef {
  readonly index: number;
  readonly runId: number;
  readonly fromMs: number;
  readonly endMs: number;
}

function videosOf(subject: ReportSubject, { db, now }: BuildOptions): VideoRef[] {
  if (subject.kind === 'batch') {
    const end = subject.manifest.finishedAt
      ? Date.parse(subject.manifest.finishedAt)
      : now.getTime();
    return subject.manifest.entries.map((e) => ({
      index: e.index,
      runId: e.runId,
      fromMs: Date.parse(e.startedAt),
      endMs: end,
    }));
  }
  return subject.runIds.map((runId, i) => {
    const run = getRun(db, runId);
    if (!run) throw new Error(`Run ${runId} not found.`);
    return { index: i + 1, runId, fromMs: run.createdAt.getTime(), endMs: now.getTime() };
  });
}

/** A data dir inside the workspace as a relative path (what `DATA_DIR=` takes), else as is. */
export function shownPath(workspaceRoot: string, path: string): string {
  const rel = relative(workspaceRoot, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path;
}

/** `docs/eval/<date>.md`, or `<date>-2.md` and on when a report of that day exists. */
export function reportPath(workspaceRoot: string, now: Date): string {
  const date = now.toISOString().slice(0, 10);
  for (let n = 1; ; n++) {
    const path = join(workspaceRoot, 'docs', 'eval', n === 1 ? `${date}.md` : `${date}-${n}.md`);
    if (!existsSync(path)) return path;
  }
}
