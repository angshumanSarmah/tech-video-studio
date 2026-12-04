import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  externalStageAt,
  type ExternalStage,
  type PromptPackDto,
  type StageAnswerCheckDto,
} from '@explainer-studio/shared';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { resolveDataPath, stagePackPath } from '#core/data-files.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { NotFoundError } from '#core/errors.ts';
import { exportPromptPack, rebuildPromptPack } from '#core/services/prompt-pack.ts';
import { importStageAnswer } from '#core/services/stage-import.ts';
import type { ExternalExportCommand, ExternalImportCommand } from '../args.ts';
import { CliError, EXIT, type CliContext } from '../context.ts';

/**
 * `studio external <run> export` (P1C.14): the prompt pack of the external stage the run waits
 * at, as the API's `GET …/prompt-pack` gives it (frozen on first export; `--rebuild` freezes a
 * new one). The pack stays in the data dir; `--out` copies it to a file, `--out -` prints it
 * (the summary then goes to stderr).
 */
export function externalExportCommand(ctx: CliContext, cmd: ExternalExportCommand): number {
  const stage = cmd.stage ?? waitingStage(ctx, cmd.runId);
  const deps = packDeps(ctx);
  const pack = (cmd.rebuild ? rebuildPromptPack : exportPromptPack)(deps, cmd.runId, stage);
  if (cmd.out === '-') {
    ctx.io.out(pack.text.trimEnd());
    for (const line of packSummary(pack)) ctx.io.err(line);
    return EXIT.ok;
  }
  const path = cmd.out ? copyPack(ctx, cmd.out, pack) : packFile(ctx, pack);
  for (const line of [...packSummary(pack), `Pack: ${path}`]) ctx.io.out(line);
  return EXIT.ok;
}

/**
 * `studio external <run> import` (P1C.14): a chat model's answer to the stage's frozen pack (a
 * file, or stdin), checked as the API's `POST …/import` checks it. Exit 0 when it passes, 1 with
 * its issues and the fix message to paste back into the chat (also to `--fix-out`).
 */
export async function externalImportCommand(
  ctx: CliContext,
  cmd: ExternalImportCommand,
): Promise<number> {
  const stage = cmd.stage ?? waitingStage(ctx, cmd.runId);
  const text = cmd.file === '-' ? await ctx.io.readStdin() : readAnswer(ctx, cmd.file);
  if (text.trim() === '') throw new CliError('The answer is empty: paste the chat model’s reply.');
  const result = importStageAnswer(packDeps(ctx), cmd.runId, stage, {
    text,
    checkOnly: cmd.checkOnly,
    ...(cmd.label === undefined ? {} : { label: cmd.label }),
    ...(cmd.stepId === undefined ? {} : { stepId: cmd.stepId }),
  });
  for (const line of answerLines(result)) ctx.io.out(line);
  if (result.fixMessage !== null && cmd.fixOut) {
    const path = pathOf(ctx, cmd.fixOut);
    writeFileSync(path, `${result.fixMessage}\n`);
    ctx.io.out(`Fix message: ${path}`);
  }
  return result.ok ? EXIT.ok : EXIT.failed;
}

/** Pure: an import's outcome, then (when it failed) the fix message to paste into the chat. */
export function answerLines(result: StageAnswerCheckDto): string[] {
  const what = `${result.stage} answer from ${result.label} (step ${result.stepId})`;
  const recorded = result.callId === null ? [] : [`Recorded as LLM call ${result.callId}.`];
  const fixes = result.fixes.map((fix) => `  fixed: ${fix.message}`);
  if (result.ok) {
    return [
      `${what} passes every check${result.checkOnly ? ' (checked only, nothing recorded)' : ''}.`,
      ...fixes,
      ...recorded,
    ];
  }
  return [
    `${what} fails its checks: ${result.issues.length} issue(s).`,
    ...fixes,
    ...result.issues.map((i) => `  ${i.path}: ${i.soft ? '(advisory) ' : ''}${i.message}`),
    ...recorded,
    '',
    'Fix message (paste it into the same chat):',
    result.fixMessage ?? '',
  ];
}

function packDeps(ctx: CliContext) {
  return {
    db: ctx.db,
    dataDir: ctx.config.dataDir,
    prompts: loadPromptTemplates(join(ctx.config.workspaceRoot, PROMPTS_DIR)),
  };
}

function readAnswer(ctx: CliContext, file: string): string {
  const path = pathOf(ctx, file);
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new CliError(`${path}: ${(error as NodeJS.ErrnoException).code ?? 'cannot be read'}.`);
  }
}

const pathOf = (ctx: CliContext, file: string): string =>
  isAbsolute(file) ? file : resolve(ctx.io.cwd, file);

/** The external stage the run waits at, when `--stage` is not given. */
function waitingStage(ctx: CliContext, runId: number): ExternalStage {
  const run = getRun(ctx.db, runId);
  if (!run) throw new NotFoundError('Run', runId);
  const stage = externalStageAt(run.pipelineStep);
  if (run.status !== 'awaiting_input' || !stage) {
    throw new CliError(
      `Run ${runId} is ${run.status} at ${run.pipelineStep}, not waiting for an external ` +
        `answer. Switch the stage it is at to external first.`,
    );
  }
  return stage;
}

/** Pure: what the pack is and how to use it. */
export function packSummary(pack: PromptPackDto): string[] {
  const count = (n: number) => n.toLocaleString('en-US');
  return [
    `Run ${pack.runId} · ${pack.stage} · ${pack.promptVersion} · step ${pack.stepId} ` +
      `(frozen ${pack.frozenAt})`,
    `sha ${pack.sha} · ${count(pack.chars)} characters · about ${count(pack.estTokens)} tokens`,
    pack.attach
      ? 'Long: attach the file to a new chat rather than paste it.'
      : 'Paste it into a new chat as one message.',
  ];
}

function copyPack(ctx: CliContext, out: string, pack: PromptPackDto): string {
  const path = pathOf(ctx, out);
  writeFileSync(path, pack.text);
  return path;
}

const packFile = (ctx: CliContext, pack: PromptPackDto): string =>
  resolveDataPath(ctx.config.dataDir, stagePackPath(pack.runId, pack.stage, pack.stepId));
