import type { CuratorReport } from '@explainer-studio/shared';
import { describe, expect, it } from 'vitest';
import type { ClarityFacts, RunFacts, VideoFacts } from './facts.ts';
import { batchTotals, humanStops, issueCodes, videoMetrics } from './metrics.ts';

const AUTO = { research: true, beat_sheet: true, scenes: true, draft: true };

function run(over: Partial<RunFacts> = {}): RunFacts {
  return {
    id: 1,
    partIndex: null,
    status: 'done',
    pipelineStep: 'done',
    lastError: null,
    createdAtMs: 0,
    autoApprove: AUTO,
    runStatus: [],
    gates: [],
    warnings: [],
    jobs: [],
    calls: [],
    curate: [],
    generate: [],
    repairs: [],
    fallbacks: [],
    gateWarningCodes: [],
    waiting: null,
    targetSec: 60,
    rangeSec: { min: 45, max: 150 },
    exportSec: 66,
    beats: [],
    probes: null,
    probeGap: null,
    clarity: null,
    clarityGap: null,
    ...over,
  };
}

function clarityFacts(over: Partial<ClarityFacts> = {}): ClarityFacts {
  return {
    level: 'beginner',
    termLimit: 4,
    termsIntroduced: ['token bucket'],
    termsNotDeclared: [],
    endingCardTerms: [],
    tagsNotSpoken: [],
    exampleNumberBeats: [],
    boards: 3,
    boardsShowingExample: 1,
    exampleSource: 'mentionsExample',
    ...over,
  };
}

function video(runs: RunFacts[], over: Partial<VideoFacts> = {}): VideoFacts {
  return {
    index: 1,
    title: 'How an example works',
    series: 'System Design',
    rootRunId: runs[0]!.id,
    runs,
    runlessCalls: [],
    wallMs: 120_000,
    ...over,
  };
}

/** Only the fields the metrics read; the rest of the report does not matter here. */
function report(over: Partial<CuratorReport>): CuratorReport {
  return {
    codeIssues: [],
    review: null,
    rounds: [],
    stop: 'clean',
    ...over,
  } as unknown as CuratorReport;
}

describe('issueCodes', () => {
  it('reads the codes of an invalid-output error, advisory ones apart', () => {
    expect(issueCodes('Invalid output: 3 issue(s) [a_code, ~soft_code, b_code]')).toEqual({
      hard: ['a_code', 'b_code'],
      soft: ['soft_code'],
    });
    expect(issueCodes('HTTP 503')).toEqual({ hard: [], soft: [] });
    expect(issueCodes(null)).toEqual({ hard: [], soft: [] });
  });
});

describe('humanStops', () => {
  it('counts a gate the run waited at, with what blocked it', () => {
    const stops = humanStops(
      run({
        status: 'awaiting_review',
        pipelineStep: 'gate_research',
        gates: [
          {
            gate: 'research',
            status: 'pending',
            decidedBy: null,
            blocking: ['sources_disagree at $.openQuestions[0]: …'],
            action: null,
            atMs: 10,
          },
        ],
        runStatus: [
          { step: 'gate_research', status: 'running', atMs: 9 },
          { step: 'gate_research', status: 'awaiting_review', atMs: 10 },
        ],
      }),
    );
    expect(stops).toEqual([
      {
        kind: 'gate',
        runId: 1,
        step: 'gate_research',
        reasons: ['sources_disagree at $.openQuestions[0]: …'],
      },
    ]);
  });

  it('says when a gate waited because auto-approve was off', () => {
    const stops = humanStops(
      run({
        autoApprove: { ...AUTO, scenes: false },
        runStatus: [{ step: 'gate_scenes', status: 'awaiting_review', atMs: 5 }],
      }),
    );
    expect(stops[0]?.reasons).toEqual(['auto-approve off for this gate']);
  });

  it('counts a pause at the cap and a failure', () => {
    const stops = humanStops(
      run({
        status: 'failed',
        pipelineStep: 'direct',
        lastError: 'LLM output invalid',
        runStatus: [{ step: 'direct', status: 'paused', atMs: 3 }],
      }),
    );
    expect(stops.map((s) => s.kind)).toEqual(['pause', 'failure']);
    expect(stops[1]?.reasons).toEqual(['LLM output invalid']);
  });
});

describe('videoMetrics', () => {
  const finished = run({
    calls: [
      {
        role: 'director',
        attempt: 0,
        error: 'Invalid output: 2 issue(s) [devices_unused, ~hook_repeated]',
        costUsd: 0.04,
      },
      { role: 'director', attempt: 1, error: null, costUsd: 0.03 },
      {
        role: 'scriptwriter',
        attempt: 0,
        error: 'Invalid output: 1 issue(s) [topic_not_defined]',
        costUsd: 0.01,
      },
      {
        role: 'scriptwriter',
        attempt: 1,
        error: 'Invalid output: 1 issue(s) [topic_not_defined]',
        costUsd: 0.01,
      },
      {
        role: 'scriptwriter',
        attempt: 2,
        error: 'Invalid output: 1 issue(s) [topic_term_unclear]',
        costUsd: 0.01,
      },
    ],
    jobs: [
      { id: 1, type: 'generate', status: 'done', startMs: 1_000, endMs: 61_000, error: null },
      { id: 2, type: 'generate', status: 'done', startMs: 70_000, endMs: 100_000, error: null },
      { id: 3, type: 'tts', status: 'done', startMs: null, endMs: null, error: null },
    ],
    curate: [
      report({
        codeIssues: [
          {
            path: '$.scenes[1]',
            code: 'focus_colour_off_focus',
            message: '',
            severity: 'advisory',
            owner: 'generator',
          },
        ],
        review: {
          issues: [
            {
              beatId: 'b2',
              category: 'visual_contradicts',
              severity: 'advisory',
              evidence: [
                { kind: 'narration', quote: 'four levels from the root' },
                { kind: 'stat_card', quote: '4 levels' },
              ],
            },
          ],
          dropped: [{ why: 'unverified' }],
        } as unknown as CuratorReport['review'],
      }),
    ],
    gateWarningCodes: ['hook_repeated'],
    warnings: ['Close to an earlier topic: "x" (run 1, still in progress; similarity 0.70).'],
    probes: {
      specVersion: 3,
      fill: [
        { beatId: 'b1', ofBoard: 0.8, ofFrame: 0.4, boardOfFrame: 0.5 },
        { beatId: 'b2', ofBoard: 0.4, ofFrame: 0.2, boardOfFrame: 0.5 },
      ],
      overlaps: [
        { beatId: 'b2', label: 'link', text: 'next', over: [{ key: 'card', share: 0.3 }] },
      ],
      texts: [
        {
          beatId: 'b1',
          texts: 3,
          placeholders: [],
          mentionsExample: true,
          showsExample: false,
          standIn: false,
        },
        {
          beatId: 'b2',
          texts: 4,
          placeholders: ['A', 'B'],
          mentionsExample: false,
          showsExample: false,
          standIn: true,
        },
      ],
      thin: [{ beatId: 'b3', adds: ['tag: More'] }],
    },
  });
  const m = videoMetrics(
    video([finished], {
      runlessCalls: [{ role: 'asset', attempt: 0, error: null, costUsd: 0.002 }],
    }),
  );

  it('finds a finished video with no stops', () => {
    expect(m.outcome).toEqual({
      finished: true,
      alone: true,
      status: 'done',
      step: 'done',
      reason: null,
    });
    expect(m.human).toEqual([]);
  });

  it('counts retries by agent, the codes behind them and the calls that gave up', () => {
    expect(m.repairs.llmRetries).toEqual({ director: 1, scriptwriter: 2 });
    expect(m.repairs.llmRetryCodes).toEqual({
      director: { devices_unused: 1 },
      scriptwriter: { topic_not_defined: 2 },
    });
    expect(m.repairs.llmGaveUp).toEqual({ scriptwriter: 1 });
  });

  it('counts findings, the U8 items and the variety codes', () => {
    expect(m.findings.code).toEqual({ focus_colour_off_focus: { blocking: 0, advisory: 1 } });
    expect(m.findings.review).toEqual({ visual_contradicts: { blocking: 0, advisory: 1 } });
    expect(m.findings.droppedUnverified).toBe(1);
    expect(m.u8.visualContradicts).toEqual({ blocking: 0, advisory: 1, quotingNumber: 1 });
    expect(m.u8.labelOverlaps).toEqual(['b2: "next" over card']);
    expect(m.u8.standInBoards).toEqual(['b2: A, B']);
    expect(m.u8.thinBeats).toEqual(['b3: tag: More']);
    expect(m.u8.fill).toMatchObject({ beats: 2, minOfFrame: 0.2, maxOfFrame: 0.4 });
    expect(m.u8.fill?.meanOfBoard).toBeCloseTo(0.6);
    expect(m.u8.fill?.meanOfFrame).toBeCloseTo(0.3);
    expect(m.variety).toEqual({ hook_repeated: 2, topic_similar: 1, topic_term_unclear: 1 });
  });

  it('sums cost (run-less calls too), stage time and length', () => {
    expect(m.costByRole).toEqual({ director: 0.07, scriptwriter: 0.03, asset: 0.002 });
    expect(m.stageSec).toEqual({ generate: 90 });
    expect(m.wallSec).toBe(120);
    expect(m.length).toMatchObject({
      exportSec: 66,
      targetSec: 60,
      minSec: 45,
      maxSec: 150,
      inRange: true,
    });
    expect(m.length.overTarget).toBeCloseTo(0.1);
  });

  it('reads a multi-part video by its parts', () => {
    const parent = run({
      id: 10,
      status: 'running',
      pipelineStep: 'children',
      exportSec: null,
      targetSec: null,
    });
    const p1 = run({ id: 11, partIndex: 1, exportSec: 50, targetSec: 50 });
    const p2 = run({
      id: 12,
      partIndex: 2,
      status: 'awaiting_review',
      pipelineStep: 'gate_scenes',
      exportSec: null,
      waiting: { gate: 'scenes', blocking: ['b2: unsupported_claim'] },
      runStatus: [{ step: 'gate_scenes', status: 'awaiting_review', atMs: 4 }],
      gates: [
        {
          gate: 'scenes',
          status: 'pending',
          decidedBy: null,
          blocking: ['b2: unsupported_claim'],
          action: null,
          atMs: 4,
        },
      ],
    });
    const parts = videoMetrics(video([parent, p1, p2]));
    expect(parts.parts).toBe(2);
    expect(parts.outcome).toMatchObject({
      finished: false,
      status: 'awaiting_review',
      step: 'gate_scenes',
      reason: 'b2: unsupported_claim',
    });
    expect(parts.length.exportSec).toBeNull();
  });
});

describe('gaps', () => {
  const failedAt = (step: string, over: Partial<RunFacts> = {}) =>
    videoMetrics(
      video([
        run({
          status: 'failed',
          pipelineStep: step,
          lastError: 'boom',
          exportSec: null,
          probeGap: 'no spec yet',
          ...over,
        }),
      ]),
    );

  it('marks every group missing on a video that stopped before it, with where it stopped', () => {
    const m = failedAt('research', { targetSec: null });
    expect(m.gaps).toEqual({
      probes: 'stopped at research',
      generate: 'stopped at research',
      curate: 'stopped at research',
      length: 'stopped at research',
      clarity: 'stopped at research',
    });
    expect(m.u8.fill).toBeNull();
    expect(m.length).toMatchObject({ exportSec: null, targetSec: null, inRange: null });
  });

  it('keeps what a video measured before it stopped', () => {
    const waiting = videoMetrics(
      video([
        run({
          status: 'awaiting_review',
          pipelineStep: 'gate_scenes',
          exportSec: null,
          curate: [report({})],
          generate: [{ beats: [], iconSwaps: [] } as unknown as RunFacts['generate'][number]],
          probes: { specVersion: 4, fill: [], overlaps: [], texts: [], thin: [] },
          clarity: clarityFacts(),
        }),
      ]),
    );
    expect(waiting.gaps).toEqual({
      probes: null,
      generate: null,
      curate: null,
      length: 'stopped at gate_scenes',
      clarity: null,
    });
  });

  it("gives a finished video the facts' reason instead", () => {
    const m = videoMetrics(video([run({ probeGap: 'spec v6: layout failed (x)' })]));
    expect(m.gaps).toEqual({
      probes: 'spec v6: layout failed (x)',
      generate: 'no generate output',
      curate: 'no curate report',
      length: null,
      clarity: 'not measured',
    });
  });
});

describe('batchTotals', () => {
  it('adds the videos up', () => {
    const done = videoMetrics(
      video([run({ calls: [{ role: 'director', attempt: 0, error: null, costUsd: 0.1 }] })]),
    );
    const failed = videoMetrics(
      video(
        [
          run({
            id: 2,
            status: 'failed',
            pipelineStep: 'direct',
            lastError: 'boom',
            exportSec: null,
          }),
        ],
        { index: 2 },
      ),
    );
    const totals = batchTotals([done, failed]);
    expect(totals).toMatchObject({
      videos: 2,
      finished: 1,
      finishedAlone: 1,
      humanStops: 1,
      stopsByKind: { failure: 1 },
      costByRole: { director: 0.1 },
      inRange: 1,
    });
    expect(totals.costUsd).toBeCloseTo(0.1);
  });

  it('counts fallbacks by stage and code, per video and in all', () => {
    const dropped = { stage: 'research', code: 'number_dropped' };
    const one = videoMetrics(video([run({ fallbacks: [dropped, dropped] })]));
    const none = videoMetrics(video([run({ id: 2 })], { index: 2 }));
    expect(one.repairs.fallbacks).toEqual({ 'research:number_dropped': 2 });
    expect(none.repairs.fallbacks).toEqual({});
    expect(batchTotals([one, none]).fallbacks).toEqual({ 'research:number_dropped': 2 });
  });

  it('adds the clarity measures over the videos it measured, and skips the rest', () => {
    const measured = videoMetrics(
      video([
        run({
          clarity: clarityFacts({
            termsNotDeclared: ['Prefill (b3)', 'Greedy search (b5)'],
            endingCardTerms: ['backpressure'],
            tagsNotSpoken: ['b2: "Fail open" (Fail, open)'],
          }),
          curate: [
            report({
              review: {
                issues: [
                  { beatId: 'b3', category: 'above_level', severity: 'advisory' },
                  { beatId: 'b4', category: 'above_level', severity: 'blocking' },
                  { beatId: 'b4', category: 'clarity', severity: 'advisory' },
                ],
                dropped: [],
              },
            } as unknown as Partial<CuratorReport>),
          ],
        }),
      ]),
    );
    const stopped = videoMetrics(
      video([run({ id: 2, status: 'failed', clarity: null })], {
        index: 2,
      }),
    );
    expect(measured.clarity).toMatchObject({
      level: 'beginner',
      termLimit: 4,
      termsIntroduced: ['token bucket'],
      termsNotDeclared: ['Prefill (b3)', 'Greedy search (b5)'],
      aboveLevel: { blocking: 1, advisory: 1 },
      boards: 3,
      boardsShowingExample: 1,
      exampleSource: 'mentionsExample',
    });
    expect(stopped.gaps.clarity).toBe('stopped at done');
    expect(batchTotals([measured, stopped]).clarity).toEqual({
      videos: 1,
      termsIntroduced: 1,
      termsNotDeclared: 2,
      aboveLevel: 2,
      aboveLevelBlocking: 1,
      boards: 3,
      boardsShowingExample: 1,
      videosShowingExample: 1,
      endingCardTerms: 1,
      tagsNotSpoken: 1,
    });
  });

  it('has no clarity totals when no video was measured', () => {
    const none = videoMetrics(video([run({ status: 'failed', clarity: null })]));
    expect(batchTotals([none]).clarity).toBeNull();
  });
});
