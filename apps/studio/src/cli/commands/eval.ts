import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { listJobsByStatus } from '#core/db/repositories/jobs.ts';
import { getRun, getRunSummary, listPartRuns } from '#core/db/repositories/runs.ts';
import { totalCostUsd } from '#core/db/repositories/llm-calls.ts';
import { latestEventId } from '#core/db/repositories/events.ts';
import {
  entryEnd,
  entryLogPath,
  outageStreak,
  readBatchFile,
  readManifest,
  spendAllows,
  withEntry,
  writeManifest,
  type EvalBatch,
  type EvalManifest,
} from '#core/eval/batch.ts';
import { buildEvalReport, reportPath, shownPath } from '#core/eval/build.ts';
import { gitState } from '#core/eval/git.ts';
import { EvalReportFileSchema, renderReport, type EvalReportFile } from '#core/eval/report.ts';
import { PROMPT_VERSIONS } from '#core/agents/prompts/templates.ts';
import { approvedRegistries } from '#core/assets/library.ts';
import { replayGenerator } from '#worker/eval/generator-replay/replay.ts';
import {
  answerLine,
  beatStepLine,
  runLine,
  summarizeRuns,
} from '#worker/eval/generator-replay/summary.ts';
import { preflight, type PreflightResult } from '#worker/eval/preflight.ts';
import type { EvalCommand, RunCommand } from '../args.ts';
import { CliError, EXIT, type CliContext, type CliIo } from '../context.ts';
import { withWorker } from '../host.ts';
import { driveRun } from '../session.ts';
import { readSources, seriesIdOf, startTopicRun } from './run.ts';

/**
 * `studio eval …`: the reliability eval batch. `preflight` checks what an unattended batch
 * needs; `run` runs the batch's topics one after another through `studio run --auto
 * --auto-final` (resumable: a topic already started is followed or skipped); `report` builds
 * the report from the DB and run folders. The logic is in `#core/eval` and the preflight.
 */
export async function evalCommand(ctx: CliContext, cmd: EvalCommand): Promise<number> {
  switch (cmd.action) {
    case 'preflight': {
      const { batch } = loadBatch(ctx, cmd.file);
      const result = await runPreflight(ctx, batch);
      return result.ok ? EXIT.ok : EXIT.failed;
    }
    case 'run':
      return runBatch(ctx, cmd.file);
    case 'report':
      return reportCommand(ctx, cmd);
    case 'replay-generator':
      return replayGeneratorCommand(ctx, cmd);
  }
}

// ── Preflight ────────────────────────────────────────────────────────────────────────────────

function loadBatch(ctx: CliContext, file: string): ReturnType<typeof readBatchFile> {
  return readBatchFile(isAbsolute(file) ? file : resolve(ctx.io.cwd, file));
}

async function runPreflight(ctx: CliContext, batch: EvalBatch): Promise<PreflightResult> {
  ctx.io.out(
    `Preflight for batch "${batch.id}" (${batch.topics.length} topics) on ${ctx.config.dataDir}`,
  );
  ctx.io.out('Fetching every source through the run ingest; then pnpm tts:doctor …');
  const result = await preflight({
    config: ctx.config,
    db: ctx.db,
    batch,
    manifest: readManifest(ctx.config.dataDir, batch.id),
    git: gitState(ctx.config.workspaceRoot),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  for (const s of result.sources) {
    const what = s.error
      ? `FAILED: ${s.error}`
      : `"${s.title ?? ''}" ${s.chars.toLocaleString('en')} chars, ${s.chunks} chunks` +
        `${s.thin.length > 0 ? `, THIN (${s.thin.join(', ')})` : ''}${s.pointsAtImage ? ', mentions images' : ''}`;
    ctx.io.out(`  ${s.ok ? '✓' : '✗'} [${s.topic}] ${s.url}\n      ${what}`);
  }
  for (const c of result.checks) ctx.io.out(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`);
  ctx.io.out(result.ok ? 'Preflight passed.' : 'Preflight failed: fix the ✗ lines first.');
  return result;
}

// ── Run ──────────────────────────────────────────────────────────────────────────────────────

async function runBatch(ctx: CliContext, file: string): Promise<number> {
  const { batch, hash } = loadBatch(ctx, file);
  const existing = readManifest(ctx.config.dataDir, batch.id);
  if (existing && existing.batchHash !== hash) {
    throw new CliError(
      `The batch file changed since batch "${batch.id}" started; a resumed batch must run the same topics.`,
    );
  }
  const checked = await runPreflight(ctx, batch);
  if (!checked.ok) return EXIT.failed;
  const git = gitState(ctx.config.workspaceRoot);
  if (existing && existing.gitHead !== git.head) {
    throw new CliError(
      `HEAD is ${git.head.slice(0, 12)} but batch "${batch.id}" started on ${existing.gitHead.slice(0, 12)}: ` +
        'a batch measures one version of the pipeline. Check that commit out, or start a new batch in a new data dir.',
    );
  }
  // A resumed batch goes on: an earlier stop (limit, outage) is judged again before each run.
  let manifest = existing
    ? { ...existing, finishedAt: null, stoppedEarly: null }
    : newManifest(ctx, batch, hash, git.head);
  writeManifest(ctx.config.dataDir, manifest);
  /** Errors of the runs this invocation started (an outage is judged on these alone). */
  const errors: (string | null)[] = [];
  for (const [i, topic] of batch.topics.entries()) {
    const index = i + 1;
    const entry = manifest.entries.find((e) => e.index === index);
    if (entry && entry.end !== null && entry.end !== 'interrupted') {
      ctx.io.out(
        `[${index}/${batch.topics.length}] ${topic.title}: run ${entry.runId}, ${entry.end} (skipped).`,
      );
      continue;
    }
    // Checked only before a new run: one already started is always followed to where it stops.
    const stop = entry ? null : stopReason(ctx, manifest, batch, errors);
    if (stop) {
      manifest = { ...manifest, stoppedEarly: stop };
      writeManifest(ctx.config.dataDir, manifest);
      ctx.io.out(`Batch stopped: ${stop}`);
      break;
    }
    ctx.io.out(`\n[${index}/${batch.topics.length}] ${topic.title}`);
    const result = entry
      ? await followAgain(ctx, manifest, index)
      : await startTopic(ctx, manifest, index, batch);
    manifest = result.manifest;
    const done = manifest.entries.find((e) => e.index === index)!;
    errors.push(done.end === 'failed' ? lastErrorOf(ctx, done.runId) : null);
    ctx.io.out(
      `[${index}/${batch.topics.length}] run ${done.runId}: ${done.end} (log: ${join(ctx.config.dataDir, entryLogPath(batch.id, index))})`,
    );
    if (done.end === 'interrupted') {
      ctx.io.out(
        `Interrupted. Resume the batch with the same command: it follows run ${done.runId} again.`,
      );
      return EXIT.interrupted;
    }
  }
  await drainRunlessJobs(ctx);
  manifest = { ...manifest, finishedAt: new Date().toISOString() };
  writeManifest(ctx.config.dataDir, manifest);
  ctx.io.out(`\nBatch "${batch.id}" finished: $${batchSpendUsd(ctx).toFixed(3)} spent.`);
  ctx.io.out(
    `Report: DATA_DIR=${shownPath(ctx.config.workspaceRoot, ctx.config.dataDir)} pnpm studio eval report ${batch.id}`,
  );
  return EXIT.ok;
}

function newManifest(ctx: CliContext, batch: EvalBatch, hash: string, head: string): EvalManifest {
  return {
    batchId: batch.id,
    batchHash: hash,
    dataDir: ctx.config.dataDir,
    gitHead: head,
    promptVersions: { ...PROMPT_VERSIONS },
    costLimitUsd: batch.costLimitUsd,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    stoppedEarly: null,
    entries: [],
  };
}

/** Why the next run must not start: the code moved, the spend limit, or a provider outage. */
function stopReason(
  ctx: CliContext,
  manifest: EvalManifest,
  batch: EvalBatch,
  errors: readonly (string | null)[],
): string | null {
  const git = gitState(ctx.config.workspaceRoot);
  if (git.head !== manifest.gitHead || git.dirty.length > 0) {
    return `the code changed during the batch (HEAD ${git.head.slice(0, 12)}, ${git.dirty.length} modified files).`;
  }
  const spent = batchSpendUsd(ctx);
  const cap = ctx.appSettings().budget.maxRunUsd;
  if (!spendAllows(spent, cap, batch.costLimitUsd)) {
    return (
      `$${spent.toFixed(3)} spent; one more run may spend up to its $${cap.toFixed(2)} cap, ` +
      `which could pass the $${batch.costLimitUsd.toFixed(2)} limit.`
    );
  }
  if (outageStreak(errors)) {
    return `the last two runs failed on the model provider or network (${errors.at(-1)}).`;
  }
  return null;
}

/** The error a failed video stopped on: its root's, else a failed part's. */
function lastErrorOf(ctx: CliContext, runId: number): string | null {
  const ids = [runId, ...listPartRuns(ctx.db, runId).map((p) => p.id)];
  return (
    ids.map((id) => getRunSummary(ctx.db, id)?.lastError ?? null).find((e) => e !== null) ?? null
  );
}

/** Every LLM call in this data dir (it holds only this batch: the preflight checks it). */
function batchSpendUsd(ctx: CliContext): number {
  return totalCostUsd(ctx.db);
}

async function startTopic(
  ctx: CliContext,
  manifest: EvalManifest,
  index: number,
  batch: EvalBatch,
): Promise<{ manifest: EvalManifest }> {
  const topic = batch.topics[index - 1]!;
  const cmd: RunCommand = {
    kind: 'run',
    topic: topic.title,
    series: topic.series,
    sources: topic.sources,
    texts: [],
    angle: topic.angle,
    // The default profile already approves gates 1-3; a batch approves the draft too, so it
    // runs unattended to its export.
    manualGates: false,
    autoFinal: true,
  };
  const logged = loggedContext(ctx, entryLogPath(batch.id, index));
  logged.io.out(
    `studio run "${topic.title}" --series ${topic.series} --angle "${topic.angle}" ${topic.sources.map((s) => `--source ${s}`).join(' ')} --auto-final`,
  );
  const seriesId = seriesIdOf(logged, cmd.series);
  const sources = await readSources(logged, cmd);
  let current = manifest;
  const code = await withWorker(logged, undefined, async () => {
    const runId = startTopicRun(logged, cmd, seriesId, sources);
    const startedAt = new Date().toISOString();
    current = withEntry(current, {
      index,
      title: topic.title,
      runId,
      startedAt,
      endedAt: null,
      end: null,
    });
    writeManifest(ctx.config.dataDir, current);
    return driveRun(logged, runId, 0);
  });
  return { manifest: ended(ctx, current, index, code) };
}

/** A topic whose run was being followed when the batch stopped: follow it to where it stops. */
async function followAgain(
  ctx: CliContext,
  manifest: EvalManifest,
  index: number,
): Promise<{ manifest: EvalManifest }> {
  const entry = manifest.entries.find((e) => e.index === index)!;
  const logged = loggedContext(ctx, entryLogPath(manifest.batchId, index));
  const run = getRun(ctx.db, entry.runId);
  if (!run) throw new CliError(`Run ${entry.runId} of the batch is gone from the database.`);
  const active = [run, ...listPartRuns(ctx.db, run.id)].some(
    (r) => r.status === 'running' || r.status === 'queued',
  );
  if (!active) return { manifest: ended(ctx, manifest, index, EXIT.ok) };
  logged.io.out(`Following run ${run.id} again.`);
  const code = await withWorker(logged, undefined, () =>
    driveRun(logged, run.id, latestEventId(ctx.db)),
  );
  return { manifest: ended(ctx, manifest, index, code) };
}

function ended(ctx: CliContext, manifest: EvalManifest, index: number, code: number): EvalManifest {
  const entry = manifest.entries.find((e) => e.index === index)!;
  const runs = [getRun(ctx.db, entry.runId)!, ...listPartRuns(ctx.db, entry.runId)];
  const end = entryEnd(
    runs.map((r) => r.status),
    code === EXIT.interrupted,
  );
  const next = withEntry(manifest, {
    ...entry,
    endedAt: end === 'interrupted' ? null : new Date().toISOString(),
    end,
  });
  writeManifest(ctx.config.dataDir, next);
  return next;
}

/** The Asset drafter's jobs (no run) queued by the batch's runs: run them so their cost counts. */
async function drainRunlessJobs(ctx: CliContext): Promise<void> {
  const pending = () =>
    [...listJobsByStatus(ctx.db, 'queued'), ...listJobsByStatus(ctx.db, 'running')].filter(
      (j) => j.runId === null,
    ).length;
  if (pending() === 0) return;
  ctx.io.out(`Running ${pending()} queued jobs outside the runs (asset drafts) …`);
  await withWorker(ctx, undefined, async () => {
    const deadline = Date.now() + 15 * 60_000;
    while (pending() > 0 && Date.now() < deadline && !ctx.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 2_000));
    }
  });
}

/** The context with its output also appended to the topic's log file; gates never prompt. */
function loggedContext(ctx: CliContext, logRel: string): CliContext {
  const path = join(ctx.config.dataDir, logRel);
  mkdirSync(dirname(path), { recursive: true });
  const write = (line: string) => appendFileSync(path, `${line}\n`);
  const io: CliIo = {
    ...ctx.io,
    isTTY: false,
    out: (line) => {
      write(line);
      ctx.io.out(line);
    },
    err: (line) => {
      write(line);
      ctx.io.err(line);
    },
  };
  return { ...ctx, io };
}

// ── Report ───────────────────────────────────────────────────────────────────────────────────

function reportCommand(ctx: CliContext, cmd: Extract<EvalCommand, { action: 'report' }>): number {
  const now = new Date();
  const subject = cmd.runs
    ? ({ kind: 'runs', runIds: cmd.runs } as const)
    : ({ kind: 'batch', manifest: requireManifest(ctx, cmd.batchId!) } as const);
  const report = buildEvalReport(subject, {
    db: ctx.db,
    dataDir: ctx.config.dataDir,
    workspaceRoot: ctx.config.workspaceRoot,
    now,
  });
  const previous = cmd.compare ? readPrevious(ctx, cmd.compare) : undefined;
  const out = cmd.out
    ? isAbsolute(cmd.out)
      ? cmd.out
      : resolve(ctx.io.cwd, cmd.out)
    : reportPath(ctx.config.workspaceRoot, now);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderReport(report, previous));
  const json = out.replace(/\.md$/, '') + '.json';
  writeFileSync(json, `${JSON.stringify(report, null, 2)}\n`);
  const t = report.totals;
  ctx.io.out(`Report: ${out}\n        ${json}`);
  ctx.io.out(
    `Finished alone: ${t.finishedAlone}/${t.videos} (exported ${t.finished}); stops needing a person: ${t.humanStops}; LLM cost $${t.costUsd.toFixed(3)}.`,
  );
  ctx.io.out(
    `Watch the videos: DATA_DIR=${report.dataDir} pnpm dev  (then http://localhost:4310/exports)`,
  );
  return EXIT.ok;
}

// ── Generator replay ─────────────────────────────────────────────────────────────────────────

/**
 * Every saved Generator answer of the batch's runs (parts included) checked again with today's
 * `generatorCheck`, no model call; the entries go to a JSON file, one line per answer and per
 * run to the terminal. Failing or unreadable answers are findings, not errors (exit 0).
 */
function replayGeneratorCommand(
  ctx: CliContext,
  cmd: Extract<EvalCommand, { action: 'replay-generator' }>,
): number {
  const manifest = requireManifest(ctx, cmd.batchId);
  const runIds = manifest.entries.flatMap((e) => [
    e.runId,
    ...listPartRuns(ctx.db, e.runId).map((p) => p.id),
  ]);
  const { entries, steps } = replayGenerator(runIds, {
    db: ctx.db,
    dataDir: ctx.config.dataDir,
    registries: approvedRegistries(ctx.db, ctx.config.dataDir),
    whatIfs: cmd.whatIfs,
  });
  for (const entry of entries) ctx.io.out(answerLine(entry));
  for (const step of steps) if (step.outcome !== 'passed') ctx.io.out(beatStepLine(step));
  const summaries = summarizeRuns(entries, steps);
  for (const summary of summaries) ctx.io.out(runLine(summary));
  const out = cmd.out
    ? isAbsolute(cmd.out)
      ? cmd.out
      : resolve(ctx.io.cwd, cmd.out)
    : join(ctx.config.dataDir, 'eval', manifest.batchId, 'generator-replay.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(entries, null, 1)}\n`);
  ctx.io.out(`${entries.length} answers from ${summaries.length} runs: ${out}`);
  return EXIT.ok;
}

function requireManifest(ctx: CliContext, batchId: string): EvalManifest {
  const manifest = readManifest(ctx.config.dataDir, batchId);
  if (!manifest) {
    throw new CliError(
      `No batch "${batchId}" in ${ctx.config.dataDir} (eval/${batchId}/manifest.json). ` +
        "Set DATA_DIR to the batch's data dir.",
    );
  }
  return manifest;
}

function readPrevious(ctx: CliContext, file: string): EvalReportFile {
  const path = isAbsolute(file) ? file : resolve(ctx.io.cwd, file);
  try {
    return EvalReportFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    throw new CliError(`${path} is not an eval report's JSON: ${(error as Error).message}`);
  }
}
