import {
  USAGE_KINDS,
  type AssetDetailDto,
  type BacklogGroupDto,
  type BacklogItemDto,
  type ReferenceDetailDto,
  type ReferenceRecord,
  type ReferenceSummaryDto,
  type MemoryRuleDto,
  type UsageSummary,
  type UsageVideo,
  specFromPlan,
  VideoSpecShapeSchema,
  resolveRunSettings,
  SettingsSchema,
  type EventDto,
  type DirectorPlan,
  type ExportDto,
  type ExportMetadataDto,
  type GateDto,
  type MissingAssetDto,
  type ResearchNotes,
  type ResearchSourceStat,
  type EventPayload,
  type EventType,
  type RunDetailDto,
  type RunDto,
  type TimelineStep,
  type VideoSpec,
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
    exportId: null,
    settings: {
      autoApprove: { research: false, beat_sheet: false, scenes: false, draft: false },
    },
    lastError: null,
    beatIds: [],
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
    editRepair: [],
    ...overrides,
  };
}

const chunk = (source: number, n: number) => `source-${source}#chunk-${n}`;

/** Research notes on an invented job queue: two sources, a disagreement on two numbers. */
export function makeResearchNotes(): ResearchNotes {
  return {
    mechanism: {
      summary: 'An invented queue hands the oldest job to the next free worker.',
      sourceChunkIds: [chunk(1, 1)],
      steps: [{ text: 'A worker takes the oldest job.', sourceChunkIds: [chunk(1, 2)] }],
    },
    plainSummary: 'Jobs wait their turn.',
    analogies: [{ analogy: 'A deli ticket', matches: 'First come.', breaksDown: 'No retries.' }],
    glossary: [
      {
        term: 'Visibility timeout',
        plainMeaning: 'How long a job hides.',
        sourceChunkIds: [chunk(1, 1)],
      },
    ],
    facts: [
      {
        id: 'fact-1',
        statement: 'Workers poll the queue.',
        sourceChunkIds: [chunk(1, 2)],
        confidence: 'high',
        angle: 'serves',
      },
      {
        id: 'fact-2',
        statement: 'A stuck job comes back after its timeout.',
        sourceChunkIds: [chunk(2, 1)],
        confidence: 'medium',
        angle: 'off',
      },
    ],
    numbers: [
      {
        id: 'num-1',
        value: '30',
        unit: 's',
        context: 'Default visibility timeout',
        sourceChunkId: chunk(1, 1),
        angle: 'serves',
      },
      {
        id: 'num-2',
        value: '90',
        unit: 's',
        context: 'Timeout after the incident',
        sourceChunkId: chunk(2, 1),
        angle: 'serves',
      },
    ],
    tradeOffs: [],
    rejectedAlternatives: [],
    misconceptions: [],
    failureModes: [],
    hooks: [
      { situation: 'A job ran twice.', sourceChunkIds: [chunk(2, 1)] },
      { situation: 'A queue backs up.', sourceChunkIds: [chunk(1, 1)] },
    ],
    openQuestions: [
      {
        question: 'What should the timeout be: the default or the incident fix?',
        reason: 'disagreement',
        sourceChunkIds: [chunk(1, 1), chunk(2, 1)],
        angle: 'serves',
        numberIds: ['num-1', 'num-2'],
      },
    ],
  };
}

export function makeSourceStat(
  sourceId: number,
  overrides: Partial<ResearchSourceStat> = {},
): ResearchSourceStat {
  return {
    sourceId,
    kind: 'url',
    origin: `https://queue.example.com/${sourceId}`,
    title: `Queue notes ${sourceId}`,
    titleDerived: false,
    status: 'extracted',
    error: null,
    errorCode: null,
    extractedAt: '2026-11-17T09:30:00.000Z',
    read: {
      chars: 4200,
      chunks: 4,
      sentChunks: 4,
      substantiveChars: 3900,
      thin: [],
      pointsAtImage: false,
      omittedChunks: [],
      textPath: `topics/1/sources/${sourceId}/${'a'.repeat(64)}.txt`,
    },
    ...overrides,
  };
}

/** Gate 1 waiting on the disagreement in `makeResearchNotes`, subject step `subjectId`. */
export function makeResearchGate(overrides: Partial<GateDto> = {}, subjectId = 3): GateDto {
  const notes = makeResearchNotes();
  const blocking = {
    path: '$.openQuestions[0]',
    code: 'sources_disagree',
    message:
      'The sources disagree: what should the timeout be? It involves num-1 = 30, num-2 = 90.',
  };
  return {
    runId: 1,
    gate: 'research',
    status: 'pending',
    decidedBy: null,
    carriedFrom: null,
    notes: null,
    decidedAt: null,
    waiting: true,
    fix: null,
    overrideRefusal: null,
    subject: { kind: 'step', id: subjectId, version: subjectId },
    content: {
      gate: 'research',
      notes,
      sources: [
        makeSourceStat(1),
        makeSourceStat(2, {
          kind: 'text',
          origin: 'Incident write-up',
          title: 'Incident write-up',
          read: {
            ...makeSourceStat(2).read!,
            chars: 900,
            substantiveChars: 600,
            sentChunks: 2,
            thin: ['short'],
            omittedChunks: [
              { id: chunk(2, 3), tokens: 310 },
              { id: chunk(2, 4), tokens: 200 },
            ],
          },
        }),
      ],
      citedChunks: [
        { id: chunk(1, 1), sourceId: 1, text: 'The default visibility timeout is 30 s.' },
        {
          id: chunk(1, 2),
          sourceId: 1,
          text: 'Jobs wait in arrival order.\nWorkers poll the queue for the oldest job. Nothing else changes.',
        },
        { id: chunk(2, 1), sourceId: 2, text: 'After the incident we set the timeout to 90 s.' },
      ],
    },
    checks: [],
    badges: [],
    blocking: [`${blocking.code} at ${blocking.path}: ${blocking.message}`],
    blockingIssues: [blocking],
    warnings: [
      { path: '$', code: 'sources_many', message: 'Six sources share one budget.' },
      {
        path: '$.openQuestions[0]',
        code: 'angle_not_covered',
        message: 'The angle needs a number the sources lack.',
      },
    ],
    regenerated: null,
    stills: [],
    draftPath: null,
    cost: { totalUsd: 0.012, byRole: [{ role: 'researcher', costUsd: 0.012, calls: 1 }] },
    ...overrides,
  };
}

const planBeat = (id: string, chapterId: string, targetSec: number, extra: object = {}) => ({
  id,
  chapterId,
  intent: `The viewer sees step ${id} of the invented queue.`,
  targetSec,
  factIds: [],
  continuesPrevious: false,
  suggestedPatternIds: [],
  exampleNumbers: false,
  exampleValues: [],
  newTerms: [],
  ...extra,
});

/** A beat sheet: two chapters, four beats, a planted question b1 → b3, two backlog requests. */
export function makeBeatSheetPlan(): DirectorPlan {
  return {
    meta: {
      title: 'How an invented queue hands out jobs',
      topicClass: 'internals',
      format: 'full',
      targetLengthSec: 60,
    },
    story: {
      devices: ['planted_question', 'failure_before_fix'],
      hook: { kind: 'problem' },
      runningExample: 'One upload waits for a free worker.',
      chapters: [
        { id: 'ch1', title: 'The wait', question: 'Why does a job wait?' },
        { id: 'ch2', title: 'The hand-off' },
      ],
      beats: [
        planBeat('b1', 'ch1', 15, { device: 'planted_question', hookNumberIds: ['num-1'] }),
        planBeat('b2', 'ch1', 15, { suggestedPatternIds: ['request_flow'], factIds: ['fact-2'] }),
        planBeat('b3', 'ch2', 15, { continuesPrevious: true, exampleValues: ['job-42'] }),
        planBeat('b4', 'ch2', 15, { layoutMode: 'pipeline' }),
      ],
      plantedQuestion: { text: 'Who gets the job first?', beatId: 'b1', payoffBeatId: 'b3' },
      ending: {
        kind: 'spec_card_ending',
        cta: 'Follow for the next one',
        specCard: { lines: ['One queue', 'Oldest first', 'Timeout returns'] },
      },
      missingPrimitiveRequests: [
        {
          name: 'conveyor_belt',
          description: 'Jobs moving on a belt.',
          fallbackUsed: 'request_flow',
        },
        {
          name: 'ticket_roll',
          description: 'A roll of numbered tickets.',
          fallbackUsed: 'stat_card',
        },
      ],
    },
  };
}

/** Gate 2 waiting on `makeBeatSheetPlan`, subject step `subjectId`: two advisory findings. */
export function makeBeatSheetGate(overrides: Partial<GateDto> = {}, subjectId = 5): GateDto {
  return {
    ...makeResearchGate({}, subjectId),
    gate: 'beat_sheet',
    content: { gate: 'beat_sheet', plan: makeBeatSheetPlan() },
    blocking: [],
    blockingIssues: [],
    warnings: [
      {
        path: '$.story.beats[1].factIds',
        code: 'off_angle',
        message: 'Every research id this beat cites is off the angle.',
      },
      { path: '$.meta.title', code: 'topic_similar', message: 'Close to an earlier topic.' },
    ],
    cost: { totalUsd: 0.03, byRole: [{ role: 'director', costUsd: 0.018, calls: 1 }] },
    ...overrides,
  };
}

/** `makeBeatSheetPlan` as a timed-less spec with a script and boards: what G3 reviews. */
export function makeScenesSpec(): VideoSpec {
  const plan = makeBeatSheetPlan();
  const spec = specFromPlan(plan, { id: 'queue-video', series: 'system-design', seriesNumber: 3 });
  const ids = plan.story.beats.map((b) => b.id);
  return VideoSpecShapeSchema.parse({
    ...spec,
    script: ids.map((beatId, i) => ({
      beatId,
      narration: `Beat ${i + 1} says one thing about the queue.`,
      ...(i === 0 ? { headline: { text: 'A queue = a waiting line', semantic: 'concept' } } : {}),
      tags: i === 1 ? [' Paris', 'worker'] : [],
      statCards: i === 1 ? [{ value: '30 s', label: 'job timeout', sourceRef: 'num-1' }] : [],
      ...(i === 1 ? { source: 'Invented queue docs' } : {}),
    })),
    scenes: ids.map((beatId) => ({ beatId, kind: 'board' })),
  });
}

/**
 * Gate 3 waiting on `makeScenesSpec` (spec v4, id `subjectId`): stills for b1-b3, a blocking
 * review badge on b2 with its evidence and fix, an advisory code badge on b2 and one on the video.
 */
export function makeScenesGate(overrides: Partial<GateDto> = {}, subjectId = 9): GateDto {
  return {
    ...makeResearchGate({}, subjectId),
    gate: 'scenes',
    subject: { kind: 'spec_version', id: subjectId, version: 4 },
    content: { gate: 'scenes', spec: makeScenesSpec() },
    checks: [],
    blocking: ['b2: label_on_wrong_element'],
    blockingIssues: [],
    warnings: [],
    badges: [
      {
        beatId: 'b2',
        source: 'review',
        code: 'label_on_wrong_element',
        severity: 'blocking',
        owner: 'generator',
        message: 'The tag sits on the wrong card. Fix: Pin it to the worker card.',
        needsPlanChange: false,
        evidence: [
          { kind: 'label', elementId: 'tag-1', quote: 'worker' },
          { kind: 'narration', quote: 'one thing about the queue' },
        ],
        fix: 'Pin it to the worker card.',
      },
      {
        beatId: 'b2',
        source: 'code',
        code: 'focus_colour_off_focus',
        severity: 'advisory',
        owner: 'generator',
        message: 'A focus-coloured card is dimmed the whole beat.',
        needsPlanChange: false,
      },
      {
        beatId: null,
        source: 'code',
        code: 'video_over_target',
        severity: 'advisory',
        owner: 'director',
        message: 'The video runs 12% over its target.',
        needsPlanChange: true,
      },
    ],
    stills: ['b1', 'b2', 'b3'].map((beatId) => ({
      beatId,
      path: `runs/1/stills/${beatId}.png`,
      version: `key-${beatId}`,
    })),
    cost: { totalUsd: 0.2, byRole: [{ role: 'curator', costUsd: 0.05, calls: 2 }] },
    ...overrides,
  };
}

/** `makeScenesSpec` timed: b1-b4 at 0, 10, 25 and 40 s (a 1 s gap after b2), ending at 60 s. */
export function makeDraftSpec(): VideoSpec {
  const spec = makeScenesSpec();
  const spans: [string, number, number][] = [
    ['b1', 0, 9.5],
    ['b2', 10, 24],
    ['b3', 25, 39],
    ['b4', 40, 59],
  ];
  return VideoSpecShapeSchema.parse({
    ...spec,
    timing: {
      audioFile: 'runs/1/audio/narration-abc.wav',
      beats: spans.map(([beatId, startSec, endSec]) => ({ beatId, startSec, endSec, words: [] })),
      endSec: 60,
    },
  });
}

/**
 * Gate 4 waiting on `makeDraftSpec` (spec v6, id `subjectId`) with its draft and a still per
 * beat; the final is refused for an unknown asset on b3's board and a missing logo.
 */
export function makeDraftGate(overrides: Partial<GateDto> = {}, subjectId = 12): GateDto {
  return {
    ...makeScenesGate({}, subjectId),
    gate: 'draft',
    subject: { kind: 'spec_version', id: subjectId, version: 6 },
    content: { gate: 'draft', spec: makeDraftSpec() },
    blocking: [
      '$.scenes[2].elements[0].props.asset [unknown_asset] Unknown asset "rare_glyph".',
      'Missing logo logo_acme ("Acme").',
    ],
    badges: [],
    stills: ['b1', 'b2', 'b3', 'b4'].map((beatId) => ({
      beatId,
      path: `runs/1/stills/${beatId}.png`,
      version: `key-${beatId}`,
    })),
    draftPath: 'runs/1/draft.mp4',
    ...overrides,
  };
}

/** An export's metadata as the final writes it (invented cache topic). */
export function makeExportMetadata(overrides: Partial<ExportMetadataDto> = {}): ExportMetadataDto {
  return {
    status: 'ready',
    titles: ['How an example cache works', 'Why a cache answers fast', 'Keep hot keys close'],
    chosenTitle: 0,
    description: 'What a cache keeps close and why.\nSources: Example cache notes',
    hashtags: ['#cache', '#systemdesign', '#shorts'],
    error: null,
    specVersionId: 7,
    updatedAt: '2026-11-18T11:01:00.000Z',
    ...overrides,
  };
}

/** An export of run 1 (the invented cache topic), poster included. */
export function makeExport(overrides: Partial<ExportDto> = {}): ExportDto {
  return {
    id: 5,
    runId: 1,
    videoRunId: 1,
    part: null,
    topicTitle: 'How an example cache works',
    series: { name: 'System Design', label: 'SYSTEM DESIGN', accentColour: '#4FC3F7' },
    title: 'How an example cache answers in a millisecond',
    durationSec: 64.5,
    costUsd: 0.3512,
    mp4Path: 'exports/1/how-an-example-cache-works.mp4',
    srtPath: 'exports/1/how-an-example-cache-works.srt',
    thumbnailPath: 'exports/1/how-an-example-cache-works.png',
    metadata: null,
    createdAt: '2026-11-18T11:00:00.000Z',
    ...overrides,
  };
}

/**
 * A missing id on b2 with the Generator's request, a ready draft (variant 1 passed, 2 and 3
 * refused) and two approved suggestions.
 */
export function makeMissingAsset(overrides: Partial<MissingAssetDto> = {}): MissingAssetDto {
  return {
    id: 'phrasebook',
    uses: [{ beatId: 'b2', path: '$.scenes[1].elements[0].props.icon' }],
    beatIds: ['b2'],
    request: { description: 'An open phrasebook.', family: 'object', closest: 'globe' },
    draft: {
      status: 'draft',
      state: 'ready',
      approvable: [1],
      sheetPath: 'assets/drafts/phrasebook/sheet-1.png',
      variants: [
        {
          number: 1,
          round: 1,
          concept: 'A book with a speech mark',
          svgPath: 'assets/drafts/phrasebook/r1-v1.svg',
          problems: [],
        },
        { number: 2, round: 1, concept: 'Two pages', svgPath: null, problems: ['Too busy.'] },
        { number: 3, round: 1, concept: 'A globe', svgPath: null, problems: ['Repeats globe.'] },
      ],
      error: null,
    },
    suggestions: [
      { id: 'book', score: 7.2, name: 'Book', svgPath: 'assets/book.svg' },
      { id: 'globe', score: 5.1, name: 'Globe', svgPath: 'assets/globe.svg' },
    ],
    ...overrides,
  };
}

/** An approved library asset (an example id, seeded from Lucide), no draft history. */
export function makeAssetDetail(overrides: Partial<AssetDetailDto> = {}): AssetDetailDto {
  return {
    id: 'example-draft',
    name: 'Example draft',
    family: 'object',
    status: 'approved',
    state: 'approved',
    tags: ['example'],
    aliases: [],
    description: null,
    licence: 'ISC',
    source: 'lucide@0.1.0:example',
    svgPath: 'assets/example-draft.svg',
    variants: [],
    notes: [],
    error: null,
    approvedVariant: null,
    sheetPath: null,
    requests: [],
    costUsd: 0,
    jobId: null,
    ...overrides,
  };
}

/** A style rule (active, added by hand unless overridden). */
export function makeRule(overrides: Partial<MemoryRuleDto> = {}): MemoryRuleDto {
  return {
    id: 1,
    scope: 'scriptwriter',
    text: 'Name the example before its numbers.',
    status: 'active',
    note: null,
    reason: null,
    sourceRunId: null,
    sourceGate: null,
    sourceEventId: null,
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:00:00.000Z',
    ...overrides,
  };
}

/** One exported video's structure in the usage history. */
export function makeUsageVideo(overrides: Partial<UsageVideo> = {}): UsageVideo {
  return {
    videoRunId: 1,
    runIds: [1],
    title: 'How an example cache works',
    exportedAt: '2026-11-18T11:00:00.000Z',
    hooks: ['problem/seen_this_bug'],
    endings: ['spec_card_ending'],
    sequences: [],
    ...overrides,
  };
}

/** A usage summary over these videos, with these counts (every other kind empty). */
export function makeUsage(
  videos: UsageVideo[],
  counts: Partial<UsageSummary['counts']> = {},
): UsageSummary {
  const empty = Object.fromEntries(
    USAGE_KINDS.map((k): [string, UsageSummary['counts'][typeof k]] => [k, []]),
  ) as UsageSummary['counts'];
  return { videos, counts: { ...empty, ...counts } };
}

/** An invented reference record: four beats, one buildable missing item. */
export function makeReferenceRecord(overrides: Partial<ReferenceRecord> = {}): ReferenceRecord {
  return {
    title: 'How an example queue drains under load',
    series: ['system-design'],
    topicClass: 'internals',
    format: 'full',
    hook: { kind: 'problem', device: 'seen_this_bug', shape: 'A queue that never empties.' },
    arc: 'hook → cause → fix → payoff',
    videoDevices: [],
    beats: [
      {
        role: 'hook',
        summary: 'A queue keeps growing.',
        devices: ['seen_this_bug'],
        patterns: [],
        primitives: [],
        continuesPrevious: false,
      },
      {
        role: 'setup',
        summary: 'Producers outpace one consumer.',
        devices: [],
        patterns: [],
        primitives: ['node_card'],
        layoutMode: 'pipeline',
        continuesPrevious: false,
      },
      {
        role: 'step',
        summary: 'A second consumer splits the work.',
        devices: [],
        patterns: [],
        primitives: [],
        continuesPrevious: true,
      },
      {
        role: 'payoff',
        summary: 'The queue drains.',
        devices: [],
        patterns: [],
        primitives: [],
        continuesPrevious: false,
      },
    ],
    metaphorWorld: null,
    chapters: [],
    pacing: ['Short beats.'],
    unmapped: [
      {
        kind: 'primitive',
        name: 'example_gauge',
        description: 'A gauge that fills.',
        buildable: 'yes',
        closest: 'counter',
      },
    ],
    namesToAvoid: [{ kind: 'brand', text: 'Example Co' }],
    ...overrides,
  };
}

export function makeReferenceSummary(
  overrides: Partial<ReferenceSummaryDto> = {},
): ReferenceSummaryDto {
  return {
    id: 1,
    slug: 'example-queue',
    title: 'How an example queue drains under load',
    origin: 'seed',
    status: 'ready',
    topicClass: 'internals',
    devices: ['seen_this_bug'],
    error: null,
    attachments: 0,
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:00:00.000Z',
    ...overrides,
  };
}

export function makeReferenceDetail(
  overrides: Partial<ReferenceDetailDto> = {},
): ReferenceDetailDto {
  return {
    ...makeReferenceSummary(),
    breakdown: '# An example breakdown',
    record: makeReferenceRecord(),
    attachmentFiles: [],
    backlog: [],
    ...overrides,
  };
}

/** A backlog request asked for by a run (unless overridden). */
export function makeBacklogItem(overrides: Partial<BacklogItemDto> = {}): BacklogItemDto {
  return {
    id: 1,
    name: 'example_gauge',
    description: 'A gauge that fills.',
    status: 'open',
    createdAt: '2026-11-18T10:00:00.000Z',
    requester: { kind: 'run', runId: 4, videoRunId: 4, title: 'How an example cache works' },
    ...overrides,
  };
}

export function makeBacklogGroup(overrides: Partial<BacklogGroupDto> = {}): BacklogGroupDto {
  return {
    key: 'example_gauge',
    names: ['example_gauge'],
    status: 'open',
    openRequests: 0,
    requests: 1,
    videos: 1,
    references: 0,
    items: [makeBacklogItem()],
    ...overrides,
  };
}

/** The default data folder as `GET /api/worker` and `GET /api/settings` name it. */
export const MAIN_DATA_DIR = { default: true, name: 'data', label: null } as const;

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
    dataDir: MAIN_DATA_DIR,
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
