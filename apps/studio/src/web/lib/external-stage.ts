import {
  EXTERNAL_STAGES,
  ExternalLabelSchema,
  externalStageAt,
  externalRegenerateStage,
  NEXT_EXTERNAL_STAGE,
  type AnswerIssue,
  type ExternalStage,
  type GateId,
  type PromptPackDto,
  type RegenerateTarget,
  type RunDto,
  type RunStatus,
  type StageAnswerCheckDto,
} from '@explainer-studio/shared';
import { findingLabel, type BeatIndex } from './gate-view.ts';

/**
 * Pure helpers for external stages on the page (P1D.11, P1C.14 E10): which stage a run waits at
 * for a chat model's answer, how its prompt pack is described, how a checked answer's issues are
 * named (in words, never a JSON path), and the gates' "do it externally" choices.
 */

/** Who answers each external stage in the app. */
export const STAGE_AGENTS: Record<ExternalStage, string> = {
  research: 'Researcher',
  direct: 'Director',
  script: 'Scriptwriter',
};

/** What each stage writes, as the toggles name it. */
export const STAGE_OUTPUTS: Record<ExternalStage, string> = {
  research: 'research notes',
  direct: 'beat sheet',
  script: 'script',
};

/** The stage a run waits at for an external answer, else null. */
export function waitingStage(run: Pick<RunDto, 'status' | 'pipelineStep'>): ExternalStage | null {
  return run.status === 'awaiting_input' ? externalStageAt(run.pipelineStep) : null;
}

/** "external · chatgpt": how a step or subject made by a chat model is marked. */
export function externalBadge(label: string): string {
  return `external · ${label}`;
}

const count = (n: number) => n.toLocaleString('en-US');

/** "director@v5 · step 311 · 61,204 characters · about 17,487 tokens". */
export function packSizeLine(pack: PromptPackDto): string {
  return (
    `${pack.promptVersion} · step ${pack.stepId} · ${count(pack.chars)} characters · ` +
    `about ${count(pack.estTokens)} tokens`
  );
}

/** How to give the pack to a chat: attach it when long, else paste it as one message. */
export function packAdvice(pack: PromptPackDto): string {
  return pack.attach
    ? 'This pack is over 100,000 characters: download the .txt and attach it to a new chat ' +
        'rather than pasting it.'
    : 'Copy it into a new chat as one message, or attach the .txt.';
}

/** The one line on what the pack carries out of the app. */
export const SOURCE_TEXT_NOTE =
  'The pack includes the text of your sources and the run’s notes: pasting it sends them to ' +
  'that chat service, as an in-app call sends them to the model provider.';

/** `run-12-direct-step-311.txt`. */
export function packFileName(pack: PromptPackDto): string {
  return `run-${pack.runId}-${pack.stage}-step-${pack.stepId}.txt`;
}

/** Labels offered for the chat model that answers (any other slug may be typed). */
export const LABEL_SUGGESTIONS = ['chatgpt', 'gemini', 'claude-web'] as const;

/** Why a typed label cannot be sent, or null (empty: the step's own label is used). */
export function labelProblem(text: string): string | null {
  if (text.trim() === '') return null;
  const parsed = ExternalLabelSchema.safeParse(text);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Not a label.');
}

/** The first JSON value in a pasted answer (whole text, else its first fenced block), or null. */
function looseJson(text: string): unknown {
  const fenced = /```[a-zA-Z]*\s*\n([\s\S]*?)```/.exec(text)?.[1];
  for (const candidate of [text, fenced]) {
    if (candidate === undefined) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next; an answer that does not parse names no beats.
    }
  }
  return null;
}

const idsOf = (list: unknown, key: string): string[] | undefined =>
  Array.isArray(list)
    ? list.map((item, i) =>
        typeof item === 'object' &&
        item &&
        typeof (item as Record<string, unknown>)[key] === 'string'
          ? ((item as Record<string, unknown>)[key] as string)
          : String(i + 1),
      )
    : undefined;

/**
 * The beat ids an answer's issues are named by: a beat sheet's own beats (from the pasted JSON,
 * when it parses), a script's by its beat ids or, failing that, the run's plan.
 */
export function answerBeats(
  stage: ExternalStage,
  text: string,
  planBeatIds: readonly string[],
): BeatIndex {
  if (stage === 'research') return {};
  const value = looseJson(text) as Record<string, unknown> | null;
  if (stage === 'direct') {
    const story = value?.['story'] as Record<string, unknown> | undefined;
    const beats = idsOf(story?.['beats'], 'id');
    return beats ? { beats } : {};
  }
  return { script: idsOf(value?.['script'], 'beatId') ?? planBeatIds };
}

export interface AnswerIssueRow {
  /** Where, in words ("Beat b2 · narration", "Fact 3", "The answer"). */
  readonly label: string;
  readonly message: string;
  readonly advisory: boolean;
  /** The JSON path, for a tooltip only. */
  readonly path: string;
}

/** A checked answer's issues, each named in words. */
export function answerIssueRows(
  issues: readonly AnswerIssue[],
  beats: BeatIndex,
): AnswerIssueRow[] {
  return issues.map((issue) => ({
    label: issue.path === '$' ? 'The answer' : findingLabel(issue.path, beats),
    message: issue.message,
    advisory: issue.soft === true,
    path: issue.path,
  }));
}

/** One line on a checked or imported answer. */
export function answerOutcome(result: StageAnswerCheckDto): string {
  if (result.ok) {
    return result.checkOnly
      ? 'The answer passes every check (checked only: nothing was recorded).'
      : 'Imported: the answer passed every check, and the run goes on.';
  }
  const blocking = result.issues.filter((i) => !i.soft).length;
  const what = `${blocking} issue${blocking === 1 ? '' : 's'} to fix`;
  return result.checkOnly
    ? `The answer fails its checks: ${what}. Copy the fix message into the same chat.`
    : `Not imported: ${what}. The attempt was recorded; copy the fix message into the same chat.`;
}

/** Run statuses whose settings can change (between jobs: the server refuses a busy run). */
const SETTINGS_EDITABLE: readonly RunStatus[] = ['awaiting_review', 'awaiting_input', 'paused'];

export function externalSettingsEditable(run: Pick<RunDto, 'status'>): boolean {
  return SETTINGS_EDITABLE.includes(run.status);
}

/** The stages with `stage` switched on or off, in pipeline order. */
export function toggledStages(
  stages: readonly ExternalStage[],
  stage: ExternalStage,
  on: boolean,
): ExternalStage[] {
  return EXTERNAL_STAGES.filter((s) => (s === stage ? on : stages.includes(s)));
}

/** "research, beat sheet", or "none: every stage in the app". */
export function stagesText(stages: readonly ExternalStage[]): string {
  return stages.length === 0
    ? 'none: every stage in the app'
    : stages.map((s) => STAGE_OUTPUTS[s]).join(', ');
}

/**
 * The gate's "Approve and do the next stage externally": the Director after G1, the
 * Scriptwriter after G2; null where no external stage follows.
 */
export function approveExternally(gate: GateId): { label: string; title: string } | null {
  const next = NEXT_EXTERNAL_STAGE[gate];
  if (!next) return null;
  return {
    label: 'Approve and do the next stage externally',
    title: `The ${STAGE_AGENTS[next]}'s ${STAGE_OUTPUTS[next]} waits for a chat model's answer.`,
  };
}

/** Whether a regenerate of `target` can be redone in a chat model (Researcher, Director). */
export function canRedoExternally(target: RegenerateTarget): boolean {
  return externalRegenerateStage(target) !== null;
}
