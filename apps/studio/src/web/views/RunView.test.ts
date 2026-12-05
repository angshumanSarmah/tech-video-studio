import type { LlmCallDetailDto, LlmCallSummaryDto, RunDetailDto } from '@explainer-studio/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import App from '#web/App.vue';
import { createAppRouter } from '#web/router.ts';
import {
  FakeEventSource,
  installFakeEventSource,
  MAIN_DATA_DIR,
  makeEvent,
  makeRunDetail,
  makeStep,
  stubFetch,
} from '#web/testing.ts';

beforeEach(installFakeEventSource);
afterEach(() => vi.unstubAllGlobals());

const WORKER = {
  state: 'running',
  holder: null,
  description: null,
  queuedJobs: 0,
  dataDir: MAIN_DATA_DIR,
};

const AT_RESEARCH = makeRunDetail({
  status: 'running',
  pipelineStep: 'research',
  timeline: [
    makeStep('ingest', { attempts: [{ ...makeStep('ingest').attempts[0]!, jobId: 6 }] }),
    makeStep('research', { status: 'running', current: true }),
  ],
  upcoming: ['gate_research', 'direct'],
});

const AT_G1 = makeRunDetail({
  status: 'awaiting_review',
  pipelineStep: 'gate_research',
  waitingGate: 'research',
  costUsd: 0.012,
  timeline: [
    makeStep('ingest'),
    makeStep('research'),
    makeStep('gate_research', { status: 'waiting', current: true }),
  ],
  upcoming: ['direct'],
});

const call = (id: number, jobId: number): LlmCallSummaryDto => ({
  id,
  runId: 1,
  jobId,
  stepId: 2,
  role: 'researcher',
  promptVersion: 'researcher@v4',
  preambleVersion: 'preamble@v3',
  attempt: 0,
  model: 'deepseek-v4-flash',
  servedModel: 'deepseek-v4-flash-2026',
  tokensInCached: 1200,
  tokensInUncached: 300,
  tokensOut: 800,
  tokensReasoning: 500,
  costUsd: 0.0021,
  durationMs: 4200,
  error: null,
  fixes: 1,
  createdAt: '2026-11-18T10:00:05.000Z',
});

const CALL_DETAIL: LlmCallDetailDto = {
  ...call(11, 7),
  normalizerFixes: [{ kind: 'strip_fences', message: 'Removed a ```json fence.' }],
  messages: [
    { role: 'system', content: 'You are the Researcher.' },
    { role: 'user', content: 'TOPIC: How an example cache works' },
  ],
  response: {
    content: '{"mechanism":{}}',
    reasoningContent: 'First, the chunks...',
    finishReason: 'stop',
    usage: {},
  },
  unreadable: [],
};

/** `GET /api/runs/1` answers with each snapshot in turn (the last one again after that). */
function api(snapshots: RunDetailDto[], extra: Record<string, unknown> = {}) {
  let served = 0;
  const fetchMock = stubFetch({
    'GET /api/worker': WORKER,
    'GET /api/runs/1': () => Response.json(snapshots[Math.min(served++, snapshots.length - 1)]),
    ...extra,
  });
  const runLoads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/runs/1').length;
  return { fetchMock, runLoads };
}

async function mountRun(id = 1): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(`/runs/${id}`);
  const wrapper = mount(App, { global: { plugins: [createPinia(), router] } });
  await vi.waitFor(() => expect(wrapper.find('[data-testid="timeline"]').exists()).toBe(true));
  return wrapper;
}

/** The page's own stream: the video's events. */
const videoStream = () =>
  FakeEventSource.instances.find((s) => s.url.includes('videoId=1')) ??
  expect.fail('No video stream');

const sentBodies = (fetchMock: ReturnType<typeof stubFetch>, key: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => `${init?.method ?? 'GET'} ${url as string}` === key)
    .map(([, init]) => JSON.parse(init!.body as string) as unknown);

describe('RunView', () => {
  it('shows progress in place and reloads the timeline live on the video stream', async () => {
    const { runLoads } = api([AT_RESEARCH, AT_RESEARCH, AT_G1]);
    const wrapper = await mountRun();
    const stream = videoStream();
    expect(stream.url).toBe('/api/events?videoId=1&after=1');
    stream.open();
    await vi.waitFor(() => expect(runLoads()).toBe(2));

    stream.emit(makeEvent('progress', { pct: 40, message: 'reading sources' }, { jobId: 7 }));
    await flushPromises();
    expect(wrapper.get('[data-testid="step-progress"]').text()).toContain('40% reading sources');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(runLoads()).toBe(2);

    stream.emit(makeEvent('job_status', { status: 'done' }, { runId: 1, jobId: 7 }));
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="run-banner"]').attributes('data-kind')).toBe('gate'),
    );
    const steps = wrapper.findAll('[data-testid="timeline-step"]');
    expect(steps.map((s) => s.attributes('data-step'))).toEqual([
      'ingest',
      'research',
      'gate_research',
    ]);
    expect(steps[2]!.get('[data-testid="step-status"]').text()).toBe('waiting');
    expect(steps[1]!.get('[data-testid="step-elapsed"]').text()).toBe('12 s');
    expect(wrapper.get('[data-testid="open-gate"]').attributes('href')).toBe(
      '/runs/1/gates/research',
    );
    // Only one stream for the page, however often it reloaded.
    expect(FakeEventSource.instances.filter((s) => s.url.includes('videoId'))).toHaveLength(1);
  });

  it('expands a job to its log and LLM calls, and opens a call with its messages', async () => {
    api([AT_G1], {
      'GET /api/runs/1/llm-calls': { items: [call(10, 6), call(11, 7)] },
      'GET /api/llm-calls/11': CALL_DETAIL,
    });
    const wrapper = await mountRun();
    const research = wrapper.findAll('[data-testid="timeline-step"]')[1]!;
    await research.get('[data-testid="timeline-toggle"]').trigger('click');
    await flushPromises();

    const jobStream = FakeEventSource.instances.find((s) => s.url.includes('jobId=7'))!;
    jobStream.emit(makeEvent('log', { level: 'warn', message: '2 chunks left out' }, { jobId: 7 }));
    await flushPromises();
    expect(wrapper.get('[data-testid="job-log"]').text()).toContain('2 chunks left out');

    const rows = wrapper.findAll('[data-testid="llm-call-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain('#11 researcher');
    await rows[0]!.trigger('click');
    await flushPromises();

    const viewer = wrapper.get('[data-testid="llm-call-viewer"]');
    expect(viewer.get('[data-testid="llm-call-tokens"]').text()).toContain('500 reasoning');
    expect(viewer.get('[data-testid="llm-call-fix"]').text()).toContain('strip_fences');
    const messages = viewer.findAll('[data-testid="llm-call-message"]');
    expect(messages.map((m) => m.attributes('open'))).toEqual([undefined, '']);
    expect(messages[1]!.text()).toContain('TOPIC: How an example cache works');
    expect(viewer.get('[data-testid="llm-call-response"]').text()).toContain('"mechanism"');
    expect(viewer.get('[data-testid="llm-call-reasoning"]').attributes('open')).toBeUndefined();
  });

  it('raises the cap of a paused part on its parent, and resumes', async () => {
    const paused = makeRunDetail({ status: 'paused', pipelineStep: 'direct', parentRunId: 5 });
    paused.cost = { ...paused.cost, video: { capRunId: 5, spentUsd: 0.0612, capUsd: 0.05 } };
    const resumed = makeRunDetail({ status: 'queued', pipelineStep: 'direct', parentRunId: 5 });
    const { fetchMock } = api([paused, resumed], {
      'PUT /api/runs/5/settings': () => Response.json(makeRunDetail({ id: 5 })),
    });
    const wrapper = await mountRun();
    const banner = wrapper.get('[data-testid="run-banner"]');
    expect(banner.text()).toContain('set on run #5');
    expect(banner.get<HTMLInputElement>('[data-testid="cap-input"]').element.value).toBe('0.32');

    await banner.get('[data-testid="cap-input"]').setValue(0.06);
    expect(banner.get('[data-testid="cap-problem"]').text()).toMatch(/above that/);
    await banner.get('[data-testid="cap-input"]').setValue(0.5);
    await banner.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.find('[data-testid="run-banner"]').exists()).toBe(false));
    expect(sentBodies(fetchMock, 'PUT /api/runs/5/settings')).toEqual([
      { settings: { budget: { maxRunUsd: 0.5 } } },
    ]);
  });

  it('cancels only once confirmed', async () => {
    const { fetchMock } = api([AT_RESEARCH, makeRunDetail({ status: 'cancelled' })], {
      'POST /api/runs/1/cancel': () => Response.json(makeRunDetail({ status: 'cancelled' })),
    });
    const wrapper = await mountRun();
    await wrapper.get('[data-testid="cancel"]').trigger('click');
    expect(wrapper.get('[data-testid="cancel-question"]').text()).toContain('Cancel run #1?');
    await wrapper.get('[data-testid="cancel-keep"]').trigger('click');
    expect(sentBodies(fetchMock, 'POST /api/runs/1/cancel')).toEqual([]);

    await wrapper.get('[data-testid="cancel"]').trigger('click');
    await wrapper.get('[data-testid="cancel-confirm"]').trigger('click');
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="run-banner"]').attributes('data-kind')).toBe('cancelled'),
    );
    expect(sentBodies(fetchMock, 'POST /api/runs/1/cancel')).toHaveLength(1);
    expect(wrapper.find('[data-testid="cancel"]').exists()).toBe(false);
  });

  it('reruns from a step it allows, and says why the others are not offered', async () => {
    const run = makeRunDetail({
      ...AT_G1,
      rerun: [
        { step: 'ingest', refusal: null },
        { step: 'research', refusal: null },
        { step: 'direct', refusal: 'Run 1 has not reached direct yet (it is at gate_research).' },
        { step: 'script', refusal: 'Run 1 has not reached script yet (it is at gate_research).' },
      ],
    });
    const { fetchMock } = api([run], {
      'POST /api/runs/1/rerun': () => Response.json(makeRunDetail()),
    });
    const wrapper = await mountRun();
    const options = wrapper.findAll('[data-testid="rerun-from"] option');
    expect(options.map((o) => o.text())).toEqual(['Read sources', 'Research']);
    expect(wrapper.findAll('[data-testid="rerun-refused"]').map((r) => r.text())).toEqual([
      'Beat sheet: Run 1 has not reached direct yet (it is at gate_research).',
      'Script: Run 1 has not reached script yet (it is at gate_research).',
    ]);
    await wrapper.get('[data-testid="rerun-only"]').setValue(true);
    await wrapper.get('[data-testid="advanced"] form').trigger('submit');
    await flushPromises();
    expect(sentBodies(fetchMock, 'POST /api/runs/1/rerun')).toEqual([
      { from: 'research', only: true },
    ]);
  });

  it("keeps an earlier failure on the step's failed visit, its paths named", async () => {
    const error =
      'scriptwriter output is still invalid after 2 repair attempts:\n- $.script[1].narration: sentence 1 has 26 words.';
    const failedVisit = {
      ...makeStep('script').attempts[0]!,
      status: 'failed' as const,
      jobId: 5,
      error,
    };
    const recovered = makeRunDetail({
      status: 'awaiting_review',
      pipelineStep: 'gate_draft',
      waitingGate: 'draft',
      beatIds: ['b1', 'b2'],
      timeline: [
        makeStep('script', { attempts: [failedVisit, makeStep('script').attempts[0]!] }),
        makeStep('gate_draft', { status: 'waiting', current: true }),
      ],
    });
    api([recovered], { 'GET /api/runs/1/llm-calls': { items: [] } });
    const wrapper = await mountRun();
    const script = wrapper.findAll('[data-testid="timeline-step"]')[0]!;
    expect(script.find('[data-testid="step-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="run-banner"]').attributes('data-kind')).toBe('gate');

    await script.get('[data-testid="timeline-toggle"]').trigger('click');
    expect(script.find('[data-testid="visit-error"]').exists()).toBe(false);
    await script.findAll('[data-testid="step-visit-list"] button')[0]!.trigger('click');
    const shown = script.get('[data-testid="visit-error"]');
    expect(shown.text()).toContain('- Beat b2 · narration: sentence 1 has 26 words.');
    expect(shown.text()).not.toContain('$.');
  });

  it("names the paths in a failed run's banner error", async () => {
    const error =
      'scriptwriter output is still invalid after 2 repair attempts:\n- $.script[1].narration: sentence 1 has 26 words.';
    api([makeRunDetail({ status: 'failed', lastError: error, beatIds: ['b1', 'b2'] })]);
    const wrapper = await mountRun();
    const shown = wrapper.get('[data-testid="banner-error"]').text();
    expect(shown).toContain('Beat b2 · narration');
    expect(shown).not.toContain('$.');
  });

  it('resumes a failed run, and shows a 409 as a notice', async () => {
    const failed = makeRunDetail({ status: 'failed', lastError: 'No usable source' });
    api([failed], {
      'POST /api/runs/1/resume': () =>
        Response.json(
          { error: { code: 'conflict', message: 'Run 1 is not failed (running).' } },
          { status: 409 },
        ),
    });
    const wrapper = await mountRun();
    expect(wrapper.get('[data-testid="banner-error"]').text()).toBe('No usable source');
    await wrapper.get('[data-testid="resume"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="conflict-notice"]').text()).toContain('is not failed');
  });

  it('shows the settings snapshot with what the run set marked', async () => {
    const run = makeRunDetail({
      settings: {
        autoApprove: { research: false, beat_sheet: false, scenes: false, draft: false },
        video: { lengthMinSec: 60, lengthMaxSec: 75, lengthReasonAboveSec: 75 },
      },
    });
    run.resolvedSettings = {
      ...run.resolvedSettings,
      video: {
        ...run.resolvedSettings.video,
        lengthMinSec: 60,
        lengthMaxSec: 75,
        lengthReasonAboveSec: 75,
      },
    };
    api([run]);
    const wrapper = await mountRun();
    const reason = wrapper.get('[data-path="video.lengthReasonAboveSec"]');
    expect(reason.attributes('data-overridden')).toBe('true');
    expect(reason.text()).toContain('75 s');
    expect(wrapper.get('[data-path="video.wordsPerSec"]').attributes('data-overridden')).toBe(
      'false',
    );
    expect(wrapper.get('[data-testid="settings-overridden"]').text()).toContain(
      '3 set for this run',
    );
  });

  it('waits for an external answer: banner, badge and the panel with its pack (P1D.11)', async () => {
    const waiting = makeRunDetail({
      status: 'awaiting_input',
      pipelineStep: 'direct',
      timeline: [
        makeStep('ingest'),
        makeStep('research'),
        makeStep('gate_research'),
        { ...makeStep('direct', { status: 'waiting', current: true }), externalLabel: 'chatgpt' },
      ],
      upcoming: ['gate_beat_sheet'],
    });
    const pack = {
      runId: 1,
      stage: 'direct',
      stepId: 9,
      promptVersion: 'director@v5',
      sha: '1a2b3c4d5e6f',
      chars: 61_204,
      estTokens: 17_487,
      attach: false,
      frozenAt: '2026-12-04T10:00:00.000Z',
      text: '# pack',
    };
    api([waiting], { 'GET /api/runs/1/stages/direct/prompt-pack': pack });
    const wrapper = await mountRun();
    await flushPromises();
    expect(wrapper.get('[data-testid="run-banner"]').attributes('data-kind')).toBe('input');
    expect(wrapper.get('[data-testid="run-banner"]').text()).toContain("Director's answer");
    expect(wrapper.get('[data-testid="external-stage-panel"]').attributes('data-stage')).toBe(
      'direct',
    );
    expect(wrapper.get('[data-testid="pack-size"]').text()).toContain('61,204 characters');
    expect(wrapper.get('[data-testid="step-external"]').text()).toBe('external · chatgpt');
    expect(wrapper.findAll('[data-testid="planned-panel"]')).toHaveLength(1);
  });

  it('toggles the external stages between jobs', async () => {
    const atGate = makeRunDetail({
      status: 'awaiting_review',
      pipelineStep: 'gate_research',
      waitingGate: 'research',
    });
    const { fetchMock } = api([atGate], {
      'PUT /api/runs/1/settings': () => Response.json({ ...atGate }),
    });
    const wrapper = await mountRun();
    await wrapper.get('[data-testid="external-toggle-script"]').setValue(true);
    await flushPromises();
    expect(sentBodies(fetchMock, 'PUT /api/runs/1/settings')).toEqual([
      { settings: { external: { stages: ['script'] } } },
    ]);
    expect(wrapper.get('[data-path="external.stages"]').text()).toContain('none');
  });
});
