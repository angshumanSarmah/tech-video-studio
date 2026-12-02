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
  gateWarningCodes: [],
  waiting: null,
  targetSec: 60,
  rangeSec: { min: 45, max: 150 },
  exportSec: 58,
  beats: [],
  probes: null,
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
  });
});
