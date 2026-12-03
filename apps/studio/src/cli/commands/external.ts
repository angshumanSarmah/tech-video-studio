import { writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { externalStageAt, type ExternalStage, type PromptPackDto } from '@explainer-studio/shared';
import { loadPromptTemplates, PROMPTS_DIR } from '#core/agents/prompts/templates.ts';
import { resolveDataPath, stagePackPath } from '#core/data-files.ts';
import { getRun } from '#core/db/repositories/runs.ts';
import { NotFoundError } from '#core/errors.ts';
import { exportPromptPack, rebuildPromptPack } from '#core/services/prompt-pack.ts';
import type { ExternalExportCommand } from '../args.ts';
import { CliError, EXIT, type CliContext } from '../context.ts';

/**
 * `studio external <run> export` (P1C.14): the prompt pack of the external stage the run waits
 * at, as the API's `GET …/prompt-pack` gives it (frozen on first export; `--rebuild` freezes a
 * new one). The pack stays in the data dir; `--out` copies it to a file, `--out -` prints it
 * (the summary then goes to stderr).
 */
export function externalExportCommand(ctx: CliContext, cmd: ExternalExportCommand): number {
  const stage = cmd.stage ?? waitingStage(ctx, cmd.runId);
  const deps = {
    db: ctx.db,
    dataDir: ctx.config.dataDir,
    prompts: loadPromptTemplates(join(ctx.config.workspaceRoot, PROMPTS_DIR)),
  };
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
  const path = isAbsolute(out) ? out : resolve(ctx.io.cwd, out);
  writeFileSync(path, pack.text);
  return path;
}

const packFile = (ctx: CliContext, pack: PromptPackDto): string =>
  resolveDataPath(ctx.config.dataDir, stagePackPath(pack.runId, pack.stage, pack.stepId));
