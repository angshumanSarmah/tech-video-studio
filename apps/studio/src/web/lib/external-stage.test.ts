import type { PromptPackDto, StageAnswerCheckDto } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import {
  answerBeats,
  answerIssueRows,
  answerOutcome,
  approveExternally,
  canRedoExternally,
  externalSettingsEditable,
  labelProblem,
  packAdvice,
  packFileName,
  packSizeLine,
  stagesText,
  toggledStages,
  waitingStage,
} from './external-stage.ts';

const pack = (chars: number): PromptPackDto => ({
  runId: 12,
  stage: 'direct',
  stepId: 311,
  promptVersion: 'director@v5',
  sha: '1a2b3c4d5e6f',
  chars,
  estTokens: Math.ceil(chars / 3.5),
  attach: chars > 100_000,
  frozenAt: '2026-12-04T10:00:00.000Z',
  text: '# pack',
});

const result = (overrides: Partial<StageAnswerCheckDto>): StageAnswerCheckDto => ({
  runId: 12,
  stage: 'direct',
  stepId: 311,
  label: 'chatgpt',
  checkOnly: true,
  ok: false,
  issues: [],
  fixes: [],
  fixMessage: null,
  callId: null,
  jobId: null,
  ...overrides,
});

describe('waitingStage', () => {
  it('is the external stage a run waits at for an answer, else null', () => {
    expect(waitingStage({ status: 'awaiting_input', pipelineStep: 'direct' })).toBe('direct');
    expect(waitingStage({ status: 'running', pipelineStep: 'direct' })).toBeNull();
    expect(waitingStage({ status: 'awaiting_input', pipelineStep: 'generate' })).toBeNull();
  });
});

describe('the pack', () => {
  it('says its size, and to attach it past 100k characters', () => {
    expect(packSizeLine(pack(61_204))).toBe(
      'director@v5 · step 311 · 61,204 characters · about 17,487 tokens',
    );
    expect(packAdvice(pack(61_204))).toMatch(/^Copy it into a new chat as one message/);
    expect(packAdvice(pack(102_000))).toMatch(/over 100,000 characters: download the \.txt/);
    expect(packFileName(pack(1))).toBe('run-12-direct-step-311.txt');
  });

  it('takes an empty label (the step’s own) or a slug', () => {
    expect(labelProblem('')).toBeNull();
    expect(labelProblem('claude-web')).toBeNull();
    expect(labelProblem('Chat GPT')).toMatch(/lower-case/);
  });
});

describe('answer issues', () => {
  it('names each issue in words, the path only kept for a tooltip', () => {
    const answer = '```json\n{"story":{"beats":[{"id":"hook"},{"id":"ring"}]}}\n```';
    const beats = answerBeats('direct', answer, []);
    expect(beats).toEqual({ beats: ['hook', 'ring'] });
    const rows = answerIssueRows(
      [
        { path: '$', code: 'json_syntax', message: 'Not JSON at line 3, column 7.' },
        { path: '$.story.beats[1].intent', message: 'Too long.' },
        { path: '$.facts[0].statement', message: 'Unknown chunk.', soft: true },
      ],
      beats,
    );
    expect(rows.map((r) => r.label)).toEqual(['The answer', 'Beat ring · intent', 'Fact 1']);
    expect(rows.map((r) => r.advisory)).toEqual([false, false, true]);
    expect(rows[1]!.path).toBe('$.story.beats[1].intent');
  });

  it('names a script’s beats by the answer, else by the run’s plan', () => {
    expect(answerBeats('script', '{"script":[{"beatId":"b1"}]}', ['x'])).toEqual({
      script: ['b1'],
    });
    expect(answerBeats('script', 'not json', ['b1', 'b2'])).toEqual({ script: ['b1', 'b2'] });
    expect(answerBeats('research', '{}', ['b1'])).toEqual({});
  });

  it('says what a check or an import did', () => {
    expect(answerOutcome(result({ ok: true }))).toMatch(/passes every check \(checked only/);
    expect(answerOutcome(result({ ok: true, checkOnly: false }))).toMatch(/^Imported/);
    const failed = result({
      issues: [
        { path: '$', message: 'cut off' },
        { path: '$.x', message: 'advice', soft: true },
      ],
    });
    expect(answerOutcome(failed)).toMatch(/: 1 issue to fix\. Copy the fix message/);
    expect(answerOutcome({ ...failed, checkOnly: false })).toMatch(/^Not imported: 1 issue/);
  });
});

describe('external settings', () => {
  it('toggles a stage, keeping pipeline order, between jobs only', () => {
    expect(toggledStages(['script'], 'research', true)).toEqual(['research', 'script']);
    expect(toggledStages(['research', 'script'], 'research', false)).toEqual(['script']);
    expect(stagesText([])).toBe('none: every stage in the app');
    expect(stagesText(['direct', 'script'])).toBe('beat sheet, script');
    expect(externalSettingsEditable({ status: 'awaiting_input' })).toBe(true);
    expect(externalSettingsEditable({ status: 'running' })).toBe(false);
  });
});

describe('gate choices', () => {
  it('offers the next stage externally after G1 and G2, and redoes Researcher and Director', () => {
    expect(approveExternally('research')?.title).toMatch(/Director's beat sheet/);
    expect(approveExternally('beat_sheet')?.title).toMatch(/Scriptwriter's script/);
    expect(approveExternally('scenes')).toBeNull();
    expect(canRedoExternally('researcher')).toBe(true);
    expect(canRedoExternally('director')).toBe(true);
    expect(canRedoExternally('scriptwriter')).toBe(false);
  });
});
