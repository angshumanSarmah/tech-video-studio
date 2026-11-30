import { resolveRunSettings, SettingsSchema, type RunSettings } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import { isOverridden, settingGroups } from './run-settings-view.ts';

const APP = SettingsSchema.parse({});
const OVERRIDES: RunSettings = {
  autoApprove: { research: true, beat_sheet: false, scenes: false, draft: false },
  format: 'card',
  video: { lengthMinSec: 60, lengthMaxSec: 75, lengthReasonAboveSec: 75 },
  budget: { maxRunUsd: 0.5 },
  llm: { models: { director: 'deepseek-v4-pro' } },
};

function row(path: string) {
  const rows = settingGroups(resolveRunSettings(OVERRIDES, APP), OVERRIDES).flatMap((g) => g.rows);
  const found = rows.find((r) => r.path === path);
  if (!found) throw new Error(`No row ${path}`);
  return found;
}

describe('settingGroups', () => {
  it('shows the snapshot and marks what the run set itself', () => {
    // The New run page moved "explain if longer than" inside the 60-75 s range.
    expect(row('video.lengthReasonAboveSec')).toMatchObject({
      label: 'Explain if longer than',
      value: '75 s',
      overridden: true,
    });
    expect(row('video.lengthMinSec')).toMatchObject({ value: '60 s', overridden: true });
    expect(row('budget.maxRunUsd')).toMatchObject({ value: '$0.50', overridden: true });
    expect(row('llm.models.director')).toMatchObject({
      value: 'deepseek-v4-pro',
      overridden: true,
    });
    expect(row('format')).toMatchObject({ value: 'card', overridden: true });
  });

  it('leaves values from the app settings unmarked', () => {
    expect(row('video.explanationLevel')).toMatchObject({
      value: APP.video.explanationLevel,
      overridden: false,
    });
    expect(row('llm.models.researcher').overridden).toBe(false);
    expect(row('lengthOverrideSec')).toMatchObject({
      value: 'the Director picks, in the range',
      overridden: false,
    });
    expect(row('autoApprove.research')).toMatchObject({ value: 'on', overridden: false });
  });

  it('folds the price table and render presets', () => {
    const groups = settingGroups(resolveRunSettings(OVERRIDES, APP), OVERRIDES);
    expect(groups.filter((g) => g.folded).map((g) => g.title)).toEqual(['Prices and render']);
  });
});

describe('isOverridden', () => {
  it('reads dotted paths, never a missing branch', () => {
    expect(isOverridden(OVERRIDES, 'video.lengthMaxSec')).toBe(true);
    expect(isOverridden(OVERRIDES, 'video.wordsPerSec')).toBe(false);
    expect(isOverridden(OVERRIDES, 'timing.beatGapSec')).toBe(false);
    expect(isOverridden(OVERRIDES, 'lengthOverrideSec')).toBe(false);
  });
});
