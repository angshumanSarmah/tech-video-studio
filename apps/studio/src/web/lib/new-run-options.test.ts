import { DEFAULT_AUTO_APPROVE, SettingsSchema } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import {
  defaultOptions,
  modelChoices,
  optionProblems,
  runSettingsFrom,
} from './new-run-options.ts';

const APP = SettingsSchema.parse({ budget: { maxRunUsd: 0.75 } });
const OFF = { research: false, beat_sheet: false, scenes: false, draft: false };

describe('runSettingsFrom', () => {
  it('sends only auto-approve when nothing differs from the app settings', () => {
    expect(runSettingsFrom(defaultOptions(APP), APP)).toEqual({
      autoApprove: DEFAULT_AUTO_APPROVE,
    });
  });

  it('starts from the default profile: gates 1-3 on auto, the draft manual', () => {
    expect(defaultOptions(APP).autoApprove).toEqual({
      research: true,
      beat_sheet: true,
      scenes: true,
      draft: false,
    });
  });

  it('sends each changed option as an override', () => {
    const form = {
      ...defaultOptions(APP),
      level: 'expert' as const,
      lengthMode: 'fixed' as const,
      fixedSec: 60,
      format: 'card' as const,
      allowParts: false,
      ttsSpeed: 1.1,
      beatGapSec: 0.2,
      wordsPerSec: 2.7,
      disagreements: 'all' as const,
      capUsd: 0.5,
      autoApprove: { ...OFF, research: true },
      externalStages: ['direct' as const],
    };
    form.models.curator = 'deepseek-v4-pro';
    expect(runSettingsFrom(form, APP)).toEqual({
      autoApprove: { ...OFF, research: true },
      external: { stages: ['direct'] },
      lengthOverrideSec: 60,
      format: 'card',
      tts: { speed: 1.1 },
      timing: { beatGapSec: 0.2 },
      video: { explanationLevel: 'expert', allowParts: false, wordsPerSec: 2.7 },
      research: { disagreementBlocks: 'all' },
      budget: { maxRunUsd: 0.5 },
      llm: { models: { curator: 'deepseek-v4-pro' } },
    });
  });

  it('moves the "reason above" length inside a range that excludes it', () => {
    const form = { ...defaultOptions(APP), lengthMode: 'range' as const, minSec: 30, maxSec: 60 };
    expect(runSettingsFrom(form, APP).video).toEqual({
      lengthMinSec: 30,
      lengthMaxSec: 60,
      lengthReasonAboveSec: 60,
    });
  });

  it('leaves the length to the Director in auto mode, whatever the hidden fields hold', () => {
    const form = { ...defaultOptions(APP), fixedSec: 40, minSec: 20 };
    const settings = runSettingsFrom(form, APP);
    expect(settings.lengthOverrideSec).toBeUndefined();
    expect(settings.video).toBeUndefined();
  });
});

describe('optionProblems', () => {
  it('passes the defaults', () => {
    expect(optionProblems(defaultOptions(APP), APP)).toEqual([]);
  });

  it('names each field outside its limits', () => {
    const form = {
      ...defaultOptions(APP),
      lengthMode: 'fixed' as const,
      fixedSec: 400,
      ttsSpeed: 5,
      capUsd: 0,
    };
    const problems = optionProblems(form, APP);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/^Length: /);
    expect(problems.some((p) => p.startsWith('Voice speed: '))).toBe(true);
    expect(problems.some((p) => p.startsWith('Cost cap: '))).toBe(true);
  });

  it('refuses a range whose shortest is longer than its longest', () => {
    const form = { ...defaultOptions(APP), lengthMode: 'range' as const, minSec: 90, maxSec: 60 };
    expect(optionProblems(form, APP)).toContain('Shortest: must not be longer than the longest.');
  });
});

describe('modelChoices', () => {
  it('offers the models the price table knows', () => {
    expect(modelChoices(APP)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
  });
});
