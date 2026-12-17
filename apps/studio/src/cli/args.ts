import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import {
  ALL_WHAT_IFS,
  WHAT_IF_NAMES,
  type WhatIfName,
} from '#worker/eval/generator-replay/names.ts';
import {
  ASSET_FAMILIES,
  DEFAULT_USAGE_VIDEOS,
  DISAGREEMENT_BLOCKS,
  EXTERNAL_STAGES,
  ExternalLabelSchema,
  type ExternalStage,
  GATE_IDS,
  MEMORY_RULE_SCOPES,
  MEMORY_RULE_STATUSES,
  RuleTextSchema,
  type GateId,
  type MemoryRuleAction,
  type MemoryRuleScope,
  type MemoryRuleStatus,
  EXPLANATION_LEVELS,
  FIX_FIELDS,
  fieldsForFeedback,
  MAX_USAGE_VIDEOS,
  REGENERATE_TARGETS,
  VIDEO_FORMATS,
  AVOID_NAME_KINDS,
  type AvoidName,
  type AvoidNameKind,
  type DisagreementBlocks,
  type ExplanationLevel,
  RERUN_STEPS,
  CreateSeriesRequestSchema,
  type CreateSeriesRequest,
  SeriesTagSchema,
  TOPIC_CLASSES,
  type FixField,
  type RegenerateTarget,
  type RerunStep,
  type VideoFormat,
} from '@explainer-studio/shared';

/**
 * The studio CLI's commands (P1C.9b), parsed from argv. Pure: no I/O; a bad command is a
 * `UsageError` whose message says what is wrong, then the usage.
 */

/** A series' tag (`--series`): any lowercase slug; the command checks it names a series. */
export type SeriesTag = string;

/** `--text "<title>=<file or ->"`: pasted text from a file, or from stdin (`-`). */
export interface TextSource {
  readonly title: string;
  readonly path: string;
}

export interface RunCommand {
  readonly kind: 'run';
  readonly topic: string;
  readonly series: SeriesTag;
  readonly sources: readonly string[];
  readonly texts: readonly TextSource[];
  readonly angle?: string;
  readonly level?: ExplanationLevel;
  readonly lengthSec?: number;
  readonly format?: VideoFormat;
  readonly capUsd?: number;
  readonly wordsPerSec?: number;
  /** Which source disagreements block gate 1 (`research.disagreementBlocks`). */
  readonly disagreements?: DisagreementBlocks;
  /** Every gate waits for a person (the profile before the default moved). */
  readonly manualGates: boolean;
  /** Gate 4 approves itself too when nothing blocks (gates 1-3 already do). */
  readonly autoFinal: boolean;
  /** Stages answered in an external chat model whenever the run reaches them (P1C.14). */
  readonly external?: readonly ExternalStage[];
  readonly dryRun?: string;
}

/** `proposeRule`: the Analyst proposes a style rule from the decision's text (P1C.10). */
export type GateAction =
  /** `externalNext`: the next external stage waits for an external answer (P1C.14). */
  /** `reason`: "Accept anyway" — approve although the review still finds something. */
  (
    | {
        readonly action: 'approve';
        readonly notes?: string;
        readonly externalNext?: boolean;
        readonly reason?: string;
      }
    | { readonly action: 'reject'; readonly notes?: string }
    /** "Fix automatically": the gate's blocking findings go back to their agents, once. */
    | { readonly action: 'fix'; readonly notes?: string }
    | { readonly action: 'edit'; readonly file: string; readonly notes?: string }
    | {
        readonly action: 'regenerate';
        readonly target: RegenerateTarget;
        readonly beatId?: string;
        readonly fields?: readonly FixField[];
        readonly sourceId?: number;
        readonly feedback?: string;
        /** The rerun (the Researcher or the Director) is answered externally (P1C.14). */
        readonly external?: boolean;
      }
  ) & { readonly proposeRule?: boolean };

/** `studio rules …` (P1C.10): style rules before the UI exists. */
export type RulesCommand = { readonly kind: 'rules' } & (
  | {
      readonly action: 'list';
      readonly status?: MemoryRuleStatus;
      readonly scope?: MemoryRuleScope;
    }
  | { readonly action: 'add'; readonly scope: MemoryRuleScope; readonly text: string }
  | {
      readonly action: 'update';
      readonly id: number;
      readonly change?: MemoryRuleAction;
      readonly text?: string;
      readonly scope?: MemoryRuleScope;
    }
  | { readonly action: 'delete'; readonly id: number }
  | {
      readonly action: 'propose';
      readonly from:
        { readonly eventId: number } | { readonly runId: number; readonly gate: GateId };
      readonly dryRun?: string;
    }
);

/** `studio assets …` (P1C.12): the asset library and its drafts before the UI exists. */
export type AssetsCommand = { readonly kind: 'assets' } & (
  | {
      readonly action: 'list';
      readonly status?: string;
      readonly family?: string;
      readonly q?: string;
    }
  | { readonly action: 'show'; readonly id: string }
  | {
      readonly action: 'add';
      readonly file: string;
      readonly id: string;
      readonly name: string;
      readonly family: string;
      readonly tags: readonly string[];
      readonly aliases: readonly string[];
      readonly description?: string;
      readonly licence?: string;
      readonly source?: string;
    }
  | {
      readonly action: 'draft';
      readonly name: string;
      readonly family: string;
      readonly description: string;
      readonly id?: string;
      readonly dryRun?: string;
    }
  | {
      readonly action: 'approve';
      readonly id: string;
      readonly variant: number;
      readonly tags?: readonly string[];
      readonly aliases?: readonly string[];
      readonly note?: string;
      readonly dryRun?: string;
    }
  | { readonly action: 'missing'; readonly runId: number }
  | {
      readonly action: 'resolve';
      readonly runId: number;
      readonly id: string;
      readonly resolution:
        | {
            readonly action: 'approve-draft';
            readonly variant: number;
            readonly tags?: string[];
            readonly aliases?: string[];
          }
        | { readonly action: 'swap'; readonly to: string }
        | { readonly action: 'skip'; readonly note?: string };
      readonly dryRun?: string;
    }
  | { readonly action: 'reject'; readonly id: string; readonly note: string }
  | {
      readonly action: 'regenerate';
      readonly id: string;
      readonly note: string;
      readonly dryRun?: string;
    }
);

/** `studio references …` (P1C.11): the reference library before the UI exists. */
export type ReferencesCommand = { readonly kind: 'references' } & (
  | { readonly action: 'list' }
  | {
      readonly action: 'add';
      /** A breakdown file, or `-` for stdin. */
      readonly file: string;
      readonly title?: string;
      readonly avoid: readonly AvoidName[];
      readonly attach: readonly string[];
      readonly dryRun?: string;
    }
  | { readonly action: 'show'; readonly ref: string; readonly json: boolean }
  | { readonly action: 'edit'; readonly ref: string; readonly file?: string }
  | { readonly action: 'reanalyze'; readonly ref: string; readonly dryRun?: string }
  | {
      readonly action: 'pick';
      readonly from:
        { readonly runId: number } | { readonly topic: string; readonly series: SeriesTag };
    }
);

/** `studio eval …`: the reliability eval batch (preflight, run, report). */
export type EvalCommand = { readonly kind: 'eval' } & (
  | { readonly action: 'preflight'; readonly file: string }
  | { readonly action: 'run'; readonly file: string }
  | {
      readonly action: 'report';
      /** A batch in the data dir; or `runs`, any runs (an ad-hoc report). */
      readonly batchId?: string;
      readonly runs?: readonly number[];
      readonly out?: string;
      readonly compare?: string;
    }
  | {
      readonly action: 'replay-generator';
      readonly batchId: string;
      /** The what-ifs to run besides the plain replay (`--what-if all`: every one). */
      readonly whatIfs: readonly WhatIfName[];
      readonly out?: string;
    }
);

/** `external <run> export`: an external stage's prompt pack (P1C.14). */
export interface ExternalExportCommand {
  readonly kind: 'external-export';
  readonly runId: number;
  /** Default: the stage the run waits at. */
  readonly stage?: ExternalStage;
  /** A file to copy the pack to, or `-` for stdout; default: only its path in the data dir. */
  readonly out?: string;
  /** Freeze a new pack from the run as it is now (the old step is skipped). */
  readonly rebuild: boolean;
}

/** `external <run> import`: a chat model's answer to the frozen pack, checked (P1C.14). */
export interface ExternalImportCommand {
  readonly kind: 'external-import';
  readonly runId: number;
  /** Default: the stage the run waits at. */
  readonly stage?: ExternalStage;
  /** The answer's file, or `-` for stdin (the default). */
  readonly file: string;
  /** Which chat answered; default the step's label. */
  readonly label?: string;
  /** The step the pack names: refused when the pack was rebuilt since. */
  readonly stepId?: number;
  /** Check it and record nothing. */
  readonly checkOnly: boolean;
  /** Also write the fix message to this file when the answer fails. */
  readonly fixOut?: string;
  /** The worker that follows the run after a passing import replays answers from here. */
  readonly dryRun?: string;
}

/** `external <run> mode in-app|external`: the stage the run is at switched, this step only (P1C.14). */
export interface ExternalModeCommand {
  readonly kind: 'external-mode';
  readonly runId: number;
  readonly external: boolean;
  /** Default: the external stage the run is at. */
  readonly stage?: ExternalStage;
  /** The label imports default to (`settings.external.label`). */
  readonly label?: string;
  /** The worker that follows the run afterwards replays answers from here. */
  readonly dryRun?: string;
}

/** `studio series` (list) and `studio series add <tag> …` (a new series, checked as the API's). */
export type SeriesCommand =
  | { readonly kind: 'series'; readonly action: 'list' }
  | { readonly kind: 'series'; readonly action: 'add'; readonly series: CreateSeriesRequest };

export type Command =
  | { readonly kind: 'help' }
  | SeriesCommand
  | EvalCommand
  | RunCommand
  | {
      readonly kind: 'gate';
      readonly runId: number;
      readonly decision: GateAction;
      readonly dryRun?: string;
    }
  | {
      readonly kind: 'resume';
      readonly runId: number;
      readonly from?: RerunStep;
      readonly only?: RerunStep;
      readonly capUsd?: number;
      readonly dryRun?: string;
    }
  | { readonly kind: 'status'; readonly runId?: number }
  | { readonly kind: 'cost'; readonly runId: number }
  | { readonly kind: 'usage'; readonly videos: number }
  | { readonly kind: 'exports-metadata'; readonly exportId: number }
  | ExternalExportCommand
  | ExternalImportCommand
  | ExternalModeCommand
  | RulesCommand
  | ReferencesCommand
  | AssetsCommand
  | {
      readonly kind: 'render';
      readonly file: string;
      readonly final: boolean;
      readonly series: SeriesTag;
      readonly dryRun?: string;
    };

export const USAGE = `Usage: pnpm studio <command> [options]

  run "<topic>" --series <tag> [--source <url|file>]... [--text "<title>=<file|->"]...
      [--angle <text>] [--level beginner|intermediate|expert] [--length <sec>] [--format full|card]
      [--cap <usd>] [--words-per-sec <n>] [--disagreements numbers|all|none] [--manual-gates]
      [--auto-final] [--external ${EXTERNAL_STAGES.join(',')}] [--dry-run <dir>]
        Start a run and follow it. Gates 1-3 approve themselves when nothing blocks (and try one
        automatic fix when something does); the draft is the review you are asked for.
        --manual-gates stops at all four; --auto-final approves the draft too. --auto is accepted
        and does nothing. --disagreements: which source disagreements stop gate 1 (default: those
        involving a number). --external: stages you answer in a chat model (the run waits for
        your answer: see external). Files: .md .markdown .txt .pdf .docx .csv .json.
  gate <run> approve [--notes <text>] [--reason <text>] [--propose-rule] [--external-next]
  gate <run> reject [--notes <text>] [--propose-rule]
  gate <run> edit <file.json> [--notes <text>] [--propose-rule]
  gate <run> regenerate (--beat <id> [--fields a,b] | --target <role> [--source-id <n>]) [--feedback <text>] [--propose-rule] [--external]
  gate <run> fix [--notes <text>] [--propose-rule]
        Fix automatically: what blocks the gate goes back to the agents that own it, as one
        repair round on those beats. Prints why nothing happened when no repair can touch it.
        Decide at the gate the run waits at, then follow it. --fields defaults to what the
        feedback is about (board, narration, or both). --propose-rule: the Analyst proposes a
        style rule from the notes (or feedback); you accept it or not. --reason: accept anyway,
        approving although the review still finds something (refused while a check blocks the
        gate: a check says the video is wrong). --external-next: the
        next stage (the Director after gate 1, the Scriptwriter after gate 2) is answered in a
        chat model; --external: the Researcher or the Director is redone in one.
  resume <run> [--from <step> | --only <step>] [--cap <usd>] [--dry-run <dir>]
        Follow a run again: a failed run goes on from its failed step, a paused one after --cap.
        --from reruns a step and everything after it; --only reruns one step and stops at the
        gate it feeds. Steps: ${RERUN_STEPS.join(', ')}.
  series                  The series: tag, name, HUD label and accent. --series takes a tag.
  series add <tag> --name "<name>" --label "<HUD LABEL>" --accent <#rrggbb> [--topic-class <class>]
        A new series (tag: a lowercase slug). The label must fit the video HUD and the accent
        must be readable on the default video theme; a refusal says how to fix it. --topic-class
        (${TOPIC_CLASSES.join(', ')}) is the class reference retrieval expects for its topics.
  status [<run>]          Recent runs, or one run with its gates, parts and the worker lock.
  cost <run>              The run's LLM cost per role (a multi-part video: every part).
  rules [--status <s>] [--scope <s>]      Style rules (statuses: ${MEMORY_RULE_STATUSES.join(', ')}).
  rules add --scope <scope> "<text>"      A rule written by hand, active at once.
  rules accept <id> [--text "<t>"] [--scope <s>] · rules reject <id> · rules edit <id> [--text] [--scope]
  rules on <id> · rules off <id> · rules rm <id>
  rules propose (--event <id> | --run <id> --gate <gate>) [--dry-run <dir>]
        The Analyst proposes a style rule from a gate decision's note (--run/--gate: the newest
        note at that gate). Scopes: ${MEMORY_RULE_SCOPES.join(', ')} (all: the three writers).
  references                                The reference library: slug, status, class, devices.
  references add <file|-> [--title <t>] [--avoid [<kind>:]<name>]... [--attach <image>]... [--dry-run <dir>]
        Paste a breakdown (a file, or - for stdin); the Reference analyst turns it into a
        structure-only record. --avoid: a name only code reads (kinds: ${AVOID_NAME_KINDS.join(', ')};
        default brand). Screenshots are kept for you, never sent to a model.
  references show <ref> [--json] · references edit <ref> [<record.json>] · references reanalyze <ref>
        <ref> is a slug or an id. edit opens $EDITOR on the record (or saves the file given).
  references pick (--run <id> | --topic "<title>" --series <tag>)
        Which references the Director would be shown, every one scored with its reasons.
  assets [--status draft|approved|rejected] [--family <f>] [--q "<words>"]
        The asset library: id, family, status (drafts: queued, drafting, ready or failed).
  assets show <id>        One asset: a draft's variants, sheet, requests, notes and cost.
  assets add <file.svg> --id <id> --name "<name>" --family <family> [--tags a,b] [--alias <id>]...
      [--description "<what it shows>"] [--licence <spdx>] [--source <where from>]
        Add your own SVG to the asset library, approved: it is sanitized first (anything unsafe
        refused, editor leftovers fixed). Families: ${ASSET_FAMILIES.join(', ')}.
  assets draft "<name>" --family <family> --description "<what it shows>" [--id <id>] [--dry-run <dir>]
        The Asset drafter draws three variants and a preview sheet; nothing is approved for you.
  assets approve <id> --variant <n> [--tags a,b] [--alias <id>]... [--note "<n>"] [--dry-run <dir>]
        Runs waiting at gate 3 or 4 on it render their stills or draft again (followed).
  assets missing <run>    A run's missing assets: where each is used, its request, draft and suggestions.
  assets resolve <run> <id> (approve --variant <n> | swap <to> | skip [--note "<n>"]) [--dry-run <dir>]
        At gate 3 or 4: approve its draft (stills or draft render again), swap every use (an
        edit, then a scoped curate), or skip it (the final render stays refused).
  assets reject <id> --note "<why>" · assets regenerate <id> --note "<feedback>" [--dry-run <dir>]
  usage [--videos <n>]    What the last n exported videos used (default ${DEFAULT_USAGE_VIDEOS}): each
                          video's hook, ending and main patterns, then counts per kind.
  exports metadata <export>   An export's title options (the picked one marked), description
                              and hashtags, to copy for the upload.
  external <run> export [--stage ${EXTERNAL_STAGES.join('|')}] [--out <file|->] [--rebuild]
        The prompt pack of the external stage the run waits at, to paste into a chat model:
        frozen on first export, the same after; --rebuild freezes a new one. --out - prints it.
  external <run> import [<file>|-] [--stage <stage>] [--label <chat>] [--step <id>]
                        [--check-only] [--fix-out <file>] [--dry-run <dir>]
        Check a chat model's answer to that pack (stdin by default), exactly as the app checks
        its own agent's; --check-only records nothing. Exit 1 with the issues and the fix
        message to paste back into the chat. An answer that passes finishes the stage (no
        model call) and the run is followed.
  external <run> mode in-app|external [--stage <stage>] [--label <chat>] [--dry-run <dir>]
        Switch the stage the run is at (this step only) to the in-app agent (its job is queued)
        or to a chat model (the run waits for your answer); --label: the label imports default
        to. The run is followed.
  render <spec.json> [--draft|--final] [--series <tag>] [--dry-run <dir>]
        Render a saved spec (no LLM calls): the draft, or the final as well.
  eval preflight <batch.json>     Check an eval batch can run unattended: API key, a data dir
                                  of its own, a clean tree, the worker, TTS, every source.
  eval run <batch.json>           Run the batch's topics one after another with every gate on
                                  auto; run it again to resume. Use its own DATA_DIR.
  eval report (<batch-id> | --runs <id,id…>) [--out <file.md>] [--compare <earlier.json>]
        The reliability report (default docs/eval/<date>.md, with its JSON beside it).
  eval replay-generator <batch-id> [--what-if <name>]… [--out <file.json>]
        Check every saved Generator answer of the batch again with today's checks (no model
        call): pass/fail per answer and per run, written as JSON (default
        <DATA_DIR>/eval/<batch-id>/generator-replay.json). What-ifs: hudTight, hudHead,
        allBands, allBandsGutter48, extraH, gutter, head2, fresh, or all.

With a terminal, gates show a summary and ask what to do; without one, the CLI stops at a gate
and prints the exact commands.`;

export class UsageError extends Error {
  override readonly name = 'UsageError';
}

export function parseCommand(argv: readonly string[]): Command {
  const [name, ...rest] = argv;
  switch (name) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      return { kind: 'help' };
    case 'run':
      return parseRun(rest);
    case 'gate':
      return parseGate(rest);
    case 'resume':
      return parseResume(rest);
    case 'status':
      return parseStatus(rest);
    case 'series':
      return parseSeries(rest);
    case 'cost':
      return { kind: 'cost', runId: runIdOf(positionals(rest, 1, 'cost <run>')[0]) };
    case 'usage':
      return parseUsage(rest);
    case 'exports':
      return parseExports(rest);
    case 'external':
      return parseExternal(rest);
    case 'rules':
      return parseRules(rest);
    case 'references':
      return parseReferences(rest);
    case 'assets':
      return parseAssets(rest);
    case 'render':
      return parseRender(rest);
    case 'eval':
      return parseEval(rest);
    default:
      throw new UsageError(`Unknown command "${name}".`);
  }
}

function parse(args: readonly string[], options: ParseArgsOptionsConfig) {
  try {
    return parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function positionals(args: readonly string[], count: number, form: string): string[] {
  const { positionals: found } = parse(args, {});
  if (found.length !== count) throw new UsageError(`Expected: ${form}`);
  return found;
}

function parseRun(args: readonly string[]): RunCommand {
  const { values, positionals: found } = parse(args, {
    series: { type: 'string' },
    source: { type: 'string', multiple: true },
    text: { type: 'string', multiple: true },
    angle: { type: 'string' },
    level: { type: 'string' },
    length: { type: 'string' },
    format: { type: 'string' },
    cap: { type: 'string' },
    'words-per-sec': { type: 'string' },
    disagreements: { type: 'string' },
    // Accepted and ignored: gates 1-3 now approve themselves by default.
    auto: { type: 'boolean' },
    'manual-gates': { type: 'boolean' },
    'auto-final': { type: 'boolean' },
    external: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  const [topic, ...extra] = found;
  if (!topic?.trim() || extra.length > 0) {
    throw new UsageError('Expected: run "<topic>" --series <tag> (quote the topic).');
  }
  const sources = (values.source ?? []) as string[];
  const texts = ((values.text ?? []) as string[]).map(textSource);
  if (sources.length + texts.length === 0) {
    throw new UsageError('A run needs at least one --source or --text.');
  }
  return {
    kind: 'run',
    topic: topic.trim(),
    series: seriesTag(values.series),
    sources,
    texts,
    ...optional('angle', text(values.angle)),
    ...optional('level', oneOf('--level', values.level, EXPLANATION_LEVELS)),
    ...optional('lengthSec', positiveNumber('--length', values.length)),
    ...optional('format', oneOf('--format', values.format, VIDEO_FORMATS)),
    ...optional('capUsd', positiveNumber('--cap', values.cap)),
    ...optional('wordsPerSec', positiveNumber('--words-per-sec', values['words-per-sec'])),
    ...optional(
      'disagreements',
      oneOf('--disagreements', values.disagreements, DISAGREEMENT_BLOCKS),
    ),
    manualGates: values['manual-gates'] === true,
    autoFinal: values['auto-final'] === true,
    ...optional('external', externalStages(values.external)),
    ...optional('dryRun', text(values['dry-run'])),
  };
}

/** `--external research,direct`: each stage once, from `EXTERNAL_STAGES`. */
function externalStages(value: unknown): ExternalStage[] | undefined {
  if (value === undefined) return undefined;
  const stages = (typeof value === 'string' ? value : '')
    .split(',')
    .map((stage) => oneOf('--external', stage.trim(), EXTERNAL_STAGES, true));
  if (new Set(stages).size !== stages.length)
    throw new UsageError('--external: list each stage once.');
  return stages;
}

/** `"<title>=<file or ->"`: the title is everything before the last `=`. */
export function textSource(value: string): TextSource {
  const at = value.lastIndexOf('=');
  const title = value.slice(0, Math.max(at, 0)).trim();
  const path = value.slice(at + 1).trim();
  if (at < 0 || !title || !path) {
    throw new UsageError(`--text takes "<title>=<file>" or "<title>=-" (stdin), not "${value}".`);
  }
  return { title, path };
}

function parseGate(args: readonly string[]): Command {
  const { values, positionals: found } = parse(args, {
    notes: { type: 'string' },
    beat: { type: 'string' },
    fields: { type: 'string' },
    target: { type: 'string' },
    'source-id': { type: 'string' },
    feedback: { type: 'string' },
    'propose-rule': { type: 'boolean' },
    'external-next': { type: 'boolean' },
    external: { type: 'boolean' },
    reason: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  const [run, action, file, ...extra] = found;
  const runId = runIdOf(run);
  const dryRun = optional('dryRun', text(values['dry-run']));
  const notes = optional('notes', text(values.notes));
  const propose = values['propose-rule'] === true ? { proposeRule: true } : {};
  refuseMisplaced('--external-next', values['external-next'], action, 'approve');
  refuseMisplaced('--reason', values['reason'] !== undefined, action, 'approve');
  refuseMisplaced('--external', values.external, action, 'regenerate');
  const only = (allowed: number) => {
    if (extra.length > 0 || (allowed === 0 && file !== undefined)) {
      throw new UsageError(`Too many arguments for gate ${action ?? ''}.`);
    }
  };
  switch (action) {
    case 'approve': {
      only(0);
      const next = values['external-next'] === true ? { externalNext: true } : {};
      const reason = optional('reason', text(values['reason']));
      return {
        kind: 'gate',
        runId,
        decision: { action, ...notes, ...propose, ...next, ...reason },
        ...dryRun,
      };
    }
    case 'reject':
    case 'fix':
      only(0);
      return { kind: 'gate', runId, decision: { action, ...notes, ...propose }, ...dryRun };
    case 'edit':
      only(1);
      if (!file) throw new UsageError('Expected: gate <run> edit <file.json>');
      return { kind: 'gate', runId, decision: { action, file, ...notes, ...propose }, ...dryRun };
    case 'regenerate': {
      only(0);
      const external = values.external === true ? { external: true } : {};
      const decision = { ...regenerate(values), ...propose, ...external };
      return { kind: 'gate', runId, decision, ...dryRun };
    }
    default:
      throw new UsageError('Expected: gate <run> approve|reject|edit|regenerate|fix');
  }
}

/** A gate flag given to a decision it does not apply to. */
function refuseMisplaced(flag: string, value: unknown, action: string | undefined, on: string) {
  if (value === true && action !== on) throw new UsageError(`${flag} goes with gate <run> ${on}.`);
}

function regenerate(values: Record<string, unknown>): GateAction {
  const beatId = text(values['beat']);
  const feedback = optional('feedback', text(values['feedback']));
  if (beatId !== undefined) {
    if (values['target'] !== undefined) throw new UsageError('Give --beat or --target, not both.');
    const given = text(values['fields']);
    // Without --fields, the note decides: a note about the board calls only the Generator.
    const fields = given
      ? given.split(',').map((f) => oneOf('--fields', f.trim(), FIX_FIELDS, true))
      : fieldsForFeedback(feedback.feedback ?? '');
    return { action: 'regenerate', target: 'beat', beatId, fields, ...feedback };
  }
  const target = oneOf('--target', values['target'], REGENERATE_TARGETS, true);
  return {
    action: 'regenerate',
    target,
    ...optional('sourceId', positiveNumber('--source-id', values['source-id'])),
    ...feedback,
  };
}

function parseResume(args: readonly string[]): Command {
  const { values, positionals: found } = parse(args, {
    from: { type: 'string' },
    only: { type: 'string' },
    cap: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  if (found.length !== 1) throw new UsageError('Expected: resume <run> [--from|--only <step>]');
  if (values.from !== undefined && values.only !== undefined) {
    throw new UsageError('Give --from or --only, not both.');
  }
  return {
    kind: 'resume',
    runId: runIdOf(found[0]),
    ...optional('from', oneOf('--from', values.from, RERUN_STEPS)),
    ...optional('only', oneOf('--only', values.only, RERUN_STEPS)),
    ...optional('capUsd', positiveNumber('--cap', values.cap)),
    ...optional('dryRun', text(values['dry-run'])),
  };
}

function parseStatus(args: readonly string[]): Command {
  const { positionals: found } = parse(args, {});
  if (found.length > 1) throw new UsageError('Expected: status [<run>]');
  return found[0] === undefined ? { kind: 'status' } : { kind: 'status', runId: runIdOf(found[0]) };
}

const RULE_CHANGES: Readonly<Record<string, MemoryRuleAction | undefined>> = {
  accept: 'accept',
  reject: 'reject',
  on: 'activate',
  off: 'deactivate',
  edit: undefined,
};

function parseRules(args: readonly string[]): RulesCommand {
  const { values, positionals: found } = parse(args, {
    status: { type: 'string' },
    scope: { type: 'string' },
    text: { type: 'string' },
    event: { type: 'string' },
    run: { type: 'string' },
    gate: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  const [sub = 'list', ...rest] = found;
  const scope = optional('scope', oneOf('--scope', values.scope, MEMORY_RULE_SCOPES));
  const ruleId = () => {
    if (rest.length !== 1) throw new UsageError(`Expected: rules ${sub} <id>`);
    return idOf('rule', rest[0]);
  };
  switch (sub) {
    case 'list':
      if (rest.length > 0) throw new UsageError('Expected: rules [--status <s>] [--scope <s>]');
      return {
        kind: 'rules',
        action: 'list',
        ...optional('status', oneOf('--status', values.status, MEMORY_RULE_STATUSES)),
        ...scope,
      };
    case 'add': {
      if (rest.length !== 1 || !scope.scope) {
        throw new UsageError('Expected: rules add --scope <scope> "<text>"');
      }
      return { kind: 'rules', action: 'add', scope: scope.scope, text: ruleText(rest[0]) };
    }
    case 'accept':
    case 'reject':
    case 'on':
    case 'off':
    case 'edit': {
      const id = ruleId();
      const change = RULE_CHANGES[sub];
      const newText = text(values.text);
      if (sub === 'edit' && newText === undefined && !scope.scope) {
        throw new UsageError('Expected: rules edit <id> [--text "<text>"] [--scope <scope>]');
      }
      return {
        kind: 'rules',
        action: 'update',
        id,
        ...(change ? { change } : {}),
        ...(newText !== undefined ? { text: ruleText(newText) } : {}),
        ...scope,
      };
    }
    case 'rm':
      return { kind: 'rules', action: 'delete', id: ruleId() };
    case 'propose':
      return {
        kind: 'rules',
        action: 'propose',
        from: proposeFrom(values, rest),
        ...optional('dryRun', text(values['dry-run'])),
      };
    default:
      throw new UsageError(
        `Unknown rules command "${sub}": list, add, accept, reject, edit, on, off, rm or propose.`,
      );
  }
}

function proposeFrom(
  values: Record<string, unknown>,
  rest: readonly string[],
): Extract<RulesCommand, { action: 'propose' }>['from'] {
  const form = 'rules propose (--event <id> | --run <id> --gate <gate>)';
  if (rest.length > 0) throw new UsageError(`Expected: ${form}`);
  if (values.event !== undefined) {
    if (values.run !== undefined || values.gate !== undefined)
      throw new UsageError(`Expected: ${form}`);
    return { eventId: idOf('event', text(values.event)) };
  }
  if (values.run === undefined || values.gate === undefined)
    throw new UsageError(`Expected: ${form}`);
  return { runId: runIdOf(text(values.run)), gate: oneOf('--gate', values.gate, GATE_IDS, true) };
}

function parseAssets(args: readonly string[]): AssetsCommand {
  const { values, positionals: found } = parse(args, {
    id: { type: 'string' },
    name: { type: 'string' },
    family: { type: 'string' },
    tags: { type: 'string' },
    alias: { type: 'string', multiple: true },
    description: { type: 'string' },
    licence: { type: 'string' },
    source: { type: 'string' },
    status: { type: 'string' },
    q: { type: 'string' },
    variant: { type: 'string' },
    note: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  const [sub = 'list', ...rest] = found;
  const dryRun = optional('dryRun', text(values['dry-run']));
  const one = (form: string) => {
    if (rest.length !== 1 || !rest[0]) throw new UsageError(`Expected: ${form}`);
    return rest[0];
  };
  const note = (form: string) => {
    const value = text(values.note);
    if (!value) throw new UsageError(`Expected: ${form}`);
    return value;
  };
  switch (sub) {
    case 'list':
      if (rest.length > 0)
        throw new UsageError('Expected: assets [--status <s>] [--family <f>] [--q "<words>"]');
      return {
        kind: 'assets',
        action: 'list',
        ...optional('status', text(values.status)),
        ...optional('family', text(values.family)),
        ...optional('q', text(values.q)),
      };
    case 'show':
      return { kind: 'assets', action: 'show', id: one('assets show <id>') };
    case 'add':
      return parseAssetAdd(values, rest);
    case 'draft': {
      const form =
        'assets draft "<name>" --family <family> --description "<what it shows>" [--id <id>]';
      const name = one(form);
      const family = text(values.family);
      const description = text(values.description);
      if (!family || !description) throw new UsageError(`Expected: ${form}`);
      return {
        kind: 'assets',
        action: 'draft',
        name,
        family,
        description,
        ...optional('id', text(values.id)),
        ...dryRun,
      };
    }
    case 'approve': {
      const form =
        'assets approve <id> --variant <n> [--tags a,b] [--alias <id>]... [--note "<n>"]';
      const id = one(form);
      const variant = Number(text(values.variant));
      if (!Number.isInteger(variant) || variant < 1) throw new UsageError(`Expected: ${form}`);
      const tags = text(values.tags);
      return {
        kind: 'assets',
        action: 'approve',
        id,
        variant,
        ...(tags !== undefined ? { tags: tagList(tags) } : {}),
        ...(values.alias ? { aliases: values.alias as string[] } : {}),
        ...optional('note', text(values.note)),
        ...dryRun,
      };
    }
    case 'missing':
      return { kind: 'assets', action: 'missing', runId: runIdOf(one('assets missing <run>')) };
    case 'resolve':
      return parseResolve(values, rest, dryRun);
    case 'reject': {
      const form = 'assets reject <id> --note "<why>"';
      return { kind: 'assets', action: 'reject', id: one(form), note: note(form) };
    }
    case 'regenerate': {
      const form = 'assets regenerate <id> --note "<what to draw instead>"';
      return { kind: 'assets', action: 'regenerate', id: one(form), note: note(form), ...dryRun };
    }
    default:
      throw new UsageError(
        `Unknown assets command "${sub}": list, show, add, draft, approve, reject, regenerate, missing or resolve.`,
      );
  }
}

const RESOLVE_FORM =
  'assets resolve <run> <id> (approve --variant <n> [--tags a,b] [--alias <id>]... | swap <to> | skip [--note "<n>"])';

function parseResolve(
  values: Record<string, unknown>,
  rest: readonly string[],
  dryRun: { dryRun?: string },
): Extract<AssetsCommand, { action: 'resolve' }> {
  const [run, id, how, to, ...extra] = rest;
  if (!run || !id || extra.length > 0) throw new UsageError(`Expected: ${RESOLVE_FORM}`);
  const base = { kind: 'assets', action: 'resolve', runId: runIdOf(run), id, ...dryRun } as const;
  switch (how) {
    case 'approve': {
      const variant = Number(text(values.variant));
      if (to !== undefined || !Number.isInteger(variant) || variant < 1) {
        throw new UsageError(`Expected: ${RESOLVE_FORM}`);
      }
      const tags = text(values.tags);
      return {
        ...base,
        resolution: {
          action: 'approve-draft',
          variant,
          ...(tags !== undefined ? { tags: tagList(tags) } : {}),
          ...(values.alias ? { aliases: values.alias as string[] } : {}),
        },
      };
    }
    case 'swap':
      if (!to) throw new UsageError(`Expected: ${RESOLVE_FORM}`);
      return { ...base, resolution: { action: 'swap', to } };
    case 'skip': {
      if (to !== undefined) throw new UsageError(`Expected: ${RESOLVE_FORM}`);
      const note = text(values.note);
      return { ...base, resolution: { action: 'skip', ...(note ? { note } : {}) } };
    }
    default:
      throw new UsageError(`Expected: ${RESOLVE_FORM}`);
  }
}

function parseAssetAdd(
  values: Record<string, unknown>,
  rest: readonly string[],
): Extract<AssetsCommand, { action: 'add' }> {
  const [file, ...extra] = rest;
  const form = 'assets add <file.svg> --id <id> --name "<name>" --family <family>';
  const id = text(values.id);
  const name = text(values.name);
  const family = text(values.family);
  if (!file || extra.length > 0 || !id || !name || !family) {
    throw new UsageError(`Expected: ${form}`);
  }
  return {
    kind: 'assets',
    action: 'add',
    file,
    id,
    name,
    family,
    tags: tagList(text(values.tags) ?? ''),
    aliases: (values.alias ?? []) as string[],
    ...optional('description', text(values.description)),
    ...optional('licence', text(values.licence)),
    ...optional('source', text(values.source)),
  };
}

function tagList(text: string): string[] {
  return text
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

function parseReferences(args: readonly string[]): ReferencesCommand {
  const { values, positionals: found } = parse(args, {
    title: { type: 'string' },
    avoid: { type: 'string', multiple: true },
    attach: { type: 'string', multiple: true },
    json: { type: 'boolean' },
    run: { type: 'string' },
    topic: { type: 'string' },
    series: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  const [sub = 'list', ...rest] = found;
  const dryRun = optional('dryRun', text(values['dry-run']));
  const one = (form: string) => {
    if (rest.length !== 1 || !rest[0]?.trim()) throw new UsageError(`Expected: references ${form}`);
    return rest[0].trim();
  };
  switch (sub) {
    case 'list':
      if (rest.length > 0) throw new UsageError('Expected: references');
      return { kind: 'references', action: 'list' };
    case 'add':
      return {
        kind: 'references',
        action: 'add',
        file: one('add <file|->'),
        ...optional('title', text(values.title)),
        avoid: ((values.avoid ?? []) as string[]).map(avoidName),
        attach: (values.attach ?? []) as string[],
        ...dryRun,
      };
    case 'show':
      return {
        kind: 'references',
        action: 'show',
        ref: one('show <ref>'),
        json: values.json === true,
      };
    case 'edit': {
      if (rest.length < 1 || rest.length > 2) {
        throw new UsageError('Expected: references edit <ref> [<record.json>]');
      }
      return {
        kind: 'references',
        action: 'edit',
        ref: rest[0]!,
        ...optional('file', text(rest[1])),
      };
    }
    case 'reanalyze':
      return { kind: 'references', action: 'reanalyze', ref: one('reanalyze <ref>'), ...dryRun };
    case 'pick':
      return { kind: 'references', action: 'pick', from: pickFrom(values, rest) };
    default:
      throw new UsageError(
        `Unknown references command "${sub}": list, add, show, edit, reanalyze or pick.`,
      );
  }
}

function pickFrom(
  values: Record<string, unknown>,
  rest: readonly string[],
): Extract<ReferencesCommand, { action: 'pick' }>['from'] {
  const form = 'references pick (--run <id> | --topic "<title>" --series <tag>)';
  if (rest.length > 0) throw new UsageError(`Expected: ${form}`);
  if (values['run'] !== undefined) {
    if (values['topic'] !== undefined) throw new UsageError(`Expected: ${form}`);
    return { runId: runIdOf(text(values['run'])) };
  }
  const topic = text(values['topic']);
  if (!topic) throw new UsageError(`Expected: ${form}`);
  return { topic, series: seriesTag(values['series']) };
}

/** `--avoid "[<kind>:]<name>"`: a brand unless it starts with a known kind. */
export function avoidName(value: string): AvoidName {
  const at = value.indexOf(':');
  const prefix = at > 0 ? value.slice(0, at).trim() : '';
  const known = (AVOID_NAME_KINDS as readonly string[]).includes(prefix);
  const name = (known ? value.slice(at + 1) : value).trim();
  if (!name || name.length > 60) {
    throw new UsageError(`--avoid takes "[<kind>:]<name>" of 1 to 60 characters, not "${value}".`);
  }
  return { text: name, kind: known ? (prefix as AvoidNameKind) : 'brand' };
}

/** A rule's text from the command line: one line of at most 160 characters. */
function ruleText(value: string | undefined): string {
  const parsed = RuleTextSchema.safeParse(value ?? '');
  if (!parsed.success) {
    throw new UsageError(
      `A rule is one line of 1 to 160 characters: ${parsed.error.issues[0]?.message}`,
    );
  }
  return parsed.data;
}

function idOf(what: string, value: string | undefined): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new UsageError(`Not a ${what} id: "${value ?? ''}".`);
  return id;
}

function parseUsage(args: readonly string[]): Command {
  const { values, positionals: found } = parse(args, { videos: { type: 'string' } });
  if (found.length > 0) throw new UsageError('Expected: usage [--videos <n>]');
  const videos = positiveNumber('--videos', values.videos) ?? DEFAULT_USAGE_VIDEOS;
  if (!Number.isInteger(videos) || videos > MAX_USAGE_VIDEOS) {
    throw new UsageError(`--videos takes a whole number from 1 to ${MAX_USAGE_VIDEOS}.`);
  }
  return { kind: 'usage', videos };
}

function parseExports(args: readonly string[]): Command {
  const [sub, id] = positionals(args, 2, 'exports metadata <export>');
  if (sub !== 'metadata') throw new UsageError('Expected: exports metadata <export>');
  return { kind: 'exports-metadata', exportId: idOf('export', id) };
}

const EXTERNAL_FORMS =
  'external <run> export [--stage <stage>] [--out <file|->] [--rebuild], or ' +
  'external <run> import [<file>|-] [--stage <stage>] [--label <chat>] [--step <id>] ' +
  '[--check-only] [--fix-out <file>] [--dry-run <dir>], or ' +
  'external <run> mode in-app|external [--stage <stage>] [--label <chat>] [--dry-run <dir>]';

function parseExternal(
  args: readonly string[],
): ExternalExportCommand | ExternalImportCommand | ExternalModeCommand {
  const [run, sub, ...rest] = args;
  if (sub === 'export') return parseExternalExport(run, rest);
  if (sub === 'import') return parseExternalImport(run, rest);
  if (sub === 'mode') return parseExternalMode(run, rest);
  throw new UsageError(`Expected: ${EXTERNAL_FORMS}`);
}

function parseExternalExport(
  run: string | undefined,
  args: readonly string[],
): ExternalExportCommand {
  const { values, positionals: found } = parse(args, {
    stage: { type: 'string' },
    out: { type: 'string' },
    rebuild: { type: 'boolean' },
  });
  if (found.length > 0) throw new UsageError(`Expected: ${EXTERNAL_FORMS}`);
  return {
    kind: 'external-export',
    runId: runIdOf(run),
    ...optional('stage', oneOf('--stage', values.stage, EXTERNAL_STAGES)),
    ...optional('out', text(values.out)),
    rebuild: values.rebuild === true,
  };
}

function parseExternalImport(
  run: string | undefined,
  args: readonly string[],
): ExternalImportCommand {
  const { values, positionals: found } = parse(args, {
    stage: { type: 'string' },
    label: { type: 'string' },
    step: { type: 'string' },
    'check-only': { type: 'boolean' },
    'fix-out': { type: 'string' },
    'dry-run': { type: 'string' },
  });
  if (found.length > 1) throw new UsageError(`Expected: ${EXTERNAL_FORMS}`);
  return {
    kind: 'external-import',
    runId: runIdOf(run),
    file: found[0] ?? '-',
    ...optional('stage', oneOf('--stage', values.stage, EXTERNAL_STAGES)),
    ...optional('label', externalLabel(text(values.label))),
    ...optional('stepId', values.step === undefined ? undefined : idOf('step', text(values.step))),
    checkOnly: values['check-only'] === true,
    ...optional('fixOut', text(values['fix-out'])),
    ...optional('dryRun', text(values['dry-run'])),
  };
}

const STAGE_MODES = ['in-app', 'external'] as const;

function parseExternalMode(run: string | undefined, args: readonly string[]): ExternalModeCommand {
  const { values, positionals: found } = parse(args, {
    stage: { type: 'string' },
    label: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  if (found.length !== 1) throw new UsageError(`Expected: ${EXTERNAL_FORMS}`);
  const mode = oneOf('mode', found[0], STAGE_MODES, true);
  return {
    kind: 'external-mode',
    runId: runIdOf(run),
    external: mode === 'external',
    ...optional('stage', oneOf('--stage', values.stage, EXTERNAL_STAGES)),
    ...optional('label', externalLabel(text(values.label))),
    ...optional('dryRun', text(values['dry-run'])),
  };
}

function externalLabel(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const parsed = ExternalLabelSchema.safeParse(value);
  if (!parsed.success) throw new UsageError(`--label: ${parsed.error.issues[0]?.message ?? ''}`);
  return parsed.data;
}

/** `--series <tag>`: required, a lowercase slug (whether it exists is the command's check). */
function seriesTag(value: unknown): SeriesTag {
  const parsed = SeriesTagSchema.safeParse(value ?? '');
  if (parsed.success && parsed.data) return parsed.data;
  throw new UsageError(
    '--series takes a series tag, a lowercase slug (pnpm studio series lists them).',
  );
}

function parseSeries(args: readonly string[]): SeriesCommand {
  const { values, positionals: found } = parse(args, {
    name: { type: 'string' },
    label: { type: 'string' },
    accent: { type: 'string' },
    'topic-class': { type: 'string' },
  });
  const [sub = 'list', ...rest] = found;
  const form =
    'series add <tag> --name "<name>" --label "<HUD LABEL>" --accent <#rrggbb> [--topic-class <class>]';
  if (sub === 'list') {
    if (rest.length > 0 || Object.keys(values).length > 0) throw new UsageError('Expected: series');
    return { kind: 'series', action: 'list' };
  }
  if (sub !== 'add') throw new UsageError(`Unknown series command "${sub}": list or add.`);
  if (rest.length !== 1) throw new UsageError(`Expected: ${form}`);
  const parsed = CreateSeriesRequestSchema.safeParse({
    tag: rest[0],
    name: values.name,
    label: values.label,
    accentColour: values.accent,
    ...(values['topic-class'] === undefined ? {} : { defaultTopicClass: values['topic-class'] }),
  });
  if (!parsed.success) {
    const flag = (key: PropertyKey | undefined) => SERIES_FLAGS[String(key)] ?? `--${String(key)}`;
    const lines = parsed.error.issues.map((i) => `${flag(i.path[0])}: ${i.message}`);
    throw new UsageError(`${lines.join('\n')}\nExpected: ${form}`);
  }
  return { kind: 'series', action: 'add', series: parsed.data };
}

/** A series request field's flag, for a refusal. */
const SERIES_FLAGS: Readonly<Record<string, string>> = {
  accentColour: '--accent',
  tag: '<tag>',
  defaultTopicClass: '--topic-class',
};

function parseRender(args: readonly string[]): Command {
  const { values, positionals: found } = parse(args, {
    draft: { type: 'boolean' },
    final: { type: 'boolean' },
    series: { type: 'string' },
    'dry-run': { type: 'string' },
  });
  if (found.length !== 1) throw new UsageError('Expected: render <spec.json> [--draft|--final]');
  if (values.draft && values.final) throw new UsageError('Give --draft or --final, not both.');
  return {
    kind: 'render',
    file: found[0]!,
    final: values.final === true,
    series: values.series === undefined ? 'system-design' : seriesTag(values.series),
    ...optional('dryRun', text(values['dry-run'])),
  };
}

function parseEval(args: readonly string[]): EvalCommand {
  const [action, ...rest] = args;
  if (action === 'preflight' || action === 'run') {
    const [file] = positionals(rest, 1, `eval ${action} <batch.json>`);
    return { kind: 'eval', action, file: file! };
  }
  if (action === 'replay-generator') return parseReplayGenerator(rest);
  if (action !== 'report') {
    throw new UsageError(
      'Expected: eval preflight|run <batch.json>, eval report <batch-id>, or eval replay-generator <batch-id>.',
    );
  }
  const { values, positionals: found } = parse(rest, {
    runs: { type: 'string' },
    out: { type: 'string' },
    compare: { type: 'string' },
  });
  const runs = text(values.runs)
    ?.split(',')
    .map((id) => runIdOf(id.trim()));
  if ((found.length === 1) === (runs !== undefined) || found.length > 1) {
    throw new UsageError('Expected: eval report <batch-id>, or eval report --runs <id,id…>.');
  }
  return {
    kind: 'eval',
    action: 'report',
    ...optional('batchId', found[0]),
    ...optional('runs', runs),
    ...optional('out', text(values.out)),
    ...optional('compare', text(values.compare)),
  };
}

function parseReplayGenerator(args: readonly string[]): EvalCommand {
  const { values, positionals: found } = parse(args, {
    'what-if': { type: 'string', multiple: true },
    out: { type: 'string' },
  });
  if (found.length !== 1) {
    throw new UsageError(
      'Expected: eval replay-generator <batch-id> [--what-if <name>]… [--out <file>]',
    );
  }
  return {
    kind: 'eval',
    action: 'replay-generator',
    batchId: found[0]!,
    whatIfs: whatIfsOf(strings(values['what-if'])),
    ...optional('out', text(values.out)),
  };
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function whatIfsOf(values: readonly string[]): WhatIfName[] {
  const allowed = [...WHAT_IF_NAMES, ALL_WHAT_IFS];
  for (const value of values) oneOf('--what-if', value, allowed, true);
  return values.includes(ALL_WHAT_IFS)
    ? [...WHAT_IF_NAMES]
    : WHAT_IF_NAMES.filter((n) => values.includes(n));
}

function runIdOf(value: string | undefined): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new UsageError(`Not a run id: "${value ?? ''}".`);
  return id;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function positiveNumber(flag: string, value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new UsageError(`${flag} takes a positive number.`);
  return n;
}

function oneOf<T extends string>(
  flag: string,
  value: unknown,
  allowed: readonly T[],
  required: true,
): T;
function oneOf<T extends string>(
  flag: string,
  value: unknown,
  allowed: readonly T[],
): T | undefined;
function oneOf<T extends string>(
  flag: string,
  value: unknown,
  allowed: readonly T[],
  required = false,
): T | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value))
    return value as T;
  throw new UsageError(`${flag} takes one of: ${allowed.join(', ')}.`);
}

/** `{ [key]: value }` when the value is set, else `{}` (exactOptionalPropertyTypes-friendly). */
function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}
