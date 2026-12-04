import {
  GATE_IDS,
  MODEL_ROLES,
  type ModelPrice,
  type ResolvedRunSettings,
  type RunSettings,
} from '@explainer-studio/shared';
import { stagesText } from './external-stage.ts';
import { gateLabel } from './run-list.ts';

/**
 * The run page's settings panel: the run's settings snapshot (`resolvedSettings`, what every job
 * reads) as labelled rows, each marked when the run overrode it (`settings`, its own), so a value
 * the New run page adjusted (the "explain if longer than" length moved inside a range) shows
 * where it came from. The run's own choices with no app setting under them (length, format,
 * auto-approve) come first.
 */

export interface SettingRow {
  readonly path: string;
  readonly label: string;
  readonly value: string;
  /** The run set it; otherwise it came from the app settings when the run started. */
  readonly overridden: boolean;
}

export interface SettingGroup {
  readonly title: string;
  readonly rows: readonly SettingRow[];
  /** Shown folded: rarely what one looks for. */
  readonly folded: boolean;
}

const sec = (n: number) => `${n} s`;
const yesNo = (b: boolean) => (b ? 'yes' : 'no');

/** Whether `path` (dot-separated) names a value in the run's overrides. */
export function isOverridden(overrides: RunSettings, path: string): boolean {
  let node: unknown = overrides;
  for (const key of path.split('.')) {
    if (typeof node !== 'object' || node === null || !(key in node)) return false;
    node = (node as Record<string, unknown>)[key];
  }
  return node !== undefined;
}

type RowSpec = readonly [path: string, label: string, value: string];

function group(
  title: string,
  overrides: RunSettings,
  specs: readonly RowSpec[],
  folded = false,
): SettingGroup {
  const rows = specs.map(([path, label, value]) => ({
    path,
    label,
    value,
    overridden: isOverridden(overrides, path),
  }));
  return { title, rows, folded };
}

/** Length, format and auto-approve: set per run only (auto-approve is always sent). */
function runGroup(o: RunSettings): SettingGroup {
  const gates = GATE_IDS.map((gate): SettingRow => ({
    path: `autoApprove.${gate}`,
    label: `Auto-approve ${gateLabel(gate)}`,
    value: o.autoApprove[gate] ? 'on' : 'off',
    overridden: false,
  }));
  const length =
    o.lengthOverrideSec === undefined
      ? 'the Director picks, in the range'
      : sec(o.lengthOverrideSec);
  return {
    title: 'This run',
    rows: [
      ...group('', o, [
        ['lengthOverrideSec', 'Length', length],
        ['format', 'Format', o.format ?? 'the Director recommends'],
      ]).rows,
      ...gates,
    ],
    folded: false,
  };
}

function priceText(p: ModelPrice): string {
  return `$${p.inputCacheHitPerMTok} cached / $${p.inputCacheMissPerMTok} input / $${p.outputPerMTok} output per M tokens`;
}

function pricesAndRender(s: ResolvedRunSettings): RowSpec[] {
  const prices = Object.entries(s.llm.prices)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([model, price]): RowSpec => [`llm.prices.${model}`, model, priceText(price)]);
  const presets = (['draft', 'final'] as const).map((preset): RowSpec => {
    const p = s.render.presets[preset];
    return [`render.presets.${preset}`, `${preset} render`, `${p.width}×${p.height}, ${p.fps} fps`];
  });
  return [...prices, ...presets];
}

export function settingGroups(s: ResolvedRunSettings, overrides: RunSettings): SettingGroup[] {
  const v = s.video;
  return [
    runGroup(overrides),
    group('Video', overrides, [
      ['video.explanationLevel', 'Level', v.explanationLevel],
      ['video.lengthMinSec', 'Shortest', sec(v.lengthMinSec)],
      ['video.lengthMaxSec', 'Longest', sec(v.lengthMaxSec)],
      ['video.lengthReasonAboveSec', 'Explain if longer than', sec(v.lengthReasonAboveSec)],
      ['video.allowParts', 'Parts allowed', yesNo(v.allowParts)],
      ['video.maxParts', 'Most parts', String(v.maxParts)],
      ['video.wordsPerSec', 'Words per second', String(v.wordsPerSec)],
    ]),
    group('Pace', overrides, [
      ['tts.voice', 'Voice', s.tts.voice],
      ['tts.speed', 'Voice speed', `${s.tts.speed}×`],
      ['timing.beatGapSec', 'Gap between beats', sec(s.timing.beatGapSec)],
      ['timing.landingSec', 'Landing hold', sec(s.timing.landingSec)],
      ['timing.endTailSec', 'End tail', sec(s.timing.endTailSec)],
    ]),
    group('External chat model', overrides, [
      ['external.stages', 'Stages answered there', stagesText(s.external.stages)],
      ['external.label', 'Label imports default to', s.external.label ?? 'external'],
    ]),
    group('Research', overrides, [
      ['research.disagreementBlocks', 'Stop at G1 when sources disagree on', disagreement(s)],
      [
        'research.sourceTokenBudget',
        'Source token budget',
        s.research.sourceTokenBudget.toLocaleString('en-US'),
      ],
    ]),
    group('Cost and assets', overrides, [
      ['budget.maxRunUsd', 'Cost cap', `$${s.budget.maxRunUsd.toFixed(2)}`],
      ['assets.autoDraft', 'Draft missing assets', yesNo(s.assets.autoDraft)],
    ]),
    group(
      'Models',
      overrides,
      MODEL_ROLES.map((role): RowSpec => [`llm.models.${role}`, role, s.llm.models[role]]),
    ),
    group('Prices and render', overrides, pricesAndRender(s), true),
  ];
}

const DISAGREEMENT_TEXT: Record<ResolvedRunSettings['research']['disagreementBlocks'], string> = {
  numbers: 'a number',
  all: 'anything',
  none: 'nothing (never stops)',
};

function disagreement(s: ResolvedRunSettings): string {
  return DISAGREEMENT_TEXT[s.research.disagreementBlocks];
}
