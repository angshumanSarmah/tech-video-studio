import {
  DEFAULT_AUTO_APPROVE,
  MODEL_ROLES,
  RunSettingsSchema,
  type DisagreementBlocks,
  type ExplanationLevel,
  type ExternalStage,
  type GateId,
  type ModelRole,
  type RunSettingsInput,
  type Settings,
} from '@explainer-studio/shared';

/**
 * The New run page's options (Phase 1D U2) and the run settings they become. The form starts
 * from the app settings; a run keeps only what differs from them as its overrides
 * (`runs.settings`), so its record says what was chosen for this run, and the snapshot fills the
 * rest. Auto-approve is always sent, starting from the default profile (`DEFAULT_AUTO_APPROVE`:
 * gates 1-3 approve themselves when nothing blocks, the draft waits). Validation is the shared
 * `RunSettingsSchema`, so the page and the server agree on every limit.
 */

/** Auto: the Director picks a length in the configured range; fixed: one length; range: min-max. */
export type LengthMode = 'auto' | 'fixed' | 'range';
/** `director`: the Director's recommendation (no override). */
export type FormatChoice = 'director' | 'full' | 'card';

export interface RunOptionsForm {
  level: ExplanationLevel;
  lengthMode: LengthMode;
  fixedSec: number;
  minSec: number;
  maxSec: number;
  format: FormatChoice;
  allowParts: boolean;
  maxParts: number;
  ttsSpeed: number;
  beatGapSec: number;
  landingSec: number;
  wordsPerSec: number;
  disagreements: DisagreementBlocks;
  capUsd: number;
  models: Record<ModelRole, string>;
  autoApprove: Record<GateId, boolean>;
  /** Stages answered in an external chat model when the run reaches them (P1C.14). */
  externalStages: ExternalStage[];
}

export function defaultOptions(s: Settings): RunOptionsForm {
  const v = s.video;
  return {
    level: v.explanationLevel,
    lengthMode: 'auto',
    fixedSec: v.lengthReasonAboveSec,
    minSec: v.lengthMinSec,
    maxSec: v.lengthMaxSec,
    format: 'director',
    allowParts: v.allowParts,
    maxParts: v.maxParts,
    ttsSpeed: s.tts.speed,
    beatGapSec: s.timing.beatGapSec,
    landingSec: s.timing.landingSec,
    wordsPerSec: v.wordsPerSec,
    disagreements: s.research.disagreementBlocks,
    capUsd: s.budget.maxRunUsd,
    models: { ...s.llm.models },
    autoApprove: { ...DEFAULT_AUTO_APPROVE },
    externalStages: [],
  };
}

/** The models the price table knows: the only ones a run may pick. */
export function modelChoices(s: Settings): string[] {
  return Object.keys(s.llm.prices).sort();
}

const differs = <T>(value: T, app: T): T | undefined => (value === app ? undefined : value);

/** `obj` without undefined values, or undefined when nothing is left. */
function compact<T extends object>(obj: T): Partial<T> | undefined {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  return entries.length === 0 ? undefined : (Object.fromEntries(entries) as Partial<T>);
}

/** A range's lengths, with the "give a reason above" length moved inside it when it falls out. */
function rangeVideo(form: RunOptionsForm, s: Settings) {
  if (form.lengthMode !== 'range') return {};
  const reason = Math.min(Math.max(s.video.lengthReasonAboveSec, form.minSec), form.maxSec);
  return {
    lengthMinSec: differs(form.minSec, s.video.lengthMinSec),
    lengthMaxSec: differs(form.maxSec, s.video.lengthMaxSec),
    lengthReasonAboveSec: differs(reason, s.video.lengthReasonAboveSec),
  };
}

function videoOverrides(form: RunOptionsForm, s: Settings) {
  return compact({
    ...rangeVideo(form, s),
    explanationLevel: differs(form.level, s.video.explanationLevel),
    allowParts: differs(form.allowParts, s.video.allowParts),
    maxParts: form.allowParts ? differs(form.maxParts, s.video.maxParts) : undefined,
    wordsPerSec: differs(form.wordsPerSec, s.video.wordsPerSec),
  });
}

function modelOverrides(form: RunOptionsForm, s: Settings) {
  const changed = MODEL_ROLES.filter((role) => form.models[role] !== s.llm.models[role]);
  return changed.length === 0
    ? undefined
    : { models: Object.fromEntries(changed.map((r) => [r, form.models[r]])) };
}

/** The run's overrides: what the form changed from the app settings, plus auto-approve. */
export function runSettingsFrom(form: RunOptionsForm, s: Settings): RunSettingsInput {
  const settings: RunSettingsInput = {
    autoApprove: { ...form.autoApprove },
    lengthOverrideSec: form.lengthMode === 'fixed' ? form.fixedSec : undefined,
    format: form.format === 'director' ? undefined : form.format,
    tts: compact({ speed: differs(form.ttsSpeed, s.tts.speed) }),
    timing: compact({
      beatGapSec: differs(form.beatGapSec, s.timing.beatGapSec),
      landingSec: differs(form.landingSec, s.timing.landingSec),
    }),
    video: videoOverrides(form, s),
    research: compact({
      disagreementBlocks: differs(form.disagreements, s.research.disagreementBlocks),
    }),
    budget: compact({ maxRunUsd: differs(form.capUsd, s.budget.maxRunUsd) }),
    llm: modelOverrides(form, s),
    external: form.externalStages.length ? { stages: [...form.externalStages] } : undefined,
  };
  return Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined));
}

/** What each settings path is called on the page. */
const FIELD_LABELS: Record<string, string> = {
  lengthOverrideSec: 'Length',
  'video.lengthMinSec': 'Shortest',
  'video.lengthMaxSec': 'Longest',
  'video.maxParts': 'Most parts',
  'video.wordsPerSec': 'Words per second',
  'tts.speed': 'Voice speed',
  'timing.beatGapSec': 'Gap between beats',
  'timing.landingSec': 'Landing hold',
  'budget.maxRunUsd': 'Cost cap',
};

/** What is wrong with the options, one line each (empty: they can be sent). */
export function optionProblems(form: RunOptionsForm, s: Settings): string[] {
  const problems: string[] = [];
  if (form.lengthMode === 'range' && form.minSec > form.maxSec) {
    problems.push('Shortest: must not be longer than the longest.');
  }
  const parsed = RunSettingsSchema.safeParse(runSettingsFrom(form, s));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.join('.');
      problems.push(`${FIELD_LABELS[path] ?? path}: ${issue.message}`);
    }
  }
  return problems;
}
