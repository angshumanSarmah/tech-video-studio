import {
  resolveRunSettings,
  SettingsSchema,
  type EventDto,
  type EventPayload,
  type EventType,
  type RunDetailDto,
  type RunDto,
  type TimelineStep,
  type WorkerStatusDto,
} from '@explainer-studio/shared';
import { vi } from 'vitest';

/** Test-only helpers for web specs. Not imported by the app. */

type Listener = (event: Event) => void;

/** In-memory `EventSource`. Install with `vi.stubGlobal('EventSource', FakeEventSource)`. */
export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static latest(): FakeEventSource {
    const source = FakeEventSource.instances.at(-1);
    if (!source) throw new Error('No EventSource was opened');
    return source;
  }

  readyState = 0;
  private readonly listeners = new Map<string, Listener[]>();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = 2;
  }

  get closed(): boolean {
    return this.readyState === 2;
  }

  open(): void {
    this.readyState = 1;
    this.dispatch(new Event('open'));
  }

  /** Delivers a server event the way `streamTail` writes it (named after its type). */
  emit(event: EventDto): void {
    this.emitRaw(event.type, JSON.stringify(event), String(event.id));
  }

  emitRaw(type: string, data: string, lastEventId = ''): void {
    this.dispatch(new MessageEvent(type, { data, lastEventId }));
  }

  /** `readyState` 0 = the browser will retry, 2 = gave up (e.g. a 404). */
  fail(readyState: 0 | 2): void {
    this.readyState = readyState;
    this.dispatch(new Event('error'));
  }

  private dispatch(event: Event): void {
    if (this.readyState === 2 && event.type !== 'error') return;
    for (const listener of this.listeners.get(event.type) ?? []) listener(event);
  }
}

export function installFakeEventSource(): void {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
}

let nextEventId = 1;

export function makeEvent<T extends EventType>(
  type: T,
  payload: EventPayload<T>,
  owner: { runId?: number; jobId?: number } = {},
): EventDto {
  return {
    id: nextEventId++,
    runId: owner.runId ?? null,
    jobId: owner.jobId ?? null,
    createdAt: new Date().toISOString(),
    type,
    payload,
  } as EventDto;
}

export function makeRun(overrides: Partial<RunDto> = {}): RunDto {
  return {
    id: 1,
    topicId: 1,
    topicTitle: 'How an example cache works',
    seriesId: 1,
    series: { name: 'System Design', label: 'SYSTEM DESIGN', accentColour: '#4FC3F7' },
    status: 'queued',
    currentStage: null,
    pipelineStep: 'ingest',
    waitingGate: null,
    parentRunId: null,
    part: null,
    costUsd: 0,
    settings: {
      autoApprove: { research: false, beat_sheet: false, scenes: false, draft: false },
    },
    lastError: null,
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:00:00.000Z',
    ...overrides,
  };
}

/** A timeline step with one finished visit (or the given ones). */
export function makeStep(
  step: TimelineStep['step'],
  overrides: Partial<TimelineStep> & { status?: TimelineStep['attempts'][number]['status'] } = {},
): TimelineStep {
  const { status = 'done', ...rest } = overrides;
  return {
    step,
    kind: step.startsWith('gate_') ? 'gate' : 'job',
    attempts: [
      {
        enteredAt: '2026-11-18T10:00:00.000Z',
        startedAt: '2026-11-18T10:00:01.000Z',
        endedAt: status === 'done' ? '2026-11-18T10:00:13.000Z' : null,
        status,
        jobId: step.startsWith('gate_') ? null : 7,
        error: null,
      },
    ],
    current: false,
    stale: false,
    ...rest,
  };
}

/** A run page snapshot: the run, default settings, no steps yet. */
export function makeRunDetail(overrides: Partial<RunDetailDto> = {}): RunDetailDto {
  const run = makeRun(overrides);
  return {
    ...run,
    lastEventId: 1,
    resolvedSettings: resolveRunSettings(run.settings, SettingsSchema.parse({})),
    timeline: [],
    upcoming: [],
    cost: {
      totalUsd: run.costUsd,
      byRole: [],
      video: { capRunId: run.id, spentUsd: run.costUsd, capUsd: 0.75 },
    },
    parts: [],
    sources: [],
    rerun: [],
    ...overrides,
  };
}

export function makeWorker(overrides: Partial<WorkerStatusDto> = {}): WorkerStatusDto {
  return {
    state: 'running',
    holder: {
      kind: 'worker',
      llmMode: 'live',
      pid: 4242,
      host: 'studio-host',
      acquiredAt: '2026-11-18T10:00:00.000Z',
      heartbeatAt: '2026-11-18T10:00:05.000Z',
    },
    description: 'the worker (pnpm dev or start), pid 4242 on studio-host',
    queuedJobs: 0,
    ...overrides,
  };
}

/**
 * Stubs `fetch` with responses keyed by `"<METHOD> <path>"`. A plain value is sent as 200 JSON;
 * pass a function for any other response. Unknown requests get a 404.
 */
export function stubFetch(routes: Record<string, unknown>) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${requestPath(input)}`;
    const route = routes[key];
    if (route === undefined) return Promise.resolve(new Response(null, { status: 404 }));
    return Promise.resolve(
      typeof route === 'function' ? (route as () => Response)() : Response.json(route),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function requestPath(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.pathname + input.search : input.url;
}
