import { describe, expect, it } from 'vitest';
import {
  AutoApproveSchema,
  DEFAULT_AUTO_APPROVE,
  GATE_IDS,
  MANUAL_AUTO_APPROVE,
  RunSettingsSchema,
} from './run.ts';

describe('RunSettingsSchema', () => {
  it('defaults to gates 1-3 on auto, the draft manual, and no length override', () => {
    expect(RunSettingsSchema.parse({})).toEqual({
      autoApprove: { research: true, beat_sheet: true, scenes: true, draft: false },
    });
    expect(RunSettingsSchema.parse({}).autoApprove).toEqual(DEFAULT_AUTO_APPROVE);
  });

  it('takes the manual profile as an override', () => {
    expect(RunSettingsSchema.parse({ autoApprove: MANUAL_AUTO_APPROVE }).autoApprove).toEqual({
      research: false,
      beat_sheet: false,
      scenes: false,
      draft: false,
    });
  });

  it.each(GATE_IDS)('has a default for gate %s', (gate) => {
    expect(typeof DEFAULT_AUTO_APPROVE[gate]).toBe('boolean');
    expect(MANUAL_AUTO_APPROVE[gate]).toBe(false);
  });

  it('has one auto-approve flag per gate', () => {
    expect(Object.keys(AutoApproveSchema.shape).sort()).toEqual([...GATE_IDS].sort());
  });

  it('keeps a partial auto-approve override and fills the rest from the default', () => {
    const settings = RunSettingsSchema.parse({
      autoApprove: { scenes: false },
      lengthOverrideSec: 60,
    });
    expect(settings.autoApprove).toEqual({
      research: true,
      beat_sheet: true,
      scenes: false,
      draft: false,
    });
    expect(settings.lengthOverrideSec).toBe(60);
  });

  it.each([14, 171, 60.5])('rejects length override %s', (lengthOverrideSec) => {
    expect(RunSettingsSchema.safeParse({ lengthOverrideSec }).success).toBe(false);
  });

  it('keeps a per-run TTS speed override', () => {
    expect(RunSettingsSchema.parse({ tts: { speed: 1.15 } }).tts).toEqual({ speed: 1.15 });
    expect(RunSettingsSchema.parse({ tts: {} }).tts).toEqual({});
  });

  it('keeps per-run timing pause overrides without filling the rest', () => {
    expect(RunSettingsSchema.parse({ timing: { landingSec: 0.6 } }).timing).toEqual({
      landingSec: 0.6,
    });
    expect(RunSettingsSchema.safeParse({ timing: { beatGapSec: 4 } }).success).toBe(false);
  });

  it.each([0.4, 2.1])('rejects TTS speed %s', (speed) => {
    expect(RunSettingsSchema.safeParse({ tts: { speed } }).success).toBe(false);
  });

  it('rejects unknown gates', () => {
    expect(RunSettingsSchema.safeParse({ autoApprove: { publish: true } }).success).toBe(false);
  });
});
