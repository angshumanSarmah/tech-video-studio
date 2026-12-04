import { describe, expect, it } from 'vitest';
import {
  EXTERNAL_STAGE_STEPS,
  EXTERNAL_STAGES,
  ExternalLabelSchema,
  externalStageAt,
  ExternalStepRequestSchema,
  ExternalSettingsSchema,
  externalModel,
  isExternalModel,
  stepMode,
} from './external.ts';
import { PIPELINE_STEP_IDS } from './pipeline.ts';

const answer = { stepId: 7, label: 'chatgpt', answerPath: 'runs/1/direct/answer-7.json' };

describe('stepMode', () => {
  it('follows the settings when the step has no request', () => {
    expect(stepMode('direct', { stages: ['direct'] }, undefined)).toEqual({ kind: 'external' });
    expect(stepMode('script', { stages: ['direct'] }, undefined)).toEqual({ kind: 'in_app' });
  });

  it("takes the step's mode switch over the settings, either way", () => {
    expect(stepMode('direct', { stages: ['direct'] }, false)).toEqual({ kind: 'in_app' });
    expect(stepMode('research', { stages: [] }, true)).toEqual({ kind: 'external' });
  });

  it('reads an imported answer as imported, whatever the settings say', () => {
    expect(stepMode('script', { stages: [] }, answer)).toEqual({ kind: 'imported', answer });
  });
});

describe('external stages', () => {
  it('each runs at its own job step, and no other step is external', () => {
    for (const stage of EXTERNAL_STAGES) {
      expect(externalStageAt(EXTERNAL_STAGE_STEPS[stage])).toBe(stage);
    }
    const others = PIPELINE_STEP_IDS.filter(
      (step) => !Object.values(EXTERNAL_STAGE_STEPS).includes(step as never),
    );
    expect(others.map(externalStageAt).every((s) => s === null)).toBe(true);
  });

  it('lists each stage once', () => {
    expect(ExternalSettingsSchema.safeParse({ stages: ['direct', 'direct'] }).success).toBe(false);
    expect(ExternalSettingsSchema.parse({})).toEqual({ stages: [] });
  });

  it.each(['chatgpt', 'gemini-2.5', 'claude_web'])('accepts the label %s', (label) => {
    expect(ExternalLabelSchema.parse(label)).toBe(label);
  });

  it.each(['', 'ChatGPT', 'chat gpt', '-x', 'a'.repeat(33)])('refuses the label "%s"', (label) => {
    expect(ExternalLabelSchema.safeParse(label).success).toBe(false);
  });

  it('a step request is a mode or an imported answer, nothing else', () => {
    expect(ExternalStepRequestSchema.safeParse(true).success).toBe(true);
    expect(ExternalStepRequestSchema.safeParse(answer).success).toBe(true);
    expect(ExternalStepRequestSchema.safeParse('yes').success).toBe(false);
    expect(ExternalStepRequestSchema.safeParse({ ...answer, extra: 1 }).success).toBe(false);
  });
});

describe('externalModel', () => {
  it('names an imported answer by its chat, and tells it from a real model', () => {
    expect(externalModel('chatgpt')).toBe('external:chatgpt');
    expect(isExternalModel(externalModel('claude-web'))).toBe(true);
    expect(isExternalModel('deepseek-chat')).toBe(false);
  });
});
