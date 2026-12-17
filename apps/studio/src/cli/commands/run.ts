import { readFileSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import {
  MANUAL_AUTO_APPROVE,
  topicMatchMessage,
  UPLOAD_EXTENSIONS,
  uploadExtension,
  type AddSourceRequest,
  type RunSettingsInput,
} from '@explainer-studio/shared';
import { listSeries } from '#core/db/repositories/series.ts';
import { createTopic } from '#core/db/repositories/topics.ts';
import { startRun } from '#core/services/runs.ts';
import { addSource, uploadSource, type Upload } from '#core/services/sources.ts';
import type { RunCommand, SeriesTag } from '../args.ts';
import { CliError, type CliContext } from '../context.ts';
import { withWorker } from '../host.ts';
import { driveRun } from '../session.ts';

/**
 * `studio run` (P1C.9b): the topic, its sources and the run, through the same services as the
 * API, then the run followed. Every source is read and checked before anything is created, so a
 * typo in a path leaves no half-made topic behind.
 */
export async function runCommand(ctx: CliContext, cmd: RunCommand): Promise<number> {
  const seriesId = seriesIdOf(ctx, cmd.series);
  const sources = await readSources(ctx, cmd);
  return withWorker(ctx, cmd.dryRun, async () => {
    const runId = startTopicRun(ctx, cmd, seriesId, sources);
    return driveRun(ctx, runId, 0);
  });
}

/**
 * Creates the topic, its sources and the run (with its first job), and prints the run's
 * close-topic warnings. Returns the run id; the caller follows it (`driveRun`).
 */
export function startTopicRun(
  ctx: CliContext,
  cmd: RunCommand,
  seriesId: number,
  sources: readonly ReadSource[],
): number {
  const topic = createTopic(ctx.db, {
    title: cmd.topic,
    ...(cmd.angle ? { notes: cmd.angle } : {}),
  });
  for (const source of sources) {
    if (source.kind === 'upload') uploadSource(ctx.db, ctx.config.dataDir, topic.id, source.upload);
    else addSource(ctx.db, ctx.config.dataDir, topic.id, source.request);
  }
  const { run, warnings } = startRun(ctx.db, {
    topicId: topic.id,
    seriesId,
    settings: runSettings(cmd),
    app: ctx.appSettings(),
  });
  ctx.io.out(
    `Run ${run.id} started: "${cmd.topic}" (topic ${topic.id}, ${sources.length} sources).`,
  );
  for (const match of warnings) ctx.io.out(`Warning: ${topicMatchMessage(match)}`);
  return run.id;
}

/**
 * Pure: which gates the run approves itself. Nothing named means the default profile
 * (`DEFAULT_AUTO_APPROVE`: gates 1-3 on, the draft manual), so it is left out of the overrides
 * and the run's record says it chose nothing. `--manual-gates` is the older profile, and
 * `--auto-final` approves the draft too (what `eval run` wants).
 */
export function gateSettings(cmd: RunCommand): RunSettingsInput['autoApprove'] {
  const gates = {
    ...(cmd.manualGates ? MANUAL_AUTO_APPROVE : {}),
    ...(cmd.autoFinal ? { draft: true } : {}),
  };
  return Object.keys(gates).length > 0 ? gates : undefined;
}

/** Pure: the run's overrides from the flags. */
export function runSettings(cmd: RunCommand): RunSettingsInput {
  const video = {
    ...(cmd.level ? { explanationLevel: cmd.level } : {}),
    ...(cmd.wordsPerSec ? { wordsPerSec: cmd.wordsPerSec } : {}),
  };
  const autoApprove = gateSettings(cmd);
  return {
    ...(autoApprove ? { autoApprove } : {}),
    ...(cmd.lengthSec ? { lengthOverrideSec: cmd.lengthSec } : {}),
    ...(cmd.format ? { format: cmd.format } : {}),
    ...(cmd.capUsd ? { budget: { maxRunUsd: cmd.capUsd } } : {}),
    ...(cmd.disagreements ? { research: { disagreementBlocks: cmd.disagreements } } : {}),
    ...(Object.keys(video).length > 0 ? { video } : {}),
    ...(cmd.external ? { external: { stages: [...cmd.external] } } : {}),
  };
}

export function seriesIdOf(ctx: CliContext, tag: SeriesTag): number {
  const all = listSeries(ctx.db);
  const series = all.find((s) => s.tag === tag);
  if (series) return series.id;
  const known = all.map((s) => s.tag).join(', ') || 'none';
  throw new CliError(
    `No series "${tag}" in this data dir (series: ${known}). Create it with ` +
      `pnpm studio series add ${tag} --name "<name>" --label "<HUD LABEL>" --accent <#rrggbb>.`,
  );
}

export type ReadSource =
  | { readonly kind: 'upload'; readonly upload: Upload }
  | { readonly kind: 'request'; readonly request: AddSourceRequest };

export async function readSources(ctx: CliContext, cmd: RunCommand): Promise<ReadSource[]> {
  const files = cmd.sources.map((source): ReadSource => {
    if (/^https?:\/\//i.test(source))
      return { kind: 'request', request: { kind: 'url', url: source } };
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) {
      throw new CliError(`${source}: only http and https URLs are fetched.`);
    }
    if (!uploadExtension(source)) {
      throw new CliError(`${source}: only ${UPLOAD_EXTENSIONS.join(', ')} files are read.`);
    }
    return { kind: 'upload', upload: { name: basename(source), bytes: readFile(ctx, source) } };
  });
  const texts: ReadSource[] = [];
  for (const { title, path } of cmd.texts) {
    const text = path === '-' ? await ctx.io.readStdin() : readFile(ctx, path).toString();
    if (text.trim() === '') throw new CliError(`--text "${title}": the text is empty.`);
    texts.push({ kind: 'request', request: { kind: 'text', title, text } });
  }
  return [...files, ...texts];
}

function readFile(ctx: CliContext, path: string): Buffer {
  const full = isAbsolute(path) ? path : resolve(ctx.io.cwd, path);
  try {
    return readFileSync(full);
  } catch (error) {
    throw new CliError(`${full}: ${(error as NodeJS.ErrnoException).code ?? 'cannot be read'}.`);
  }
}
