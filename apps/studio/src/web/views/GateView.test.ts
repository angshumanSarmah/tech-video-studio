import type { GateDto, MemoryRuleDto } from '@explainer-studio/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from 'vue-router';
import App from '#web/App.vue';
import { createAppRouter } from '#web/router.ts';
import {
  FakeEventSource,
  installFakeEventSource,
  makeEvent,
  makeResearchGate,
  makeRunDetail,
  stubFetch,
} from '#web/testing.ts';

beforeEach(() => {
  installFakeEventSource();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const WORKER = { state: 'running', holder: null, description: null, queuedJobs: 0 };
const RUN = makeRunDetail({
  status: 'awaiting_review',
  pipelineStep: 'gate_research',
  waitingGate: 'research',
});
const GATE_URL = '/api/runs/1/gates/research';

const decided = (overrides: Record<string, unknown> = {}) =>
  Response.json({
    run: { status: 'running', step: 'direct' },
    saved: null,
    issues: [],
    eventId: 77,
    proposalJobId: null,
    ...overrides,
  });

const conflict = (message: string) =>
  Response.json({ error: { code: 'conflict', message } }, { status: 409 });

/** `GET` the gate answers with each payload in turn (the last one again after that). */
function api(gates: GateDto[], extra: Record<string, unknown> = {}) {
  let served = 0;
  return stubFetch({
    'GET /api/worker': WORKER,
    'GET /api/runs/1': RUN,
    [`GET ${GATE_URL}`]: () => Response.json(gates[Math.min(served++, gates.length - 1)]),
    ...extra,
  });
}

async function mountGate(gate = 'research'): Promise<VueWrapper> {
  const router = createAppRouter(createMemoryHistory());
  await router.push(`/runs/1/gates/${gate}`);
  const wrapper = mount(App, {
    global: { plugins: [createPinia(), router] },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

async function mountResearch(): Promise<VueWrapper> {
  const wrapper = await mountGate();
  await vi.waitFor(() => expect(wrapper.find('[data-testid="research-gate"]').exists()).toBe(true));
  return wrapper;
}

const sent = (fetchMock: ReturnType<typeof stubFetch>, key: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => `${init?.method ?? 'GET'} ${url as string}` === key)
    .map(([, init]) => JSON.parse(init!.body as string) as unknown);

const gateLoads = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.filter(([url]) => url === GATE_URL).length;

describe('GateView at G1', () => {
  it('shows the disagreement that blocks it at the top, then the warnings in order', async () => {
    api([makeResearchGate()]);
    const wrapper = await mountResearch();

    expect(wrapper.get('[data-testid="gate-label"]').text()).toBe('G1 research');
    expect(wrapper.get('[data-testid="gate-subject"]').text()).toBe('reviews step #3');
    expect(wrapper.get('[data-testid="gate-state"]').text()).toBe('waiting for your review');
    const findings = wrapper.get('[data-testid="gate-findings"]');
    const blocking = findings.findAll('[data-testid="blocking-issue"]');
    expect(blocking.map((b) => b.attributes('data-code'))).toEqual(['sources_disagree']);
    expect(blocking[0]!.text()).toContain('num-1 = 30, num-2 = 90');
    expect(
      findings.findAll('[data-testid="warning-issue"]').map((w) => w.attributes('data-code')),
    ).toEqual(['angle_not_covered', 'sources_many']);
    // The band sits above the body.
    const html = wrapper.html();
    expect(html.indexOf('gate-findings')).toBeLessThan(html.indexOf('research-gate'));

    // The reason jumps to the open question it names, which names its numbers.
    const question = wrapper.get('#item-openQuestions-0');
    expect(question.attributes('data-reason')).toBe('disagreement');
    expect(question.text()).toContain('Numbers: num-1 = 30 s, num-2 = 90 s');
    await blocking[0]!.get('[data-testid="issue-jump"]').trigger('click');
    expect(question.attributes('data-flash')).toBe('');
  });

  it('shows the source table and each cited chunk with its text and source link', async () => {
    api([makeResearchGate()]);
    const wrapper = await mountResearch();

    const rows = wrapper.findAll('[data-testid="source-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.get('[data-testid="source-fetched"]').text()).toBe('2026-11-17');
    expect(rows[0]!.find('[data-testid="source-thin"]').exists()).toBe(false);
    expect(rows[1]!.get('[data-testid="source-thin"]').text()).toBe('Thin');
    expect(rows[1]!.get('[data-testid="source-omitted"]').text()).toContain(
      '2 left out (~510 tokens)',
    );

    const fact = wrapper.get('#item-facts-1');
    expect(fact.get('[data-testid="angle-tag"]').text()).toBe('off');
    const chunk = fact.get('[data-testid="cited-chunk"]');
    expect(chunk.attributes('data-chunk-id')).toBe('source-2#chunk-1');
    expect(chunk.get('[data-testid="chunk-text"]').text()).toBe(
      'After the incident we set the timeout to 90 s.',
    );
    // Pasted text has no page: its link is the extracted text, served by the file route.
    expect(chunk.get('[data-testid="chunk-source-link"]').attributes('href')).toMatch(
      /^\/api\/files\/topics\/1\/sources\/2\//,
    );
    const pageChunk = wrapper.get('#item-facts-0 [data-testid="chunk-source-link"]');
    expect(pageChunk.attributes('href')).toBe('https://queue.example.com/1');

    // No style rule reaches the Researcher.
    expect(wrapper.find('[data-testid="rules-none"]').exists()).toBe(true);
  });

  it('approves on its subject with the notes; re-fetch and Regenerate send the feedback', async () => {
    const fetchMock = api([makeResearchGate()], { [`POST ${GATE_URL}`]: () => decided() });
    const wrapper = await mountResearch();

    await wrapper.get('[data-testid="gate-notes"]').setValue('Check the timeout source');
    await wrapper.findAll('[data-testid="refetch"]')[1]!.trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="gate-notes"]').setValue('Cite the incident numbers');
    await wrapper.get('[data-testid="regenerate-researcher"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="gate-notes"]').setValue('Good notes');
    await wrapper.get('[data-testid="approve"]').trigger('click');
    await flushPromises();

    expect(sent(fetchMock, `POST ${GATE_URL}`)).toEqual([
      {
        action: 'regenerate',
        target: 'source',
        sourceId: 2,
        feedback: 'Check the timeout source',
      },
      { action: 'regenerate', target: 'researcher', feedback: 'Cite the incident numbers' },
      { action: 'approve', subjectId: 3, notes: 'Good notes' },
    ]);
    expect(wrapper.get('[data-testid="decision-result"]').text()).toBe(
      'Approved: the run is running at direct.',
    );
    // A decision that went through clears the box.
    expect((wrapper.get('[data-testid="gate-notes"]').element as HTMLTextAreaElement).value).toBe(
      '',
    );
  });

  it('a stale approve shows the 409 notice and keeps the notes, through a reload', async () => {
    const fetchMock = api([makeResearchGate(), makeResearchGate({}, 4)], {
      [`POST ${GATE_URL}`]: () => conflict('The research gate reviews 4 now, not 3: reload it.'),
    });
    const wrapper = await mountResearch();
    await wrapper.get('[data-testid="gate-notes"]').setValue('The timeout needs one number');
    await wrapper.get('[data-testid="approve"]').trigger('click');
    await flushPromises();

    const notice = wrapper.get('[data-testid="conflict-notice"]');
    expect(notice.text()).toContain('reviews 4 now, not 3');
    expect(notice.get('[data-testid="conflict-run-link"]').attributes('href')).toBe('/runs/1');
    const box = () => wrapper.get('[data-testid="gate-notes"]').element as HTMLTextAreaElement;
    expect(box().value).toBe('The timeout needs one number');
    expect(sessionStorage.getItem('gate-draft:1:research')).toContain('one number');

    const loads = gateLoads(fetchMock);
    await notice.get('[data-testid="conflict-reload"]').trigger('click');
    await vi.waitFor(() => expect(gateLoads(fetchMock)).toBe(loads + 1));
    await flushPromises();
    expect(wrapper.get('[data-testid="gate-subject"]').text()).toBe('reviews step #4');
    expect(box().value).toBe('The timeout needs one number');
    expect(wrapper.get('[data-testid="draft-stale"]').text()).toContain('subject #3');
  });

  it('keeps what was typed across a page load', async () => {
    sessionStorage.setItem(
      'gate-draft:1:research',
      JSON.stringify({ subjectId: 3, notes: 'Typed before', proposeRule: true, json: null }),
    );
    api([makeResearchGate()]);
    const wrapper = await mountResearch();
    expect((wrapper.get('[data-testid="gate-notes"]').element as HTMLTextAreaElement).value).toBe(
      'Typed before',
    );
    expect((wrapper.get('[data-testid="propose-rule"]').element as HTMLInputElement).checked).toBe(
      true,
    );
    expect(wrapper.find('[data-testid="draft-stale"]').exists()).toBe(false);
  });

  it('JSON edit: points at a broken line, lists the server’s issues by path, keeps the text', async () => {
    const fetchMock = api([makeResearchGate()], {
      [`POST ${GATE_URL}`]: () =>
        Response.json(
          {
            error: {
              code: 'bad_request',
              message: 'The edited research notes are not valid.',
              issues: [
                { path: '$.facts[0].statement', message: 'Too small: expected 1 character' },
              ],
            },
          },
          { status: 400 },
        ),
    });
    const wrapper = await mountResearch();
    await wrapper.get('[data-testid="edit-json"]').trigger('click');
    const text = wrapper.get('[data-testid="json-text"]');
    expect((text.element as HTMLTextAreaElement).value).toContain('"fact-1"');

    await text.setValue('{\n  "facts": [\n    1,\n  ]\n}');
    expect(wrapper.get('[data-testid="json-parse-error"]').text()).toMatch(/^Line 4, column 3/);
    expect(wrapper.get('[data-testid="json-save"]').attributes('disabled')).toBeDefined();

    const edited = { ...makeResearchGate().content, facts: [] };
    await text.setValue(JSON.stringify(edited));
    await wrapper.get('[data-testid="json-save"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${GATE_URL}`)).toEqual([
      { action: 'edit', subjectId: 3, content: edited },
    ]);
    const issues = wrapper.findAll('[data-testid="json-issue"]');
    expect(issues.map((i) => i.text())).toEqual([
      '$.facts[0].statementToo small: expected 1 character',
    ]);
    expect((wrapper.get('[data-testid="json-text"]').element as HTMLTextAreaElement).value).toBe(
      JSON.stringify(edited),
    );
  });

  it('a proposed rule follows its job and is accepted from the card', async () => {
    const proposed: MemoryRuleDto = {
      id: 5,
      scope: 'scriptwriter',
      text: 'Name the source of every timeout number.',
      status: 'proposed',
      note: 'The timeout needs its source',
      reason: 'Numbers read as invented without one.',
      sourceRunId: 1,
      sourceGate: 'research',
      sourceEventId: 77,
      createdAt: '2026-11-18T10:00:00.000Z',
      updatedAt: '2026-11-18T10:00:00.000Z',
    };
    const fetchMock = api([makeResearchGate()], {
      [`POST ${GATE_URL}`]: () => decided({ proposalJobId: 40 }),
      'GET /api/memory/rules': { items: [proposed] },
      'PATCH /api/memory/rules/5': { ...proposed, status: 'active' },
    });
    const wrapper = await mountResearch();
    await wrapper.get('[data-testid="gate-notes"]').setValue('The timeout needs its source');
    await wrapper.get('[data-testid="propose-rule"]').setValue(true);
    await wrapper.get('[data-testid="approve"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${GATE_URL}`)).toEqual([
      { action: 'approve', subjectId: 3, notes: 'The timeout needs its source', proposeRule: true },
    ]);

    const card = () => wrapper.get('[data-testid="proposal-card"]');
    expect(card().attributes('data-state')).toBe('waiting');
    const job = FakeEventSource.instances.find((s) => s.url === '/api/events?jobId=40');
    expect(job).toBeDefined();
    job!.emit(makeEvent('job_status', { status: 'running' }, { jobId: 40 }));
    job!.emit(makeEvent('job_status', { status: 'done' }, { jobId: 40 }));
    await vi.waitFor(() => expect(card().attributes('data-state')).toBe('rule'));
    expect(job!.closed).toBe(true);
    expect(card().get('[data-testid="proposal-rule"]').text()).toBe(proposed.text);

    await card().get('[data-testid="proposal-accept"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, 'PATCH /api/memory/rules/5')).toEqual([{ action: 'accept' }]);
    expect(card().get('[data-testid="proposal-status"]').text()).toBe('active');
  });

  it('a gate the run has left cannot be decided, and says so', async () => {
    api([makeResearchGate({ waiting: false, status: 'approved', decidedBy: 'user' })]);
    const wrapper = await mountResearch();
    expect(wrapper.find('[data-testid="gate-not-waiting"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="approve"]').attributes('disabled')).toBeDefined();
    expect(wrapper.findAll('[data-testid="refetch"]')[0]!.attributes('disabled')).toBeDefined();
  });

  it('reloads the gate on the video’s events', async () => {
    const fetchMock = api([makeResearchGate()]);
    await mountResearch();
    const stream = FakeEventSource.instances.find((s) => s.url.includes('videoId=1'))!;
    expect(stream.url).toBe('/api/events?videoId=1&after=1');
    const loads = gateLoads(fetchMock);
    stream.open();
    await vi.waitFor(() => expect(gateLoads(fetchMock)).toBe(loads + 1));
  });
});

it('the other gates show where their views are planned', async () => {
  api([makeResearchGate()]);
  const wrapper = await mountGate('beat_sheet');
  expect(wrapper.get('[data-testid="placeholder"]').text()).toBe(
    'The G2 beat sheet view is not built yet: planned in U4 (G2).',
  );
});
