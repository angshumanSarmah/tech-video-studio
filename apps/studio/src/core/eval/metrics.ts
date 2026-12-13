import { z } from 'zod';
import type { CallFact, ClarityFacts, RunFacts, VideoFacts } from './facts.ts';

/**
 * The eval report's numbers, as pure functions of the facts (`facts.ts`): per video, then
 * totals over the batch. The totals are also what `--compare` reads back from an earlier
 * report's JSON (`EvalTotalsSchema`), so keep the two in step.
 */

type Counts = Record<string, number>;
type SeverityCounts = Record<string, { blocking: number; advisory: number }>;

/** Codes that say the video repeats an earlier one (or its topic is unclear). */
export const VARIETY_CODES = [
  'structure_repeated',
  'hook_repeated',
  'topic_similar',
  'topic_term_unclear',
  'pattern_recently_used',
] as const;

/** The LLM client's last attempt (attempts 0, 1, 2: `MAX_REPAIR_ATTEMPTS` repairs). */
const LAST_ATTEMPT = 2;

export interface HumanStop {
  readonly kind: 'gate' | 'pause' | 'failure';
  readonly runId: number;
  readonly step: string;
  readonly reasons: readonly string[];
}

/**
 * The beginner-clarity measures of one video (the simpler-beginner plan, step c), summed over its
 * runs: what it introduces, what it names without introducing, how it reads above its level,
 * whether a board shows a concrete example, what its ending card leaves unexplained and which
 * tags it never speaks. Report only.
 */
export interface Clarity {
  /** The level and term budget the video ran at; null when nothing was measured. */
  readonly level: string | null;
  readonly termLimit: number | null;
  readonly termsIntroduced: readonly string[];
  readonly termsNotDeclared: readonly string[];
  readonly aboveLevel: { readonly blocking: number; readonly advisory: number };
  readonly boards: number;
  readonly boardsShowingExample: number;
  readonly exampleSource: ClarityFacts['exampleSource'];
  readonly exampleNumberBeats: readonly string[];
  readonly endingCardTerms: readonly string[];
  readonly tagsNotSpoken: readonly string[];
}

export interface Fill {
  readonly beats: number;
  readonly meanOfFrame: number;
  readonly minOfFrame: number;
  readonly maxOfFrame: number;
  readonly meanOfBoard: number;
  readonly boardOfFrame: number;
}

export interface VideoMetrics {
  readonly index: number;
  readonly title: string;
  readonly series: string;
  readonly runIds: readonly number[];
  readonly parts: number;
  readonly outcome: {
    /** Exported (every part). */
    readonly finished: boolean;
    /** Exported with no stop that needed a person. */
    readonly alone: boolean;
    readonly status: string;
    readonly step: string;
    readonly reason: string | null;
  };
  readonly human: readonly HumanStop[];
  /**
   * Why a group of measures is missing, null when it was measured: "stopped at <step>" for a
   * video that did not finish (failed, waiting, paused), else what the facts say. A video that
   * stopped early reports zeros in those groups; the report shows them as n/a with this reason.
   */
  readonly gaps: {
    /** The U8 probes (`u8` label overlaps, stand-ins, thin beats, boards, fill). */
    readonly probes: string | null;
    /** The Generator's post-pass (`repairs.generatorRetried`, `iconSwaps`). */
    readonly generate: string | null;
    /** The Curator (`repairs` loop counts, `findings`, `u8.visualContradicts`). */
    readonly curate: string | null;
    /** The export's length (`length.exportSec`, `overTarget`, `inRange`). */
    readonly length: string | null;
    /** The beginner-clarity measures (`clarity`). */
    readonly clarity: string | null;
  };
  readonly gatesAutoApproved: number;
  readonly repairs: {
    /** Calls past an agent's first attempt (its answer failed a check), by role. */
    readonly llmRetries: Counts;
    /** The blocking codes behind those retries, by role. */
    readonly llmRetryCodes: Record<string, Counts>;
    /** Calls still invalid on their last attempt, by role. */
    readonly llmGaveUp: Counts;
    readonly generatorRetried: number;
    readonly iconSwaps: number;
    readonly curateRounds: number;
    readonly curateStops: readonly string[];
    readonly repairRequests: Counts;
    readonly scriptsRevised: number;
    readonly boardsRemapped: number;
    readonly boardsRedrawn: number;
    readonly beatsRestored: number;
    readonly regenerates: number;
    /** Fallbacks the run's steps took instead of failing it, by `<stage>:<code>`. */
    readonly fallbacks: Counts;
  };
  readonly findings: {
    readonly code: SeverityCounts;
    readonly review: SeverityCounts;
    readonly droppedUnverified: number;
  };
  readonly u8: {
    readonly visualContradicts: { blocking: number; advisory: number; quotingNumber: number };
    readonly labelOverlaps: readonly string[];
    readonly standInBoards: readonly string[];
    readonly boards: number;
    readonly boardsNamingExample: number;
    readonly thinBeats: readonly string[];
    readonly fill: Fill | null;
  };
  readonly clarity: Clarity;
  readonly variety: Counts;
  readonly costByRole: Counts;
  readonly costUsd: number;
  readonly stageSec: Counts;
  readonly wallSec: number;
  readonly length: {
    readonly exportSec: number | null;
    readonly targetSec: number | null;
    readonly minSec: number;
    readonly maxSec: number;
    /** Export over target, as a signed share (0.1 = 10% long). */
    readonly overTarget: number | null;
    readonly inRange: boolean | null;
  };
}

export function videoMetrics(video: VideoFacts): VideoMetrics {
  const runs = video.runs;
  const calls = [...runs.flatMap((r) => r.calls), ...video.runlessCalls];
  const human = runs.flatMap(humanStops);
  const outcome = outcomeOf(runs);
  const length = lengthOf(runs);
  return {
    index: video.index,
    title: video.title,
    series: video.series,
    runIds: runs.map((r) => r.id),
    parts: runs.filter((r) => r.partIndex !== null).length,
    outcome: { ...outcome, alone: outcome.finished && human.length === 0 },
    human,
    gaps: gapsOf(runs, outcome, length),
    gatesAutoApproved: runs
      .flatMap((r) => r.gates)
      .filter((g) => g.status === 'approved' && g.decidedBy !== 'user').length,
    repairs: repairsOf(runs),
    findings: findingsOf(runs),
    u8: u8Of(runs),
    clarity: clarityOf(runs),
    variety: varietyOf(runs),
    costByRole: sumBy(
      calls,
      (c) => c.role,
      (c) => c.costUsd,
    ),
    costUsd: calls.reduce((s, c) => s + c.costUsd, 0),
    stageSec: stageSecOf(runs),
    wallSec: video.wallMs / 1000,
    length,
  };
}

// ── Gaps ─────────────────────────────────────────────────────────────────────────────────────

function gapsOf(
  runs: readonly RunFacts[],
  outcome: Omit<VideoMetrics['outcome'], 'alone'>,
  length: VideoMetrics['length'],
): VideoMetrics['gaps'] {
  const gap = (measured: boolean, otherwise: string): string | null => {
    if (measured) return null;
    return outcome.finished ? otherwise : `stopped at ${outcome.step}`;
  };
  return {
    probes: gap(
      runs.some((r) => r.probes !== null),
      runs.find((r) => r.probeGap !== null)?.probeGap ?? 'not measured',
    ),
    generate: gap(
      runs.some((r) => r.generate.length > 0),
      'no generate output',
    ),
    curate: gap(
      runs.some((r) => r.curate.length > 0),
      'no curate report',
    ),
    length: gap(length.exportSec !== null, 'no export recorded'),
    clarity: gap(
      runs.some((r) => r.clarity !== null),
      runs.find((r) => r.clarityGap !== null)?.clarityGap ?? 'not measured',
    ),
  };
}

// ── Outcome and human stops ──────────────────────────────────────────────────────────────────

/** The video's own runs: its parts when it has any, else the root. */
function videoRuns(runs: readonly RunFacts[]): readonly RunFacts[] {
  const parts = runs.filter((r) => r.partIndex !== null);
  return parts.length > 0 ? parts : runs;
}

function outcomeOf(runs: readonly RunFacts[]): Omit<VideoMetrics['outcome'], 'alone'> {
  const root = runs[0]!;
  const stuck =
    videoRuns(runs).find((r) => r.status !== 'done') ?? (root.status !== 'done' ? root : undefined);
  if (!stuck) return { finished: true, status: 'done', step: 'done', reason: null };
  return {
    finished: false,
    status: stuck.status,
    step: stuck.pipelineStep,
    reason: reasonOf(stuck),
  };
}

function reasonOf(run: RunFacts): string | null {
  switch (run.status) {
    case 'awaiting_review':
      return run.waiting?.blocking.join(' · ') || 'waiting for review (nothing blocking recorded)';
    case 'awaiting_input':
      return `waiting for an external answer at ${run.pipelineStep}`;
    case 'paused':
      return 'paused at the cost cap';
    case 'failed':
      return run.lastError;
    default:
      return null;
  }
}

/** Every place an unattended run would have needed a person: a gate it waited at, a pause, a failure. */
export function humanStops(run: RunFacts): HumanStop[] {
  const out: HumanStop[] = [];
  for (const s of run.runStatus) {
    if (s.status === 'awaiting_review' && s.step?.startsWith('gate_')) {
      const gate = s.step.slice('gate_'.length);
      const opened = [...run.gates].reverse().find((g) => g.gate === gate && g.atMs <= s.atMs);
      const reasons = opened?.blocking.length
        ? opened.blocking
        : [run.autoApprove[gate] ? 'nothing blocking recorded' : 'auto-approve off for this gate'];
      out.push({ kind: 'gate', runId: run.id, step: s.step, reasons });
    }
    if (s.status === 'paused') {
      out.push({
        kind: 'pause',
        runId: run.id,
        step: s.step ?? run.pipelineStep,
        reasons: ['cost cap'],
      });
    }
  }
  if (run.status === 'failed') {
    out.push({
      kind: 'failure',
      runId: run.id,
      step: run.pipelineStep,
      reasons: [run.lastError ?? 'no error recorded'],
    });
  }
  return dedupeConsecutive(out);
}

/** A status event repeated for the same wait (a status change on the same step) is one stop. */
function dedupeConsecutive(stops: readonly HumanStop[]): HumanStop[] {
  return stops.filter((s, i) => {
    const prev = stops[i - 1];
    return !prev || prev.kind !== s.kind || prev.step !== s.step;
  });
}

// ── Repairs ──────────────────────────────────────────────────────────────────────────────────

/** `Invalid output: 3 issue(s) [a, ~b]`: the codes, `~` marking an advisory one. */
export function issueCodes(error: string | null): { hard: string[]; soft: string[] } {
  const list = error?.match(/\[([^\]]*)\]\s*$/)?.[1];
  const codes = list
    ? list
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
    : [];
  return {
    hard: codes.filter((c) => !c.startsWith('~')),
    soft: codes.filter((c) => c.startsWith('~')).map((c) => c.slice(1)),
  };
}

function repairsOf(runs: readonly RunFacts[]): VideoMetrics['repairs'] {
  const calls = runs.flatMap((r) => r.calls);
  const curate = runs.flatMap((r) => r.curate);
  const rounds = curate.flatMap((c) => c.rounds);
  const repairBeats = runs.flatMap((r) => r.repairs.flatMap((rep) => rep.beats));
  return {
    llmRetries: countBy(
      calls.filter((c) => c.attempt > 0),
      (c) => c.role,
    ),
    llmRetryCodes: retryCodes(calls),
    llmGaveUp: countBy(
      calls.filter((c) => c.attempt >= LAST_ATTEMPT && c.error !== null),
      (c) => c.role,
    ),
    generatorRetried: runs
      .flatMap((r) => r.generate.flatMap((g) => g.beats))
      .filter((b) => b.retried).length,
    iconSwaps: runs.flatMap((r) => r.generate.flatMap((g) => g.iconSwaps)).length,
    curateRounds: rounds.length,
    curateStops: curate.map((c) => c.stop),
    repairRequests: countBy(
      rounds.flatMap((r) => r.requests),
      (q) => q.owner,
    ),
    scriptsRevised: repairBeats.filter((b) => b.script === 'revised').length,
    boardsRemapped: repairBeats.filter((b) => b.board === 'remapped').length,
    boardsRedrawn: repairBeats.filter((b) => b.board === 'redrawn').length,
    beatsRestored: rounds.reduce((s, r) => s + r.restored.length, 0),
    regenerates: runs.flatMap((r) => r.gates).filter((g) => g.action === 'regenerate').length,
    fallbacks: countBy(
      runs.flatMap((r) => r.fallbacks),
      (f) => `${f.stage}:${f.code}`,
    ),
  };
}

/** The hard codes on each errored call that was followed by a retry (not its last attempt). */
function retryCodes(calls: readonly CallFact[]): Record<string, Counts> {
  const out: Record<string, Counts> = {};
  for (const call of calls) {
    if (call.error === null || call.attempt >= LAST_ATTEMPT) continue;
    const role = (out[call.role] ??= {});
    for (const code of issueCodes(call.error).hard) role[code] = (role[code] ?? 0) + 1;
  }
  return out;
}

// ── Findings ─────────────────────────────────────────────────────────────────────────────────

/** Each run's last curate report: what stood on the version the run ended with. */
function lastReports(runs: readonly RunFacts[]) {
  return runs.flatMap((r) => (r.curate.length > 0 ? [r.curate.at(-1)!] : []));
}

function findingsOf(runs: readonly RunFacts[]): VideoMetrics['findings'] {
  const reports = lastReports(runs);
  return {
    code: bySeverity(
      reports.flatMap((r) => r.codeIssues.map((i) => [i.code, i.severity] as const)),
    ),
    review: bySeverity(
      reports.flatMap((r) =>
        (r.review?.issues ?? []).map((i) => [i.category, i.severity] as const),
      ),
    ),
    droppedUnverified: reports.reduce(
      (s, r) => s + (r.review?.dropped.filter((d) => d.why === 'unverified').length ?? 0),
      0,
    ),
  };
}

function bySeverity(items: readonly (readonly [string, string])[]): SeverityCounts {
  const out: SeverityCounts = {};
  for (const [code, severity] of items) {
    const c = (out[code] ??= { blocking: 0, advisory: 0 });
    if (severity === 'blocking') c.blocking++;
    else c.advisory++;
  }
  return out;
}

// ── U8 items ─────────────────────────────────────────────────────────────────────────────────

function u8Of(runs: readonly RunFacts[]): VideoMetrics['u8'] {
  const contradicts = lastReports(runs).flatMap((r) =>
    (r.review?.issues ?? []).filter((i) => i.category === 'visual_contradicts'),
  );
  const probes = runs.flatMap((r) => (r.probes ? [r.probes] : []));
  const texts = probes.flatMap((p) => p.texts);
  return {
    visualContradicts: {
      blocking: contradicts.filter((i) => i.severity === 'blocking').length,
      advisory: contradicts.filter((i) => i.severity !== 'blocking').length,
      quotingNumber: contradicts.filter((i) =>
        i.evidence.some((e) => 'quote' in e && /\d/.test(String(e.quote))),
      ).length,
    },
    labelOverlaps: probes.flatMap((p) =>
      p.overlaps.map((o) => `${o.beatId}: "${o.text}" over ${o.over.map((v) => v.key).join(', ')}`),
    ),
    standInBoards: texts
      .filter((t) => t.standIn)
      .map((t) => `${t.beatId}: ${t.placeholders.slice(0, 6).join(', ')}`),
    boards: texts.length,
    boardsNamingExample: texts.filter((t) => t.mentionsExample).length,
    thinBeats: probes.flatMap((p) =>
      p.thin.map((t) => `${t.beatId}: ${t.adds.join('; ') || 'nothing'}`),
    ),
    fill: fillOf(probes.flatMap((p) => p.fill)),
  };
}

function fillOf(
  beats: readonly { ofFrame: number; ofBoard: number; boardOfFrame: number }[],
): Fill | null {
  if (beats.length === 0) return null;
  const frames = beats.map((b) => b.ofFrame);
  return {
    beats: beats.length,
    meanOfFrame: mean(frames),
    minOfFrame: Math.min(...frames),
    maxOfFrame: Math.max(...frames),
    meanOfBoard: mean(beats.map((b) => b.ofBoard)),
    boardOfFrame: mean(beats.map((b) => b.boardOfFrame)),
  };
}

// ── Beginner clarity ─────────────────────────────────────────────────────────────────────────

/**
 * The video's clarity measures: its parts' lists joined (each part names its own beats), and
 * `above_level` read from the same last curate reports the findings table uses, so the report can
 * show the batch's commonest clarity finding beside what it is about.
 */
function clarityOf(runs: readonly RunFacts[]): Clarity {
  const facts = runs.flatMap((r) => (r.clarity ? [r.clarity] : []));
  const above = lastReports(runs).flatMap((r) =>
    (r.review?.issues ?? []).filter((i) => i.category === 'above_level'),
  );
  const list = (pick: (c: ClarityFacts) => readonly string[]) => facts.flatMap(pick);
  return {
    level: facts[0]?.level ?? null,
    termLimit: facts[0]?.termLimit ?? null,
    termsIntroduced: list((c) => c.termsIntroduced),
    termsNotDeclared: list((c) => c.termsNotDeclared),
    aboveLevel: {
      blocking: above.filter((i) => i.severity === 'blocking').length,
      advisory: above.filter((i) => i.severity !== 'blocking').length,
    },
    boards: sum(facts.map((c) => c.boards)),
    boardsShowingExample: sum(facts.map((c) => c.boardsShowingExample)),
    exampleSource: facts.some((c) => c.exampleSource === 'exampleValues')
      ? 'exampleValues'
      : 'mentionsExample',
    exampleNumberBeats: list((c) => c.exampleNumberBeats),
    endingCardTerms: list((c) => c.endingCardTerms),
    tagsNotSpoken: list((c) => c.tagsNotSpoken),
  };
}

// ── Variety, cost, time, length ──────────────────────────────────────────────────────────────

/** How often each variety code came up: in agents' check rounds, at the gates, in the curation. */
function varietyOf(runs: readonly RunFacts[]): Counts {
  const seen: string[] = [
    ...runs.flatMap((r) =>
      r.calls.flatMap((c) => {
        const codes = issueCodes(c.error);
        return [...codes.hard, ...codes.soft];
      }),
    ),
    ...runs.flatMap((r) => r.gateWarningCodes),
    ...lastReports(runs).flatMap((r) => r.codeIssues.map((i) => i.code)),
    ...runs.flatMap((r) =>
      r.warnings
        .filter((w) => w.startsWith('Close to an earlier topic'))
        .map(() => 'topic_similar'),
    ),
  ];
  const out: Counts = {};
  for (const code of VARIETY_CODES) {
    const n = seen.filter((s) => s === code).length;
    if (n > 0) out[code] = n;
  }
  return out;
}

function stageSecOf(runs: readonly RunFacts[]): Counts {
  const jobs = runs.flatMap((r) => r.jobs).filter((j) => j.startMs !== null && j.endMs !== null);
  return sumBy(
    jobs,
    (j) => j.type,
    (j) => (j.endMs! - j.startMs!) / 1000,
  );
}

function lengthOf(runs: readonly RunFacts[]): VideoMetrics['length'] {
  const own = videoRuns(runs);
  const range = runs[0]!.rangeSec;
  const exports = own.map((r) => r.exportSec);
  const targets = own.map((r) => r.targetSec);
  const exportSec = exports.every((e) => e !== null) ? sum(exports) : null;
  const targetSec = targets.every((t) => t !== null) ? sum(targets) : null;
  return {
    exportSec,
    targetSec,
    minSec: range.min,
    maxSec: range.max,
    overTarget: exportSec !== null && targetSec ? exportSec / targetSec - 1 : null,
    inRange:
      exportSec === null
        ? null
        : own.every((r) => r.exportSec! >= range.min && r.exportSec! <= range.max),
  };
}

// ── Totals ───────────────────────────────────────────────────────────────────────────────────

export const EvalTotalsSchema = z.object({
  videos: z.number(),
  finished: z.number(),
  finishedAlone: z.number(),
  humanStops: z.number(),
  stopsByKind: z.record(z.string(), z.number()),
  costUsd: z.number(),
  costByRole: z.record(z.string(), z.number()),
  llmRetries: z.record(z.string(), z.number()),
  llmGaveUp: z.record(z.string(), z.number()),
  curateRounds: z.number(),
  /** Fallbacks by `<stage>:<code>` (absent in reports from before them). */
  fallbacks: z.record(z.string(), z.number()).default({}),
  findingsBlocking: z.record(z.string(), z.number()),
  findingsAdvisory: z.record(z.string(), z.number()),
  u8: z.object({
    visualContradicts: z.number(),
    visualContradictsBlocking: z.number(),
    labelOverlaps: z.number(),
    standInBoards: z.number(),
    thinBeats: z.number(),
    boards: z.number(),
    boardsNamingExample: z.number(),
    meanFillOfFrame: z.number().nullable(),
  }),
  /**
   * The beginner-clarity totals (step c; absent in reports from before them, so `--compare`
   * still reads an older JSON and shows its column as n/a).
   */
  clarity: z
    .object({
      videos: z.number(),
      termsIntroduced: z.number(),
      termsNotDeclared: z.number(),
      aboveLevel: z.number(),
      aboveLevelBlocking: z.number(),
      boards: z.number(),
      boardsShowingExample: z.number(),
      videosShowingExample: z.number(),
      endingCardTerms: z.number(),
      tagsNotSpoken: z.number(),
    })
    .nullable()
    .default(null),
  varietyVideos: z.record(z.string(), z.number()),
  meanStageSec: z.record(z.string(), z.number()),
  meanWallSec: z.number(),
  meanOverTarget: z.number().nullable(),
  inRange: z.number(),
});
export type EvalTotals = z.infer<typeof EvalTotalsSchema>;

export function batchTotals(videos: readonly VideoMetrics[]): EvalTotals {
  const human = videos.flatMap((v) => v.human);
  const findings = videos.flatMap((v) => [
    ...Object.entries(v.findings.code),
    ...Object.entries(v.findings.review),
  ]);
  const overs = videos.flatMap((v) => (v.length.overTarget === null ? [] : [v.length.overTarget]));
  const fills = videos.flatMap((v) => (v.u8.fill ? [v.u8.fill.meanOfFrame] : []));
  return {
    videos: videos.length,
    finished: videos.filter((v) => v.outcome.finished).length,
    finishedAlone: videos.filter((v) => v.outcome.alone).length,
    humanStops: human.length,
    stopsByKind: countBy(human, (h) => (h.kind === 'gate' ? h.step : h.kind)),
    costUsd: sum(videos.map((v) => v.costUsd)),
    costByRole: mergeSums(videos.map((v) => v.costByRole)),
    llmRetries: mergeSums(videos.map((v) => v.repairs.llmRetries)),
    llmGaveUp: mergeSums(videos.map((v) => v.repairs.llmGaveUp)),
    curateRounds: sum(videos.map((v) => v.repairs.curateRounds)),
    fallbacks: mergeSums(videos.map((v) => v.repairs.fallbacks)),
    findingsBlocking: mergeSums(findings.map(([code, c]) => ({ [code]: c.blocking }))),
    findingsAdvisory: mergeSums(findings.map(([code, c]) => ({ [code]: c.advisory }))),
    u8: {
      visualContradicts: sum(
        videos.map((v) => v.u8.visualContradicts.blocking + v.u8.visualContradicts.advisory),
      ),
      visualContradictsBlocking: sum(videos.map((v) => v.u8.visualContradicts.blocking)),
      labelOverlaps: sum(videos.map((v) => v.u8.labelOverlaps.length)),
      standInBoards: sum(videos.map((v) => v.u8.standInBoards.length)),
      thinBeats: sum(videos.map((v) => v.u8.thinBeats.length)),
      boards: sum(videos.map((v) => v.u8.boards)),
      boardsNamingExample: sum(videos.map((v) => v.u8.boardsNamingExample)),
      meanFillOfFrame: fills.length > 0 ? mean(fills) : null,
    },
    clarity: clarityTotals(videos),
    varietyVideos: countBy(
      videos.flatMap((v) => Object.keys(v.variety)),
      (code) => code,
    ),
    meanStageSec: meanSums(videos.map((v) => v.stageSec)),
    meanWallSec: videos.length > 0 ? mean(videos.map((v) => v.wallSec)) : 0,
    meanOverTarget: overs.length > 0 ? mean(overs) : null,
    inRange: videos.filter((v) => v.length.inRange === true).length,
  };
}

/**
 * The batch's clarity totals, over the videos that were measured (`gaps.clarity`): the counts the
 * compare table reads, each the sum of the videos' lists. Null when none was measured.
 */
function clarityTotals(videos: readonly VideoMetrics[]): EvalTotals['clarity'] {
  const measured = videos.filter((v) => v.gaps.clarity === null);
  if (measured.length === 0) return null;
  const count = (pick: (v: VideoMetrics) => readonly unknown[]) =>
    sum(measured.map((v) => pick(v).length));
  return {
    videos: measured.length,
    termsIntroduced: count((v) => v.clarity.termsIntroduced),
    termsNotDeclared: count((v) => v.clarity.termsNotDeclared),
    aboveLevel: sum(
      measured.map((v) => v.clarity.aboveLevel.blocking + v.clarity.aboveLevel.advisory),
    ),
    aboveLevelBlocking: sum(measured.map((v) => v.clarity.aboveLevel.blocking)),
    boards: sum(measured.map((v) => v.clarity.boards)),
    boardsShowingExample: sum(measured.map((v) => v.clarity.boardsShowingExample)),
    videosShowingExample: measured.filter((v) => v.clarity.boardsShowingExample > 0).length,
    endingCardTerms: count((v) => v.clarity.endingCardTerms),
    tagsNotSpoken: count((v) => v.clarity.tagsNotSpoken),
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────

function sum(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0);
}

function mean(values: readonly number[]): number {
  return values.length > 0 ? sum(values) / values.length : 0;
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Counts {
  return sumBy(items, key, () => 1);
}

function sumBy<T>(items: readonly T[], key: (item: T) => string, value: (item: T) => number) {
  const out: Counts = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + value(item);
  return out;
}

function mergeSums(records: readonly Counts[]): Counts {
  const out: Counts = {};
  for (const r of records) for (const [k, v] of Object.entries(r)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** Per key, the mean over the records that have it. */
function meanSums(records: readonly Counts[]): Counts {
  const totals = mergeSums(records);
  const seen = countBy(
    records.flatMap((r) => Object.keys(r)),
    (k) => k,
  );
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v / (seen[k] ?? 1)]));
}
