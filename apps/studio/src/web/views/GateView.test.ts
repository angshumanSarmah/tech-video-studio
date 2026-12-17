import {
  applyBeatEdits,
  applyScriptEdits,
  type GateDto,
  type MemoryRuleDto,
  type MissingAssetDto,
} from '@explainer-studio/shared';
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
  makeBeatSheetGate,
  makeBeatSheetPlan,
  makeDraftGate,
  makeEvent,
  makeExport,
  makeExportMetadata,
  makeMissingAsset,
  makeResearchGate,
  makeRunDetail,
  makeScenesGate,
  makeScenesSpec,
  makeSourceStat,
  makeStep,
  stubFetch,
} from '#web/testing.ts';

beforeEach(() => {
  installFakeEventSource();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const WORKER = {
  state: 'running',
  holder: null,
  description: null,
  queuedJobs: 0,
  dataDir: MAIN_DATA_DIR,
};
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
    fix: null,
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
    const subject = wrapper.get('[data-testid="gate-subject"]');
    expect(subject.text()).toBe('reviews research version 3');
    expect(subject.attributes('title')).toBe('run step #3');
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

    // Findings name their item in words; the JSON path is only the tooltip.
    const jump = blocking[0]!.get('[data-testid="issue-jump"]');
    expect(jump.text()).toBe('Open question 1 ↓');
    expect(jump.attributes('title')).toBe('$.openQuestions[0]');
    expect(findings.text()).not.toContain('$.');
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
    // The excerpt is the sentence matching the fact, not the chunk's opening; open, it is marked.
    const polled = wrapper.get('#item-facts-0 [data-testid="cited-chunk"]');
    expect(polled.get('[data-testid="chunk-excerpt"]').text()).toBe(
      'Workers poll the queue for the oldest job.',
    );
    expect(polled.get('[data-testid="chunk-match"]').text()).toBe(
      'Workers poll the queue for the oldest job.',
    );
    expect(polled.get('[data-testid="chunk-text"]').text()).toContain(
      'Jobs wait in arrival order.',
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

  // The simple-review plan, step 2.
  it('offers "Fix automatically" only while the gate has blocking findings', async () => {
    api([makeResearchGate({ blocking: [], blockingIssues: [], fix: null })]);
    const wrapper = await mountResearch();
    expect(wrapper.find('[data-testid="fix-automatically"]').exists()).toBe(false);
  });

  it('shows why a fix would do nothing, with the button dead', async () => {
    const reason = 'The one thing blocking this gate cannot be fixed automatically.';
    api([makeResearchGate({ fix: { beatIds: [], reason } })]);
    const wrapper = await mountResearch();

    expect(wrapper.get('[data-testid="fix-automatically"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="fix-reason"]').text()).toBe(reason);
  });

  it('asks for the fix on the gate’s subject, and names the beats it would act on', async () => {
    const fix = { beatIds: ['b2', 'b5'], reason: null };
    const fetchMock = api([makeResearchGate({ fix })], {
      [`POST ${GATE_URL}`]: () => decided({ fix }),
    });
    const wrapper = await mountResearch();

    expect(wrapper.find('[data-testid="fix-reason"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="fix-automatically"]').attributes('title')).toMatch(
      /back to the agents that own it, on beats b2, b5/,
    );
    await wrapper.get('[data-testid="fix-automatically"]').trigger('click');
    await flushPromises();

    expect(sent(fetchMock, `POST ${GATE_URL}`)).toEqual([{ action: 'fix', subjectId: 3 }]);
    expect(wrapper.get('[data-testid="decision-result"]').text()).toBe(
      'Fixing: the run is running at direct.',
    );
  });

  it('approves and sends the Director to a chat model; redoes the Researcher there (P1C.14)', async () => {
    const fetchMock = api([makeResearchGate()], { [`POST ${GATE_URL}`]: () => decided() });
    const wrapper = await mountResearch();

    await wrapper.get('[data-testid="gate-notes"]').setValue('Count the merges');
    await wrapper.get('[data-testid="regenerate-researcher-external"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="regenerate-source-external"]').exists()).toBe(false);
    await wrapper.get('[data-testid="approve-external"]').trigger('click');
    await flushPromises();

    expect(sent(fetchMock, `POST ${GATE_URL}`)).toEqual([
      { action: 'regenerate', target: 'researcher', feedback: 'Count the merges', external: true },
      { action: 'approve', subjectId: 3, externalNext: true },
    ]);
    expect(wrapper.get('[data-testid="approve-external"]').attributes('title')).toMatch(
      /Director's beat sheet waits for a chat model's answer/,
    );
  });

  it('marks a subject an external chat model made', async () => {
    const gate = makeResearchGate();
    api([{ ...gate, subject: { ...gate.subject!, externalLabel: 'chatgpt' } }]);
    const wrapper = await mountResearch();
    expect(wrapper.get('[data-testid="gate-external"]').text()).toBe('external · chatgpt');
  });

  it('marks a derived source title and renames it, refusing an address', async () => {
    const base = makeResearchGate();
    const content = base.content as Extract<GateDto['content'], { gate: 'research' }>;
    const derived = makeSourceStat(1, {
      origin: 'https://www.rfc-editor.org/rfc/rfc5861.html',
      title: 'RFC 5861',
      titleDerived: true,
    });
    const gate = { ...base, content: { ...content, sources: [derived, content.sources[1]!] } };
    const renamed = {
      id: 1,
      topicId: 1,
      kind: 'url',
      url: derived.origin,
      fileName: null,
      title: 'RFC 5861: HTTP stale controls',
      titleDerived: false,
      status: 'extracted',
      error: null,
      errorCode: null,
      extractedAt: null,
      createdAt: '2026-11-17T09:30:00.000Z',
    };
    const fetchMock = api([gate], { 'PATCH /api/topics/1/sources/1': renamed });
    const wrapper = await mountResearch();

    const rows = wrapper.findAll('[data-testid="source-row"]');
    expect(rows[0]!.find('[data-testid="source-title-derived"]').exists()).toBe(true);
    expect(rows[1]!.find('[data-testid="source-title-derived"]').exists()).toBe(false);

    await rows[0]!.get('[data-testid="source-rename"]').trigger('click');
    const input = wrapper.get('[data-testid="source-rename-input"]');
    expect((input.element as HTMLInputElement).value).toBe('RFC 5861');
    await input.setValue('www.rfc-editor.org/rfc/rfc5861.html');
    expect(wrapper.get('[data-testid="source-rename-problem"]').text()).toMatch(/not its address/);
    expect(wrapper.get('[data-testid="source-rename-save"]').attributes('disabled')).toBeDefined();

    const loadsBefore = gateLoads(fetchMock);
    await input.setValue('  RFC 5861: HTTP stale controls ');
    await wrapper.get('[data-testid="source-rename-form"]').trigger('submit');
    await flushPromises();

    expect(sent(fetchMock, 'PATCH /api/topics/1/sources/1')).toEqual([
      { title: 'RFC 5861: HTTP stale controls' },
    ]);
    expect(gateLoads(fetchMock)).toBeGreaterThan(loadsBefore);
    expect(wrapper.find('[data-testid="source-rename-form"]').exists()).toBe(false);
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
    expect(wrapper.get('[data-testid="gate-subject"]').text()).toBe('reviews research version 4');
    expect(box().value).toBe('The timeout needs one number');
    const stale = wrapper.get('[data-testid="draft-stale"]');
    expect(stale.text()).toContain('the gate reviews research version 4 now');
    expect(stale.attributes('title')).toBe('Written on subject #3');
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
    expect(issues.map((i) => i.text())).toEqual(['Fact 1Too small: expected 1 character']);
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

const G4_URL = '/api/runs/1/gates/draft';
const AT_G4 = makeRunDetail({
  status: 'awaiting_review',
  pipelineStep: 'gate_draft',
  waitingGate: 'draft',
});

/** G4's API; `gates` are served in turn, the last one again after that. */
function g4Api(gates: GateDto[] = [makeDraftGate()], extra: Record<string, unknown> = {}) {
  let served = 0;
  return stubFetch({
    'GET /api/worker': WORKER,
    'GET /api/runs/1': AT_G4,
    [`GET ${G4_URL}`]: () => Response.json(gates[Math.min(served++, gates.length - 1)]),
    'GET /api/memory/rules?status=active': { items: [] },
    ...extra,
  });
}

async function mountDraft(): Promise<VueWrapper> {
  const wrapper = await mountGate('draft');
  await vi.waitFor(() => expect(wrapper.find('[data-testid="draft-gate"]').exists()).toBe(true));
  return wrapper;
}

const player = (wrapper: VueWrapper) =>
  wrapper.get('[data-testid="draft-player"]').element as HTMLVideoElement;
const shownBeat = (wrapper: VueWrapper) =>
  wrapper.get('[data-testid="draft-beat-detail"]').attributes('data-beat-id');

describe('GateView at G4', () => {
  it('plays the draft with chapter and beat markers; a marker or a still seeks to its beat', async () => {
    g4Api();
    const wrapper = await mountDraft();
    expect(wrapper.get('[data-testid="gate-label"]').text()).toBe('G4 draft');
    expect(player(wrapper).getAttribute('src')).toBe('/api/files/runs/1/draft.mp4?v=12');
    expect(wrapper.findAll('[data-testid="chapter-marker"]').map((c) => c.text())).toEqual([
      'The wait',
      'The hand-off',
    ]);
    const marker = (id: string) => wrapper.get(`[data-testid="beat-marker"][data-beat-id="${id}"]`);
    expect(marker('b2').attributes('style')).toContain('width: 25%');

    await marker('b3').trigger('click');
    expect(player(wrapper).currentTime).toBe(25);
    expect(shownBeat(wrapper)).toBe('b3');
    await wrapper.get('[data-testid="draft-still"][data-beat-id="b2"]').trigger('click');
    expect(player(wrapper).currentTime).toBe(10);
    expect(shownBeat(wrapper)).toBe('b2');
    expect(wrapper.get('[data-testid="approve"]').text()).toBe('Approve final');
  });

  it('lists the final blockers by beat, never by JSON path, and seeks to their beat', async () => {
    g4Api();
    const wrapper = await mountDraft();
    const blockers = wrapper.findAll('[data-testid="final-blocker"]');
    expect(
      blockers.map((b) => b.findAll('[data-testid="blocker-beat"]').map((x) => x.text())),
    ).toEqual([['Beat b3 ↓'], []]);
    expect(blockers[0]!.text()).toContain('Unknown asset "rare_glyph".');
    expect(wrapper.get('[data-testid="gate-blocking"]').text()).toContain('Beat b3 · board');
    expect(wrapper.text()).not.toContain('$.');
    await blockers[0]!.get('[data-testid="blocker-beat"]').trigger('click');
    expect(player(wrapper).currentTime).toBe(25);
    expect(shownBeat(wrapper)).toBe('b3');
  });

  it('regenerates one beat with the notes as feedback; the new draft reloads the player', async () => {
    const regenerated = makeDraftGate(
      {
        regenerated: {
          decisionEventId: 40,
          requests: [{ beatId: 'b2', owner: 'generator', fields: ['board'], outcome: 'changed' }],
        },
      },
      14,
    );
    const fetchMock = g4Api([makeDraftGate(), regenerated], {
      [`POST ${G4_URL}`]: () => decided({ run: { status: 'running', step: 'repair' } }),
    });
    const wrapper = await mountDraft();
    await wrapper.get('[data-testid="draft-still"][data-beat-id="b2"]').trigger('click');
    await wrapper.get('[data-testid="gate-notes"]').setValue('Move the worker card left.');
    await wrapper.get('[data-testid="regenerate-beat-send"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${G4_URL}`)).toEqual([
      {
        action: 'regenerate',
        target: 'beat',
        beatId: 'b2',
        fields: ['board'],
        feedback: 'Move the worker card left.',
      },
    ]);
    await vi.waitFor(() =>
      expect(player(wrapper).getAttribute('src')).toBe('/api/files/runs/1/draft.mp4?v=14'),
    );
    expect(wrapper.get('[data-testid="outcome-line"]').text()).toBe('↻ b2 board: changed');
    expect(shownBeat(wrapper)).toBe('b2');
  });

  it('approve final follows the render, then links to the export', async () => {
    const rendering = makeRunDetail({
      status: 'running',
      pipelineStep: 'final',
      timeline: [makeStep('final', { status: 'running', current: true })],
    });
    const done = makeRunDetail({ status: 'done', pipelineStep: 'done' });
    let run = AT_G4;
    const left = makeDraftGate({ waiting: false, status: 'approved', decidedBy: 'user' });
    const fetchMock = g4Api([makeDraftGate(), left], {
      'GET /api/runs/1': () => Response.json(run),
      [`POST ${G4_URL}`]: () => {
        run = rendering;
        return decided({ run: { status: 'running', step: 'final' } });
      },
      'GET /api/exports?runId=1': { items: [makeExport({ metadata: makeExportMetadata() })] },
    });
    const wrapper = await mountDraft();
    await wrapper.get('[data-testid="approve"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${G4_URL}`)).toEqual([{ action: 'approve', subjectId: 12 }]);
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="final-render"]').attributes('data-state')).toBe(
        'rendering',
      ),
    );

    const stream = FakeEventSource.latest();
    stream.open();
    stream.emit(makeEvent('progress', { pct: 42, message: 'rendering' }, { jobId: 7 }));
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="final-progress"]').text()).toContain('42%'),
    );

    run = done;
    stream.emit(makeEvent('run_status', { status: 'done', step: 'done' }));
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="final-export"]').exists()).toBe(true),
    );
    const link = wrapper.get('[data-testid="final-export-link"]');
    expect(link.attributes('href')).toBe('/exports#export-5');
    expect(wrapper.get('[data-testid="final-export"] img').attributes('src')).toContain(
      '/api/files/exports/1/how-an-example-cache-works.png',
    );
    // The export's upload metadata, to edit and copy in place.
    const metadata = wrapper.get('[data-testid="export-metadata"]');
    expect(metadata.findAll('[data-testid="metadata-title-input"]')).toHaveLength(3);
    expect(metadata.find('[data-testid="metadata-copy-description"]').exists()).toBe(true);
  });
});

const G2_URL = '/api/runs/1/gates/beat_sheet';
const AT_G2 = makeRunDetail({
  status: 'awaiting_review',
  pipelineStep: 'gate_beat_sheet',
  waitingGate: 'beat_sheet',
});

function g2Api(extra: Record<string, unknown> = {}) {
  return stubFetch({
    'GET /api/worker': WORKER,
    'GET /api/runs/1': AT_G2,
    [`GET ${G2_URL}`]: makeBeatSheetGate(),
    'GET /api/memory/rules?status=active': { items: [] },
    ...extra,
  });
}

async function mountBeatSheet(): Promise<VueWrapper> {
  const wrapper = await mountGate('beat_sheet');
  await vi.waitFor(() =>
    expect(wrapper.find('[data-testid="beat-sheet-gate"]').exists()).toBe(true),
  );
  return wrapper;
}

const card = (wrapper: VueWrapper, id: string) => wrapper.get(`[data-beat-id="${id}"]`);

describe('GateView at G2', () => {
  it('shows chapters and beats as cards, with the question, requests and findings on them', async () => {
    g2Api();
    const wrapper = await mountBeatSheet();

    expect(wrapper.get('[data-testid="gate-label"]').text()).toBe('G2 beat sheet');
    expect(wrapper.findAll('[data-testid="plan-chapter"]')).toHaveLength(2);
    expect(
      wrapper.findAll('[data-testid="beat-card"]').map((c) => c.attributes('data-beat-id')),
    ).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(wrapper.get('[data-testid="planted-question"]').text()).toContain(
      'asked in b1 · answered in b3',
    );
    const roles = (id: string) =>
      card(wrapper, id)
        .findAll('[data-testid="beat-role"]')
        .map((r) => r.text());
    expect(roles('b1')).toEqual(['hook', 'plants the question']);
    expect(roles('b3')).toEqual(['pays off the question', 'continues the board']);
    expect(card(wrapper, 'b2').get('[data-testid="beat-request"]').text()).toContain(
      'conveyor_belt',
    );
    // The values the plan makes up are on the card, so a reviewer sees what is invented.
    expect(card(wrapper, 'b3').get('[data-testid="beat-example-values"]').text()).toBe('job-42');
    expect(card(wrapper, 'b2').find('[data-testid="beat-example-values"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="unplaced-requests"]').text()).toContain('ticket_roll');
    expect(wrapper.get('[data-testid="video-length"]').text()).toBe('60 s planned · target 60 s');
    expect(wrapper.get('[data-testid="length-rule"]').text()).toBe('run length 45–150 s');

    // A finding naming a beat sits on its card too; one naming the title only in the band.
    const onCards = wrapper.findAll('[data-testid="beat-issue"]');
    expect(onCards.map((i) => [i.attributes('data-code'), i.attributes('data-severity')])).toEqual([
      ['off_angle', 'warning'],
    ]);
    expect(card(wrapper, 'b2').find('[data-testid="beat-issue"]').exists()).toBe(true);
    expect(
      wrapper.findAll('[data-testid="warning-issue"]').map((w) => w.attributes('data-code')),
    ).toEqual(['off_angle', 'topic_similar']);
  });

  it('saves intent and seconds edits as one gate edit of the whole plan', async () => {
    const fetchMock = g2Api({
      [`POST ${G2_URL}`]: () =>
        decided({
          run: { status: 'awaiting_review', step: 'gate_beat_sheet' },
          saved: { kind: 'step', id: 6, version: 6 },
        }),
    });
    const wrapper = await mountBeatSheet();
    expect(wrapper.find('[data-testid="inline-edit-bar"]').exists()).toBe(false);

    await card(wrapper, 'b2')
      .get('[data-testid="beat-intent"]')
      .setValue('The viewer sees a job wait.');
    await card(wrapper, 'b3').get('[data-testid="beat-seconds"]').setValue('18');
    expect(wrapper.get('[data-testid="inline-edit-bar"]').text()).toContain('2 beats changed');
    expect(wrapper.get('[data-testid="video-length"]').text()).toBe('63 s planned · target 60 s');
    expect(sessionStorage.getItem('gate-draft:1:beat_sheet')).toContain('"targetSec":18');

    await wrapper.get('[data-testid="gate-notes"]').setValue('Tighter middle.');
    await wrapper.get('[data-testid="inline-save"]').trigger('click');
    await flushPromises();
    const expected = applyBeatEdits(makeBeatSheetPlan(), {
      b2: { intent: 'The viewer sees a job wait.' },
      b3: { targetSec: 18 },
    });
    expect(sent(fetchMock, `POST ${G2_URL}`)).toEqual([
      { action: 'edit', subjectId: 5, content: expected, notes: 'Tighter middle.' },
    ]);
    expect(expected.meta.targetLengthSec).toBe(63);
    expect(wrapper.get('[data-testid="decision-result"]').text()).toBe(
      'Saved your edit as beat sheet version 6: the run is awaiting review at gate beat sheet.',
    );
    expect(wrapper.find('[data-testid="inline-edit-bar"]').exists()).toBe(false);
    expect(sessionStorage.getItem('gate-draft:1:beat_sheet')).toBeNull();
  });

  it('keeps the card edits through a 409', async () => {
    g2Api({
      [`POST ${G2_URL}`]: () => conflict('The beat_sheet gate reviews 7 now, not 5: reload it.'),
    });
    const wrapper = await mountBeatSheet();
    await card(wrapper, 'b4').get('[data-testid="beat-seconds"]').setValue('12');
    await wrapper.get('[data-testid="inline-save"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="conflict-notice"]').text()).toContain('reviews 7 now');
    expect(wrapper.get('[data-testid="inline-edit-bar"]').text()).toContain('1 beat changed');
    expect(
      (card(wrapper, 'b4').get('[data-testid="beat-seconds"]').element as HTMLInputElement).value,
    ).toBe('12');
  });

  it('regenerates the Director with the feedback, and lists the rules reaching it', async () => {
    const rule = (id: number, scope: string) => ({
      id,
      scope,
      text: `Rule ${id}`,
      status: 'active',
      note: null,
      reason: null,
      sourceRunId: null,
      sourceGate: null,
      sourceEventId: null,
      createdAt: '2026-11-18T10:00:00.000Z',
      updatedAt: '2026-11-18T10:00:00.000Z',
    });
    const fetchMock = g2Api({
      'GET /api/memory/rules?status=active': { items: [rule(1, 'director'), rule(2, 'generator')] },
      [`POST ${G2_URL}`]: () => decided({ run: { status: 'running', step: 'direct' } }),
    });
    const wrapper = await mountBeatSheet();
    await vi.waitFor(() =>
      expect(wrapper.findAll('[data-testid="rule-in-effect"]').map((r) => r.text())).toEqual([
        'directorRule 1',
      ]),
    );
    await wrapper.get('[data-testid="gate-notes"]').setValue('Open on the failure.');
    await wrapper.get('[data-testid="regenerate-director"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${G2_URL}`)).toEqual([
      { action: 'regenerate', target: 'director', feedback: 'Open on the failure.' },
    ]);
  });

  it('shows the cards read-only once the run has left the gate', async () => {
    g2Api({ [`GET ${G2_URL}`]: makeBeatSheetGate({ waiting: false, status: 'approved' }) });
    const wrapper = await mountBeatSheet();
    expect(wrapper.find('[data-testid="beat-intent"]').exists()).toBe(false);
    expect(card(wrapper, 'b1').get('[data-testid="beat-seconds-text"]').text()).toBe('15');
  });
});

const G3_URL = '/api/runs/1/gates/scenes';
const AT_G3 = makeRunDetail({
  status: 'awaiting_review',
  pipelineStep: 'gate_scenes',
  waitingGate: 'scenes',
});

const MISSING_URL = '/api/runs/1/missing-assets';

const missingList = (items: MissingAssetDto[]) => ({
  runId: 1,
  gate: 'scenes',
  specVersionId: 9,
  items,
});

/** Answers each request with the next response in turn (the last one again after that). */
function inTurn(...responses: unknown[]) {
  let served = 0;
  return () => Response.json(responses[Math.min(served++, responses.length - 1)]);
}

function g3Api(extra: Record<string, unknown> = {}) {
  return stubFetch({
    'GET /api/worker': WORKER,
    'GET /api/runs/1': AT_G3,
    [`GET ${G3_URL}`]: makeScenesGate(),
    'GET /api/memory/rules?status=active': { items: [] },
    [`GET ${MISSING_URL}`]: missingList([]),
    ...extra,
  });
}

async function mountScenes(): Promise<VueWrapper> {
  const wrapper = await mountGate('scenes');
  await vi.waitFor(() => expect(wrapper.find('[data-testid="scenes-gate"]').exists()).toBe(true));
  return wrapper;
}

/** A blocking code finding on b3: the plain review screen may never offer to waive one. */
const CODE_BLOCKER = {
  beatId: 'b3',
  source: 'code',
  code: 'text_too_small_on_screen',
  severity: 'blocking',
  owner: 'generator',
  message: 'The smallest label reads at 14 px, under the 18 px a viewer can read',
  needsPlanChange: false,
} as const;

const listed = (wrapper: VueWrapper, id: string) =>
  wrapper.get(`[data-testid="scene-beat"][data-beat-id="${id}"]`);
const detail = (wrapper: VueWrapper) => wrapper.get('[data-testid="scene-beat-detail"]');

describe('GateView at G3', () => {
  it('lists the beats with stills and badge counts, and shows one beat’s detail', async () => {
    g3Api();
    const wrapper = await mountScenes();

    expect(wrapper.get('[data-testid="gate-label"]').text()).toBe('G3 scenes');
    expect(
      wrapper.findAll('[data-testid="scene-beat"]').map((b) => b.attributes('data-beat-id')),
    ).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(listed(wrapper, 'b2').get('[data-testid="count-blocking"]').text()).toBe('1 blocking');
    expect(listed(wrapper, 'b2').get('[data-testid="count-advisory"]').text()).toBe('1 advisory');
    expect(listed(wrapper, 'b1').get('[data-testid="scene-beat-still"]').attributes('src')).toBe(
      '/api/files/runs/1/stills/b1.png?v=key-b1',
    );
    expect(listed(wrapper, 'b4').find('[data-testid="scene-beat-still"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="video-badges"]').text()).toContain('video_over_target');

    // The first beat is shown first; picking another shows its script and badges.
    expect(detail(wrapper).attributes('data-beat-id')).toBe('b1');
    await listed(wrapper, 'b2').trigger('click');
    const b2 = detail(wrapper);
    expect(b2.attributes('data-beat-id')).toBe('b2');
    expect(b2.get('[data-testid="beat-still"]').attributes('src')).toBe(
      '/api/files/runs/1/stills/b2.png?v=key-b2',
    );
    expect(b2.get('[data-testid="beat-stat-card"]').text()).toContain('30 s job timeout');
    expect(b2.get('[data-testid="beat-source"]').text()).toBe('Invented queue docs');
    const tags = b2.findAll('[data-testid="beat-tag"]');
    expect(tags.map((t) => (t.element as HTMLInputElement).value)).toEqual([' Paris', 'worker']);
    const badges = b2.findAll('[data-testid="curator-badge"]');
    expect(badges.map((b) => b.attributes('data-code'))).toEqual([
      'label_on_wrong_element',
      'focus_colour_off_focus',
    ]);
    expect(badges[0]!.get('[data-testid="badge-problem"]').text()).toBe(
      'The tag sits on the wrong card.',
    );
    expect(badges[0]!.get('[data-testid="badge-fix"]').text()).toContain(
      'Pin it to the worker card.',
    );
    expect(
      badges[0]!
        .get('[data-testid="badge-evidence"]')
        .findAll('li')
        .map((l) => l.text()),
    ).toEqual(['label on tag-1: “worker”', 'narration: “one thing about the queue”']);
  });

  it('saves narration, headline and tag edits as one edit; the save’s findings show on the beat', async () => {
    const fetchMock = g3Api({
      [`POST ${G3_URL}`]: () =>
        decided({
          run: { status: 'running', step: 'edit_retime' },
          saved: { kind: 'spec_version', id: 10, version: 5 },
          issues: [
            {
              path: '$.scenes[0].events[0].at',
              code: 'anchor_word_removed',
              message: 'This anchor was on "thing", which the new narration no longer says.',
            },
          ],
        }),
    });
    const wrapper = await mountScenes();
    await detail(wrapper).get('[data-testid="beat-narration"]').setValue('Beat one says less.');
    await detail(wrapper).get('[data-testid="beat-headline"]').setValue('A queue = a line');
    await listed(wrapper, 'b2').trigger('click');
    await detail(wrapper).findAll('[data-testid="beat-tag-remove"]')[1]!.trigger('click');
    expect(wrapper.get('[data-testid="inline-edit-bar"]').text()).toContain('2 beats changed');
    expect(listed(wrapper, 'b1').text()).toContain('edited');
    expect(sessionStorage.getItem('gate-draft:1:scenes')).toContain('Beat one says less.');

    await wrapper.get('[data-testid="inline-save"]').trigger('click');
    await flushPromises();
    const expected = applyScriptEdits(makeScenesSpec(), {
      b1: { narration: 'Beat one says less.', headline: 'A queue = a line' },
      b2: { tags: [' Paris'] },
    });
    expect(sent(fetchMock, `POST ${G3_URL}`)).toEqual([
      { action: 'edit', subjectId: 9, content: expected },
    ]);
    expect(wrapper.get('[data-testid="decision-result"]').text()).toBe(
      'Saved your edit as scenes version 5: the run is running at edit retime.',
    );
    expect(wrapper.find('[data-testid="inline-edit-bar"]').exists()).toBe(false);
    await listed(wrapper, 'b1').trigger('click');
    const issue = detail(wrapper).get('[data-testid="beat-edit-issue"]');
    expect(issue.attributes('data-code')).toBe('anchor_word_removed');
    expect(issue.text()).toContain('Beat b1 · board');
    expect(issue.text()).not.toContain('$.');
  });

  it('regenerates one beat: preselected from the feedback, saying which agents run', async () => {
    const fetchMock = g3Api({
      [`POST ${G3_URL}`]: () => decided({ run: { status: 'running', step: 'repair' } }),
    });
    const wrapper = await mountScenes();
    await listed(wrapper, 'b2').trigger('click');
    const send = () => detail(wrapper).get('[data-testid="regenerate-beat-send"]');
    expect(send().attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="regenerate-needs-feedback"]').exists()).toBe(true);

    await wrapper.get('[data-testid="gate-notes"]').setValue('Pin the tag to the worker card.');
    const checked = () =>
      (detail(wrapper).get('[data-testid="regenerate-choice-board"]').element as HTMLInputElement)
        .checked;
    expect(checked()).toBe(true);
    expect(detail(wrapper).get('[data-testid="regenerate-runs"]').text()).toBe(
      'Regenerating b2 (board): runs the Generator, then a Curator review of the beat.',
    );
    await detail(wrapper).get('[data-testid="regenerate-choice-both"]').setValue(true);
    expect(detail(wrapper).get('[data-testid="regenerate-runs"]').text()).toContain(
      'runs the Scriptwriter, then the Generator',
    );
    await detail(wrapper).get('[data-testid="regenerate-choice-board"]').setValue(true);
    await send().trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${G3_URL}`)).toEqual([
      {
        action: 'regenerate',
        target: 'beat',
        beatId: 'b2',
        fields: ['board'],
        feedback: 'Pin the tag to the worker card.',
      },
    ]);
  });

  it('shows the last regenerate’s outcome lines and opens on that beat', async () => {
    g3Api({
      [`GET ${G3_URL}`]: makeScenesGate({
        regenerated: {
          decisionEventId: 31,
          requests: [
            { beatId: 'b3', owner: 'generator', fields: ['board'], outcome: 'changed' },
            {
              beatId: 'b3',
              owner: 'scriptwriter',
              fields: ['narration'],
              outcome: 'unchanged',
              reason: 'the Scriptwriter returned the same narration',
            },
          ],
        },
      }),
    });
    const wrapper = await mountScenes();
    const lines = wrapper.findAll('[data-testid="outcome-line"]');
    expect(lines.map((l) => [l.text(), l.attributes('data-changed')])).toEqual([
      ['↻ b3 board: changed', 'true'],
      ['✗ b3 narration: unchanged: the Scriptwriter returned the same narration', 'false'],
    ]);
    expect(detail(wrapper).attributes('data-beat-id')).toBe('b3');
    // The action bar reruns every beat.
    expect(wrapper.find('[data-testid="regenerate-generator"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="regenerate-scriptwriter"]').exists()).toBe(true);
  });

  it('opens a still full size from the detail or a thumbnail; Esc or a click closes it', async () => {
    g3Api();
    const wrapper = await mountScenes();
    const overlay = () => document.body.querySelector('[data-testid="still-overlay"]');
    expect(overlay()).toBeNull();
    await detail(wrapper).get('[data-testid="beat-still-open"]').trigger('click');
    expect(overlay()?.querySelector('img')?.getAttribute('src')).toBe(
      '/api/files/runs/1/stills/b1.png?v=key-b1',
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(overlay()).toBeNull();

    await listed(wrapper, 'b3').get('[data-testid="scene-beat-still"]').trigger('click');
    expect(overlay()?.querySelector('img')?.getAttribute('src')).toBe(
      '/api/files/runs/1/stills/b3.png?v=key-b3',
    );
    expect(detail(wrapper).attributes('data-beat-id')).toBe('b3');
    (overlay() as HTMLElement).click();
    await flushPromises();
    expect(overlay()).toBeNull();
    wrapper.unmount();
  });

  it('shows one plain sentence per blocked beat; Accept anyway only on a judgement', async () => {
    const refusal = 'One check here says the video is wrong, which no reason can waive: …';
    const fetchMock = g3Api({
      [`GET ${G3_URL}`]: makeScenesGate({
        badges: [...makeScenesGate().badges, CODE_BLOCKER],
        blocking: ['b2: label_on_wrong_element', 'b3: text_too_small_on_screen'],
        fix: { beatIds: ['b2', 'b3'], reason: null },
        overrideRefusal: refusal,
      }),
      [`POST ${G3_URL}`]: () => decided({ run: { status: 'running', step: 'repair' } }),
    });
    const wrapper = await mountScenes();

    const rows = wrapper.findAll('[data-testid="beat-verdict"]');
    expect(rows.map((r) => r.attributes('data-beat-id'))).toEqual(['b2', 'b3']);
    expect(rows.map((r) => r.get('[data-testid="verdict-sentence"]').text())).toEqual([
      'Beat b2: The tag sits on the wrong card.',
      'Beat b3: The smallest label reads at 14 px, under the 18 px a viewer can read.',
    ]);
    // No code, owner or path in the sentences; the advisory badges are not listed here at all.
    const sentences = rows.map((r) => r.get('[data-testid="verdict-sentence"]').text()).join(' ');
    expect(sentences).not.toContain('label_on_wrong_element');
    expect(sentences).not.toContain('generator');
    expect(sentences).not.toContain('$.');
    expect(sentences).not.toContain('focus_colour_off_focus');
    // They replace G3's blocking band, which named the code.
    expect(wrapper.find('[data-testid="gate-blocking"]').exists()).toBe(false);

    // Accept anyway is offered on the review finding only, and is refused while a check blocks.
    expect(rows[0]!.find('[data-testid="verdict-accept"]').exists()).toBe(true);
    expect(rows[1]!.find('[data-testid="verdict-accept"]').exists()).toBe(false);
    expect(rows[0]!.get('[data-testid="verdict-accept"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="verdict-accept-refusal"]').text()).toBe(refusal);

    // The codes, owners and the Curator's own fix stay, folded under the sentence.
    const folded = rows[0]!.get('[data-testid="verdict-detail"]');
    expect(folded.get('[data-testid="curator-badge"]').attributes('data-code')).toBe(
      'label_on_wrong_element',
    );
    expect(folded.get('[data-testid="badge-fix"]').text()).toContain('Pin it to the worker card.');

    // Fix again is the gate's own automatic fix.
    await rows[0]!.get('[data-testid="verdict-fix"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${G3_URL}`)).toEqual([{ action: 'fix', subjectId: 9 }]);
  });

  it('says why Fix again would do nothing instead of spending a round on it', async () => {
    g3Api({
      [`GET ${G3_URL}`]: makeScenesGate({
        fix: { beatIds: [], reason: 'The one thing blocking this gate cannot be fixed.' },
      }),
    });
    const wrapper = await mountScenes();
    const row = wrapper.get('[data-testid="beat-verdict"]');
    expect(row.get('[data-testid="verdict-fix"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="verdict-fix-reason"]').text()).toBe(
      'The one thing blocking this gate cannot be fixed.',
    );
  });

  it('accepts a judgement anyway with a one-line reason, which approves the gate', async () => {
    const fetchMock = g3Api({
      [`GET ${G3_URL}`]: makeScenesGate({ fix: { beatIds: ['b2'], reason: null } }),
      [`POST ${G3_URL}`]: () => decided({ run: { status: 'running', step: 'draft' } }),
    });
    const wrapper = await mountScenes();
    const row = wrapper.get('[data-testid="beat-verdict"]');
    expect(row.attributes('data-waivable')).toBe('true');
    expect(wrapper.find('[data-testid="verdict-accept-refusal"]').exists()).toBe(false);

    await row.get('[data-testid="verdict-accept"]').trigger('click');
    // The reason is required: nothing is approved until one is typed.
    expect(row.get('[data-testid="verdict-accept-confirm"]').attributes('disabled')).toBeDefined();
    await row.get('[data-testid="verdict-reason"]').setValue('The tag reads fine on the still.');
    await row.get('[data-testid="verdict-accept-confirm"]').trigger('click');
    await flushPromises();

    expect(sent(fetchMock, `POST ${G3_URL}`)).toEqual([
      {
        action: 'approve',
        subjectId: 9,
        override: { reason: 'The tag reads fine on the still.' },
      },
    ]);
    expect(wrapper.get('[data-testid="decision-result"]').text()).toBe(
      'Approved: the run is running at draft.',
    );
  });

  it('shows the script read-only once the run has left the gate', async () => {
    g3Api({ [`GET ${G3_URL}`]: makeScenesGate({ waiting: false, status: 'approved' }) });
    const wrapper = await mountScenes();
    expect(wrapper.find('[data-testid="beat-narration"]').exists()).toBe(false);
    expect(detail(wrapper).get('[data-testid="beat-narration-text"]').text()).toBe(
      'Beat 1 says one thing about the queue.',
    );
    await listed(wrapper, 'b2').trigger('click');
    expect(detail(wrapper).get('[data-testid="beat-tags-text"]').text()).toBe('␣Paris · worker');
  });
});

describe('GateView at G3: missing assets', () => {
  const RESOLVE_URL = `${MISSING_URL}/phrasebook`;
  const resolvedRun = { action: 'approve-draft', run: { status: 'running', step: 'stills' } };
  /** Gate 3 with b2's still at another version (null: being drawn again). */
  const withB2Still = (version: string | null) =>
    makeScenesGate({
      stills: ['b1', 'b2', 'b3'].map((beatId) => ({
        beatId,
        path: `runs/1/stills/${beatId}.png`,
        version: beatId === 'b2' ? version : `key-${beatId}`,
      })),
    });
  const card = (wrapper: VueWrapper) =>
    wrapper.get('[data-testid="missing-asset"][data-asset-id="phrasebook"]');

  it('shows each id with its beats, request, draft variants, sheet and suggestions', async () => {
    g3Api({ [`GET ${MISSING_URL}`]: missingList([makeMissingAsset()]) });
    const wrapper = await mountScenes();
    const item = card(wrapper);
    expect(item.get('[data-testid="missing-asset-beats"]').text()).toContain('b2');
    expect(item.get('[data-testid="missing-asset-request"]').text()).toContain(
      'An open phrasebook.',
    );
    expect(item.get('[data-testid="draft-line"]').attributes('data-state')).toBe('ready');
    const variants = item.findAll('[data-testid="draft-variant"]');
    expect(variants.map((v) => v.attributes('data-variant'))).toEqual(['1', '2', '3']);
    expect(variants[0]!.get('img').attributes('src')).toBe(
      '/api/files/assets/drafts/phrasebook/r1-v1.svg',
    );
    expect(variants[1]!.text()).toContain('Too busy.');
    expect(item.findAll('[data-testid="approve-variant"]').map((b) => b.text())).toEqual([
      'Approve v1',
    ]);
    expect(item.get('[data-testid="draft-sheet"]').attributes('src')).toBe(
      '/api/files/assets/drafts/phrasebook/sheet-1.png',
    );
    expect(
      item.findAll('[data-testid="swap-suggestion"]').map((b) => b.attributes('data-asset-id')),
    ).toEqual(['book', 'globe']);

    // A beat named on the card opens it.
    await item.get('[data-testid="missing-asset-beats"] button').trigger('click');
    expect(detail(wrapper).attributes('data-beat-id')).toBe('b2');
  });

  it('approving a variant follows the stills as they are drawn again', async () => {
    const fetchMock = g3Api({
      [`GET ${MISSING_URL}`]: inTurn(missingList([makeMissingAsset()]), missingList([])),
      [`GET ${G3_URL}`]: inTurn(makeScenesGate(), withB2Still(null), withB2Still('key-b2-new')),
      [`POST ${RESOLVE_URL}`]: { ...resolvedRun, refreshed: [1] },
    });
    const wrapper = await mountScenes();
    await card(wrapper).get('[data-testid="approve-variant"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${RESOLVE_URL}`)).toEqual([
      { action: 'approve-draft', variant: 1 },
    ]);
    // The id is approved: no card any more, a line following b2's still instead.
    expect(wrapper.find('[data-testid="missing-asset"]').exists()).toBe(false);
    const resolved = () => wrapper.get('[data-testid="resolved-asset"]');
    expect(resolved().text()).toContain('phrasebook: variant 1 approved into the library.');
    expect(resolved().get('[data-testid="redraw-beat"]').attributes('data-redrawn')).toBe('false');
    expect(listed(wrapper, 'b2').get('img').attributes('src')).toBe(
      '/api/files/runs/1/stills/b2.png?v=9',
    );

    // The stills job's events reload the gate: b2's still has a new version, the others not.
    FakeEventSource.instances.find((s) => s.url.includes('videoId=1'))!.open();
    await vi.waitFor(() => expect(resolved().attributes('data-done')).toBe('true'));
    expect(resolved().text()).toContain('Stills drawn again: b2.');
    expect(listed(wrapper, 'b2').get('img').attributes('src')).toBe(
      '/api/files/runs/1/stills/b2.png?v=key-b2-new',
    );
    expect(listed(wrapper, 'b1').get('img').attributes('src')).toBe(
      '/api/files/runs/1/stills/b1.png?v=key-b1',
    );
  });

  it('swaps to a suggestion or to any approved asset found by words', async () => {
    const fetchMock = g3Api({
      [`GET ${MISSING_URL}`]: missingList([makeMissingAsset()]),
      [`POST ${RESOLVE_URL}`]: { ...resolvedRun, action: 'swap', refreshed: [] },
      'GET /api/assets?status=approved&q=open+book': {
        items: [
          {
            id: 'book_open',
            name: 'Book open',
            family: 'object',
            status: 'approved',
            state: 'approved',
            tags: [],
            aliases: [],
            description: null,
            licence: 'ISC',
            source: 'lucide',
            svgPath: 'assets/book_open.svg',
          },
        ],
      },
    });
    const wrapper = await mountScenes();
    await card(wrapper)
      .get('[data-testid="swap-suggestion"][data-asset-id="globe"]')
      .trigger('click');
    await flushPromises();
    await card(wrapper).get('[data-testid="swap-other"]').trigger('click');
    await card(wrapper).get('[data-testid="asset-search"]').setValue('open book');
    await vi.waitFor(() =>
      expect(card(wrapper).find('[data-testid="asset-search-result"]').exists()).toBe(true),
    );
    await card(wrapper).get('[data-testid="asset-search-result"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${RESOLVE_URL}`)).toEqual([
      { action: 'swap', to: 'globe' },
      { action: 'swap', to: 'book_open' },
    ]);
  });

  it('skips with a note; a 409 is shown on the card', async () => {
    const fetchMock = g3Api({
      [`GET ${MISSING_URL}`]: missingList([makeMissingAsset()]),
      [`POST ${RESOLVE_URL}`]: inTurn({
        ...resolvedRun,
        action: 'skip',
        run: { status: 'awaiting_review', step: 'gate_scenes' },
        refreshed: [],
      }),
    });
    const wrapper = await mountScenes();
    await card(wrapper).get('[data-testid="skip-note"]').setValue(' Later. ');
    await card(wrapper).get('[data-testid="skip-asset"]').trigger('click');
    await flushPromises();
    expect(sent(fetchMock, `POST ${RESOLVE_URL}`)).toEqual([{ action: 'skip', note: 'Later.' }]);
    expect(wrapper.get('[data-testid="resolved-asset"]').text()).toMatch(/^phrasebook: skipped/);
    // Still missing: the card stays for a later decision.
    expect(wrapper.find('[data-testid="missing-asset"]').exists()).toBe(true);

    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json(
          {
            error: {
              code: 'conflict',
              message: 'Run 1 is not waiting at the scenes or draft gate.',
            },
          },
          { status: 409 },
        ),
      ),
    );
    await card(wrapper).get('[data-testid="skip-asset"]').trigger('click');
    await flushPromises();
    expect(card(wrapper).get('[data-testid="missing-asset-error"]').text()).toContain(
      'not waiting at the scenes or draft gate',
    );
  });

  it('nothing missing: no panel', async () => {
    g3Api();
    const wrapper = await mountScenes();
    expect(wrapper.find('[data-testid="missing-assets"]').exists()).toBe(false);
  });
});
