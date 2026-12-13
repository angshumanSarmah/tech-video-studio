import { describe, expect, it } from 'vitest';
import type { RunFacts } from './facts.ts';
import { batchTotals, videoMetrics } from './metrics.ts';
import { EvalReportFileSchema, renderReport, type EvalReport } from './report.ts';

const base: RunFacts = {
  id: 7,
  partIndex: null,
  status: 'done',
  pipelineStep: 'done',
  lastError: null,
  createdAtMs: 0,
  autoApprove: { research: true, beat_sheet: true, scenes: true, draft: true },
  runStatus: [],
  gates: [],
  warnings: [],
  jobs: [],
  calls: [{ role: 'generator', attempt: 0, error: null, costUsd: 0.05 }],
  curate: [],
  generate: [],
  repairs: [],
  fallbacks: [],
  gateWarningCodes: [],
  waiting: null,
  targetSec: 60,
  rangeSec: { min: 45, max: 150 },
  exportSec: 58,
  beats: [],
  probes: null,
  probeGap: null,
  clarity: null,
  clarityGap: null,
};

function reportOf(runs: RunFacts[][]): EvalReport {
  const videos = runs.map((r, i) =>
    videoMetrics({
      index: i + 1,
      title: `Example topic ${i + 1}`,
      series: 'AI',
      rootRunId: r[0]!.id,
      runs: r,
      runlessCalls: [],
      wallMs: 600_000,
    }),
  );
  return {
    batchId: 'reliability-test',
    generatedAt: '2026-12-01T10:00:00.000Z',
    gitHead: '0123456789abcdef',
    promptVersions: { director: 5 },
    dataDir: 'data/eval/reliability-test',
    startedAt: '2026-12-01T08:00:00.000Z',
    finishedAt: '2026-12-01T09:30:00.000Z',
    stoppedEarly: null,
    costLimitUsd: 5,
    videos,
    totals: batchTotals(videos),
  };
}

describe('renderReport', () => {
  const failed = {
    ...base,
    id: 8,
    status: 'failed',
    pipelineStep: 'direct',
    lastError: 'Director: LLM output invalid | after 3 attempts',
    exportSec: null,
  };
  const report = reportOf([[base], [failed]]);
  const md = renderReport(report);

  it('leads with the finish rate and lists each run with where it stopped', () => {
    expect(md).toContain('# Reliability eval: reliability-test');
    expect(md).toContain('**Finished with no human help: 1 of 2** (exported: 1)');
    expect(md).toContain(
      '| 2 | Example topic 2 | AI | 8 | failed | direct | Director: LLM output invalid / after 3 attempts |',
    );
    expect(md).toContain('- **#2 Example topic 2** (run 8) failure at `direct`');
  });

  it('ends with the command that opens the UI on the eval data dir', () => {
    expect(md.trimEnd().split('\n').slice(-3)).toEqual([
      'DATA_DIR=data/eval/reliability-test pnpm dev',
      '# then open http://localhost:4310/exports',
      '```',
    ]);
  });

  it('compares with an earlier report read back from its JSON', () => {
    const previous = EvalReportFileSchema.parse(
      JSON.parse(JSON.stringify(reportOf([[failed], [failed]]))),
    );
    const compared = renderReport(report, previous);
    expect(compared).toContain('## Compared with reliability-test');
    expect(compared).toContain('| Finished alone | 0 | 1 | +1 |');
    expect(compared).toContain('| Fallbacks | 0 | 0 |');
  });

  it('lists the fallbacks with the videos that took them', () => {
    expect(md).toContain('Fallbacks (a step finished by code instead of failing the run): none.');
    const dropped = { stage: 'research', code: 'number_dropped' };
    const withDrop = renderReport(reportOf([[base], [{ ...base, id: 9, fallbacks: [dropped] }]]));
    expect(withDrop).toContain(
      'Fallbacks (a step finished by code instead of failing the run): research:number_dropped 1 (#2).',
    );
  });

  it('reads an earlier report from before fallbacks', () => {
    const json = JSON.parse(JSON.stringify(reportOf([[failed]]))) as {
      totals: Record<string, unknown>;
    };
    delete json.totals.fallbacks;
    expect(EvalReportFileSchema.parse(json).totals.fallbacks).toEqual({});
  });
});

describe('renderReport: beginner clarity', () => {
  const clear: RunFacts = {
    ...base,
    clarity: {
      level: 'beginner',
      termLimit: 4,
      termsIntroduced: ['token bucket', 'leaky bucket'],
      termsNotDeclared: ['Prefill (b3)'],
      endingCardTerms: ['backpressure'],
      tagsNotSpoken: ['b2: "Fail open" (Fail, open)'],
      exampleNumberBeats: ['b4'],
      boards: 4,
      boardsShowingExample: 2,
      exampleSource: 'mentionsExample',
    },
  };
  const md = renderReport(reportOf([[clear]]));

  it('counts the terms, the example boards and how they were counted', () => {
    expect(md).toContain('## Beginner clarity');
    expect(md).toContain('Terms introduced: 2 over 1 video(s); named but never introduced: 1.');
    expect(md).toContain(
      '**Concrete example on screen:** 2 of 4 boards, in 1 of 1 video(s), counted by `mentionsExample`.',
    );
    expect(md).toContain('| 1 | 2 / 4 | 1 | 0 | 2 / 4 | 1 | 1 |');
  });

  it('names the items behind the counts', () => {
    expect(md).toContain('- **Named but never introduced:**\n  - #1: Prefill (b3)');
    expect(md).toContain('- #1: backpressure');
    expect(md).toContain('- #1: b2: "Fail open" (Fail, open)');
  });

  it('shows n/a with the reason for a video that stopped before its script', () => {
    const stopped = renderReport(
      reportOf([[{ ...base, status: 'failed', pipelineStep: 'script', clarity: null }]]),
    );
    expect(stopped).toContain('Not measured: #1 n/a (stopped at script)');
    expect(stopped).toContain('| 1 | n/a (stopped at script) | n/a | n/a | n/a | n/a | n/a |');
  });

  it('compares the clarity rows, n/a against a report from before them', () => {
    const before = JSON.parse(JSON.stringify(reportOf([[clear]]))) as {
      totals: Record<string, unknown>;
    };
    delete before.totals.clarity;
    const previous = EvalReportFileSchema.parse(before);
    expect(previous.totals.clarity).toBeNull();
    const compared = renderReport(reportOf([[clear]]), previous);
    expect(compared).toContain('| Terms named, never introduced | n/a | 1 |  |');
    expect(compared).toContain('| above_level | n/a | 0 |  |');
    expect(compared).toContain('| Tags not spoken | n/a | 1 |  |');
  });
});

describe('renderReport on videos that stopped early', () => {
  const stopped = (id: number, step: string, over: Partial<RunFacts> = {}): RunFacts => ({
    ...base,
    id,
    status: 'failed',
    pipelineStep: step,
    lastError: 'boom',
    exportSec: null,
    probeGap: 'spec v1: no boards yet',
    ...over,
  });
  const md = renderReport(
    reportOf([
      [stopped(1, 'research', { targetSec: null, probeGap: 'no spec yet' })],
      [stopped(2, 'generate')],
    ]),
  );

  it('shows each missing measure as n/a with where the video stopped', () => {
    expect(md).toContain('| 1 | Example topic 1 | AI | 1 | failed | research | boom | 1 |');
    expect(md).toContain('n/a (stopped at research) |\n');
    expect(md).toContain(
      '| 2 | n/a (stopped at generate) | n/a | n/a | n/a | n/a | n/a | n/a (stopped at generate) | 0 |',
    );
    expect(md).toContain('| 2 | n/a (stopped at generate) | n/a | n/a | n/a |');
    expect(md).toContain(
      '| 1 | n/a (stopped at research) | n/a (stopped at research) | n/a | 45-150 s | n/a |',
    );
    expect(md).toContain('| 2 | n/a (stopped at generate) | 60 s | n/a | 45-150 s | n/a |');
  });

  it('names the videos a section could not measure', () => {
    expect(md).toContain(
      '- Boards not measured: #1 n/a (stopped at research), #2 n/a (stopped at generate).',
    );
    expect(md).toContain(
      'No curate report: #1 n/a (stopped at research), #2 n/a (stopped at generate).',
    );
  });
});
