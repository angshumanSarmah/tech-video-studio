import {
  DISAGREEMENT_BLOCKS,
  EXPLANATION_LEVELS,
  MODEL_ROLES,
  PronunciationKeySchema,
  PronunciationSaySchema,
  SettingsSchema,
  TTS_VOICE_IDS,
  TTS_VOICE_LABELS,
  VIDEO_LENGTH_LIMITS_SEC,
  type Pronunciations,
  type Settings,
  type SettingsDto,
} from '@explainer-studio/shared';

/**
 * The Settings page (Phase 1D U7), pure: which fields it shows, in which groups, reading and
 * writing a field of a settings draft, the draft's problems by field name (never a JSON path),
 * the API key's status line, and the pronunciation table.
 */

export type FieldKind = 'number' | 'select' | 'checkbox' | 'text';

export interface SettingField {
  /** Where the value lives in the settings (`['video', 'wordsPerSec']`). */
  readonly path: readonly string[];
  readonly label: string;
  readonly kind: FieldKind;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly step?: number;
  readonly min?: number;
  readonly max?: number;
  readonly unit?: string;
  readonly hint?: string;
  /** Read by the worker or server when it starts, not by the next run's snapshot. */
  readonly machine?: boolean;
}

export interface SettingGroup {
  readonly id: string;
  readonly title: string;
  readonly note?: string;
  /** Folded by default. */
  readonly advanced?: boolean;
  readonly fields: readonly SettingField[];
}

const options = (values: readonly string[], label = (v: string) => v) =>
  values.map((value) => ({ value, label: label(value) }));

const sec = (path: string[], label: string, hint?: string): SettingField => ({
  path,
  label,
  kind: 'number',
  step: 1,
  min: VIDEO_LENGTH_LIMITS_SEC.min,
  max: VIDEO_LENGTH_LIMITS_SEC.max,
  unit: 's',
  ...(hint && { hint }),
});

const pause = (key: string, label: string): SettingField => ({
  path: ['timing', key],
  label,
  kind: 'number',
  step: 0.05,
  min: 0,
  max: 3,
  unit: 's',
});

/** The voices to offer: the installed ones, and the stored one when it is not among them. */
export function voiceOptions(current: string) {
  const known: readonly string[] = TTS_VOICE_IDS;
  const ids = known.includes(current) ? known : [...known, current];
  return options(ids, (id) => TTS_VOICE_LABELS[id as keyof typeof TTS_VOICE_LABELS] ?? id);
}

/** The groups the page shows; model choices and the price table follow `settings.llm.prices`. */
export function settingGroups(settings: Settings): SettingGroup[] {
  const models = options(Object.keys(settings.llm.prices).sort());
  return [
    {
      id: 'video',
      title: 'Video defaults',
      note:
        `What agent prompts are filled with. A run started after a save uses them; a run keeps ` +
        `its own. Every video stays within ${VIDEO_LENGTH_LIMITS_SEC.min}–` +
        `${VIDEO_LENGTH_LIMITS_SEC.max} s (fixed).`,
      fields: [
        {
          path: ['video', 'explanationLevel'],
          label: 'Explanation level',
          kind: 'select',
          options: options(EXPLANATION_LEVELS),
        },
        sec(['video', 'lengthMinSec'], 'Shortest length'),
        sec(['video', 'lengthMaxSec'], 'Longest length', 'per part in a multi-part video'),
        sec(['video', 'lengthReasonAboveSec'], 'Needs a reason above'),
        { path: ['video', 'allowParts'], label: 'Parts allowed', kind: 'checkbox' },
        {
          path: ['video', 'maxParts'],
          label: 'Most parts',
          kind: 'number',
          step: 1,
          min: 2,
          max: 6,
        },
        {
          path: ['video', 'wordsPerSec'],
          label: 'Words per second',
          kind: 'number',
          step: 0.01,
          min: 1.5,
          max: 4,
          hint: "the Scriptwriter's pace; 2.56 is the default voice at 1.0×",
        },
      ],
    },
    {
      id: 'narration',
      title: 'Narration',
      fields: [
        {
          path: ['tts', 'voice'],
          label: 'Voice',
          kind: 'select',
          options: voiceOptions(settings.tts.voice),
        },
        {
          path: ['tts', 'speed'],
          label: 'Speed',
          kind: 'number',
          step: 0.05,
          min: 0.5,
          max: 2,
          unit: '×',
        },
        pause('beatGapSec', 'Gap between beats'),
        pause('landingSec', 'Landing hold'),
        pause('endTailSec', 'End tail'),
      ],
    },
    {
      id: 'models',
      title: 'Models',
      note: 'One per agent role; a model needs a price below (Advanced).',
      fields: MODEL_ROLES.map((role) => ({
        path: ['llm', 'models', role],
        label: role,
        kind: 'select' as const,
        options: models,
      })),
    },
    {
      id: 'research',
      title: 'Research, cost and assets',
      fields: [
        {
          path: ['research', 'sourceTokenBudget'],
          label: 'Source token budget',
          kind: 'number',
          step: 1000,
          min: 2000,
          max: 500_000,
        },
        {
          path: ['research', 'disagreementBlocks'],
          label: 'Disagreements stop G1',
          kind: 'select',
          options: options(DISAGREEMENT_BLOCKS),
        },
        {
          path: ['budget', 'maxRunUsd'],
          label: 'Cost cap per video',
          kind: 'number',
          step: 0.05,
          min: 0.05,
          max: 100,
          unit: 'USD',
        },
        { path: ['assets', 'autoDraft'], label: 'Draft requested assets', kind: 'checkbox' },
      ],
    },
    {
      id: 'render',
      title: 'Render',
      advanced: true,
      fields: [
        {
          path: ['render', 'concurrency'],
          label: 'Frames in parallel',
          kind: 'number',
          step: 1,
          min: 1,
          max: 16,
          machine: true,
        },
        ...(['draft', 'final'] as const).flatMap((preset) =>
          (['width', 'height', 'fps'] as const).map((key) => ({
            path: ['render', 'presets', preset, key],
            label: `${preset} ${key}`,
            kind: 'number' as const,
            step: key === 'fps' ? 1 : 2,
            min: 1,
          })),
        ),
      ],
    },
    {
      id: 'machine',
      title: 'LLM endpoint and machine',
      advanced: true,
      note: 'Read when the app starts: restart `pnpm dev` after changing these.',
      fields: [
        { path: ['llm', 'baseUrl'], label: 'Base URL', kind: 'text', machine: true },
        {
          path: ['llm', 'requestTimeoutSec'],
          label: 'Request timeout',
          kind: 'number',
          step: 10,
          min: 10,
          max: 1800,
          unit: 's',
          machine: true,
        },
        {
          path: ['llm', 'maxConcurrent'],
          label: 'Requests in flight',
          kind: 'number',
          step: 1,
          min: 1,
          max: 16,
          machine: true,
        },
        { path: ['tts', 'binaryPath'], label: 'Kokoro Python', kind: 'text', machine: true },
      ],
    },
    {
      id: 'prices',
      title: 'Price table',
      advanced: true,
      note: 'USD per million tokens at peak; off-peak multiplies them.',
      fields: Object.keys(settings.llm.prices)
        .sort()
        .flatMap((model) => priceFields(settings, model)),
    },
  ];
}

function priceFields(settings: Settings, model: string): SettingField[] {
  const price = (key: string, label: string): SettingField => ({
    path: ['llm', 'prices', model, key],
    label: `${model} · ${label}`,
    kind: 'number',
    step: 0.001,
    min: 0,
  });
  return [
    price('inputCacheHitPerMTok', 'cached input'),
    price('inputCacheMissPerMTok', 'input'),
    price('outputPerMTok', 'output'),
    ...(settings.llm.prices[model]?.offPeak
      ? [
          {
            path: ['llm', 'prices', model, 'offPeak', 'multiplier'],
            label: `${model} · off-peak ×`,
            kind: 'number' as const,
            step: 0.05,
            min: 0.05,
            max: 1,
          },
        ]
      : []),
  ];
}

/** The value at `path` in the settings. */
export function valueAt(settings: Settings, path: readonly string[]): unknown {
  let node: unknown = settings;
  for (const key of path) node = (node as Record<string, unknown> | undefined)?.[key];
  return node;
}

/** A deep copy (settings are plain JSON; a reactive proxy is copied through it too). */
export function cloneSettings(settings: Settings): Settings {
  return JSON.parse(JSON.stringify(settings)) as Settings;
}

/** A copy of the settings with `value` at `path`. */
export function withValue(settings: Settings, path: readonly string[], value: unknown): Settings {
  const copy = cloneSettings(settings);
  let node = copy as unknown as Record<string, unknown>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string, unknown>;
  node[path.at(-1)!] = value;
  return copy;
}

/** A model priced like `like` (its prices copied), so a role can use it. */
export function withPricedModel(settings: Settings, model: string, like: string): Settings {
  const name = model.trim();
  const source = settings.llm.prices[like];
  if (!name || !source || settings.llm.prices[name]) return settings;
  return withValue(settings, ['llm', 'prices', name], { ...source });
}

export interface FieldIssue {
  /** The field's label ("Video defaults · Shortest length"), or its group's. */
  readonly label: string;
  readonly message: string;
}

/** Where an issue path points, in words: the field's label, else its group, else "Settings". */
export function issueLabel(groups: readonly SettingGroup[], path: readonly string[]): string {
  const key = path.join('.');
  for (const group of groups) {
    const field = group.fields.find((f) => f.path.join('.') === key);
    if (field) return `${group.title} · ${field.label}`;
  }
  const group = groups.find((g) => g.fields.some((f) => key.startsWith(`${f.path[0]}.`)));
  return group?.title ?? 'Settings';
}

/** The draft's problems as the server would find them, by field name. */
export function draftIssues(groups: readonly SettingGroup[], draft: Settings): FieldIssue[] {
  const result = SettingsSchema.safeParse(draft);
  if (result.success) return [];
  return result.error.issues.map((issue) => ({
    label: issueLabel(groups, issue.path.map(String)),
    message: issue.message,
  }));
}

/** A server's 400 issues (paths `settings.video.x`) by field name. */
export function serverIssues(
  groups: readonly SettingGroup[],
  issues: readonly { readonly path: string; readonly message: string }[],
): FieldIssue[] {
  return issues.map((issue) => ({
    label: issueLabel(groups, issue.path.replace(/^settings\.?/, '').split('.')),
    message: issue.message,
  }));
}

/** Labels of the fields the draft changed from the saved settings. */
export function changedLabels(
  groups: readonly SettingGroup[],
  saved: Settings,
  draft: Settings,
): string[] {
  return groups.flatMap((group) =>
    group.fields
      .filter((f) => !Object.is(valueAt(saved, f.path), valueAt(draft, f.path)))
      .map((f) => `${group.title} · ${f.label}`),
  );
}

/** Whether the draft differs from the saved settings anywhere (a priced model added too). */
export function isDirty(saved: Settings, draft: Settings): boolean {
  return JSON.stringify(saved) !== JSON.stringify(draft);
}

/** Where to change the key: never on this page. */
export const API_KEY_NOTE =
  'The key is not edited here. Set DEEPSEEK_API_KEY in the .env at the repo root (it wins), or ' +
  'llm.apiKey in config.json in the data dir, then restart the app.';

/** The key's status line: whether one is set and where it comes from. */
export function apiKeyStatus(apiKey: SettingsDto['apiKey']): string {
  if (apiKey.source === 'env') return 'Set, from .env (DEEPSEEK_API_KEY)';
  if (apiKey.source === 'settings') return 'Set, from config.json in the data dir';
  return 'Not set: runs fail at their first model call';
}

/** One row of the pronunciation table. */
export interface PronunciationRow {
  word: string;
  say: string;
}

export function pronunciationRows(record: Pronunciations): PronunciationRow[] {
  return Object.entries(record)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([word, say]) => ({ word, say }));
}

/**
 * The table as a dictionary, or its problems by row (1-based): an empty row is skipped; a word
 * that is not one token, a respelling without a letter, and a word listed twice are problems.
 */
export function pronunciationRecord(rows: readonly PronunciationRow[]): {
  record: Pronunciations;
  problems: string[];
} {
  const record: Pronunciations = {};
  const problems: string[] = [];
  rows.forEach((row, i) => {
    const word = row.word.trim();
    const say = row.say.trim();
    if (!word && !say) return;
    const n = `Row ${i + 1}`;
    if (!PronunciationKeySchema.safeParse(word).success) {
      problems.push(`${n}: "${word}" must be one word, without spaces or edge punctuation.`);
    } else if (word in record) {
      problems.push(`${n}: "${word}" is listed twice.`);
    } else if (!PronunciationSaySchema.safeParse(say).success) {
      problems.push(`${n}: say "${word}" as 1-80 characters with a letter or digit.`);
    } else {
      record[word] = say;
    }
  });
  return { record, problems };
}
