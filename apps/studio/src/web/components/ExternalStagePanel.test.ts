import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeRunDetail, stubFetch } from '#web/testing.ts';
import ExternalStagePanel from './ExternalStagePanel.vue';

afterEach(() => vi.unstubAllGlobals());

const PACK = {
  runId: 4,
  stage: 'direct',
  stepId: 31,
  promptVersion: 'director@v5',
  sha: '1a2b3c4d5e6f',
  chars: 102_000,
  estTokens: 29_143,
  attach: true,
  frozenAt: '2026-12-04T10:00:00.000Z',
  text: '# Explainer Studio prompt pack\n===== SYSTEM =====\n…',
};
const CHECK = {
  runId: 4,
  stage: 'direct',
  stepId: 31,
  label: 'gemini',
  checkOnly: true,
  ok: false,
  issues: [
    { path: '$.story.beats[1].intent', code: 'too_long', message: 'Say it in fewer words.' },
    { path: '$', code: 'answer_cut_off', message: 'The answer stops before it ends.' },
  ],
  fixes: [],
  fixMessage: 'Your JSON has problems:\n- $.story.beats[1].intent: Say it in fewer words.',
  callId: null,
  jobId: null,
};
const run = () =>
  makeRunDetail({ id: 4, status: 'awaiting_input', pipelineStep: 'direct', beatIds: [] });

function mountPanel() {
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const wrapper = mount(ExternalStagePanel, { props: { run: run(), stage: 'direct' } });
  return { wrapper, writeText };
}

describe('ExternalStagePanel', () => {
  it('freezes the pack, says its size and to attach it, and copies it whole', async () => {
    stubFetch({ 'GET /api/runs/4/stages/direct/prompt-pack': PACK });
    const { wrapper, writeText } = mountPanel();
    await flushPromises();
    expect(wrapper.get('[data-testid="pack-size"]').text()).toBe(
      'director@v5 · step 31 · 102,000 characters · about 29,143 tokens',
    );
    expect(wrapper.get('[data-testid="pack-advice"]').text()).toMatch(/attach it to a new chat/);
    expect(wrapper.get('[data-testid="pack-note"]').text()).toMatch(/text of your sources/);
    await wrapper.get('[data-testid="copy-pack"]').trigger('click');
    expect(writeText).toHaveBeenCalledWith(PACK.text);
  });

  it('checks a paste: issues named in words, never a path; the fix message copied', async () => {
    const fetchMock = stubFetch({
      'GET /api/runs/4/stages/direct/prompt-pack': PACK,
      'POST /api/runs/4/stages/direct/import': CHECK,
    });
    const { wrapper, writeText } = mountPanel();
    await flushPromises();
    await wrapper.get('[data-testid="external-label"]').setValue('gemini');
    const answer = '```json\n{"story":{"beats":[{"id":"hook"},{"id":"ring"}]}}\n```';
    await wrapper.get('[data-testid="answer-box"]').setValue(answer);
    await wrapper.get('[data-testid="check-answer"]').trigger('click');
    await flushPromises();

    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post?.[1]?.body as string)).toEqual({
      text: answer,
      checkOnly: true,
      stepId: 31,
      label: 'gemini',
    });
    const issues = wrapper.findAll('[data-testid="answer-issue"]').map((li) => li.text());
    expect(issues).toEqual([
      'Beat ring · intentSay it in fewer words.',
      'The answerThe answer stops before it ends.',
    ]);
    expect(wrapper.get('[data-testid="answer-result"]').text()).not.toMatch(/\$\.|\$\[/);
    await wrapper.get('[data-testid="copy-fix"]').trigger('click');
    expect(writeText).toHaveBeenCalledWith(CHECK.fixMessage);
    expect(wrapper.emitted('changed')).toBeUndefined();
  });

  it('imports and continues, or switches the step back to the app', async () => {
    stubFetch({
      'GET /api/runs/4/stages/direct/prompt-pack': PACK,
      'POST /api/runs/4/stages/direct/import': {
        ...CHECK,
        checkOnly: false,
        ok: true,
        issues: [],
        fixMessage: null,
        callId: 9,
        jobId: 12,
      },
      'POST /api/runs/4/stages/direct/mode': { ...run(), status: 'running' },
    });
    const { wrapper } = mountPanel();
    await flushPromises();
    await wrapper.get('[data-testid="answer-box"]').setValue('{"meta":{}}');
    await wrapper.get('[data-testid="import-answer"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="answer-outcome"]').text()).toMatch(/^Imported/);
    expect(wrapper.emitted('changed')).toHaveLength(1);

    await wrapper.get('[data-testid="switch-in-app"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('changed')).toHaveLength(2);
  });

  it('refuses a label that is not a slug before sending anything', async () => {
    stubFetch({ 'GET /api/runs/4/stages/direct/prompt-pack': PACK });
    const { wrapper } = mountPanel();
    await flushPromises();
    await wrapper.get('[data-testid="external-label"]').setValue('Chat GPT');
    await wrapper.get('[data-testid="answer-box"]').setValue('{}');
    expect(wrapper.get('[data-testid="label-problem"]').text()).toMatch(/lower-case/);
    expect(wrapper.get('[data-testid="check-answer"]').attributes('disabled')).toBeDefined();
  });
});
