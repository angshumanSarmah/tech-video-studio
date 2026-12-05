import type { BeatStepOutcome, ReplayEntry, ReplayedAnswer, ReplayedBeatStep } from './replay.ts';

/**
 * Pass / fail of `eval replay-generator`, per answer and per run. An answer passes when the
 * check finds nothing blocking; a what-if passes when it finds nothing blocking under that
 * what-if (`head2`: no layout code; `fresh`: only continuing beats count). Pure.
 */
export interface WhatIfTally {
  readonly passed: number;
  readonly failed: number;
}

export interface RunReplaySummary {
  readonly run: number;
  readonly answers: number;
  readonly passed: number;
  readonly failed: number;
  readonly unparsed: number;
  /** Answers whose codes now differ from the ones the call recorded. */
  readonly mismatched: number;
  /** Beats whose last answer passes, of the beats answered. */
  readonly beatsPassing: number;
  readonly beats: number;
  readonly whatIfs: Readonly<Record<string, WhatIfTally>>;
  /** Beat steps by how they end today, layout fallbacks included (absent outcomes: 0). */
  readonly steps: Readonly<Partial<Record<BeatStepOutcome, number>>>;
}

export function isReplayed(entry: ReplayEntry): entry is ReplayedAnswer {
  return !('unparsed' in entry);
}

/** True when nothing blocks; null for an answer that could not be read. */
export function answerPasses(entry: ReplayEntry): boolean | null {
  return isReplayed(entry) ? entry.replay.length === 0 : null;
}

/** Each what-if's pass / fail on one answer; absent when it was not run (or does not apply). */
export function whatIfPasses(entry: ReplayedAnswer): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [name, codes] of Object.entries(entry.variants)) {
    if (name !== 'base') out[name] = codes.length === 0;
  }
  if (entry.head2) out.head2 = entry.head2.length === 0;
  if (entry.fresh) out.fresh = entry.fresh.codes.length === 0;
  return out;
}

function tally(entries: readonly ReplayedAnswer[]): Record<string, WhatIfTally> {
  const out: Record<string, { passed: number; failed: number }> = {};
  for (const entry of entries) {
    for (const [name, ok] of Object.entries(whatIfPasses(entry))) {
      const t = (out[name] ??= { passed: 0, failed: 0 });
      if (ok) t.passed += 1;
      else t.failed += 1;
    }
  }
  return out;
}

/** The last answer per beat (in call order), so a beat repaired in time counts as passing. */
function lastPerBeat(entries: readonly ReplayEntry[]): ReplayEntry[] {
  const last = new Map<string, ReplayEntry>();
  for (const e of entries) last.set(e.beat, e);
  return [...last.values()];
}

export function summarizeRun(
  run: number,
  entries: readonly ReplayEntry[],
  steps: readonly ReplayedBeatStep[] = [],
): RunReplaySummary {
  const replayed = entries.filter(isReplayed);
  const passed = replayed.filter((e) => e.replay.length === 0).length;
  const lasts = lastPerBeat(entries);
  return {
    run,
    answers: entries.length,
    passed,
    failed: replayed.length - passed,
    unparsed: entries.length - replayed.length,
    mismatched: replayed.filter((e) => !e.replayMatches).length,
    beatsPassing: lasts.filter((e) => answerPasses(e) === true).length,
    beats: lasts.length,
    whatIfs: tally(replayed),
    steps: countOutcomes(steps),
  };
}

function countOutcomes(
  steps: readonly ReplayedBeatStep[],
): Partial<Record<BeatStepOutcome, number>> {
  const out: Partial<Record<BeatStepOutcome, number>> = {};
  for (const step of steps) out[step.outcome] = (out[step.outcome] ?? 0) + 1;
  return out;
}

/** One summary per run, in the order runs first appear. */
export function summarizeRuns(
  entries: readonly ReplayEntry[],
  steps: readonly ReplayedBeatStep[] = [],
): RunReplaySummary[] {
  const runs = [...new Set(entries.map((e) => e.run))];
  return runs.map((run) =>
    summarizeRun(
      run,
      entries.filter((e) => e.run === run),
      steps.filter((s) => s.run === run),
    ),
  );
}

/**
 * A beat step that did not pass on its last answer: `↳ run 1 · step 40 · b3: split
 * (text_too_small); carried: cdn, origin; kept call 52`, or kept_best (with the call it keeps),
 * failed (its codes) or unreadable.
 */
export function beatStepLine(step: ReplayedBeatStep): string {
  const where = `run ${step.run} · step ${step.step} · ${step.beat}`;
  const codes = step.codes.length > 0 ? ` (${step.codes.join(', ')})` : '';
  const carried = step.outcome === 'split' ? `; carried: ${step.carried.join(', ') || 'none'}` : '';
  const kept = step.keptCall !== undefined ? `; kept call ${step.keptCall}` : '';
  return `↳ ${where}: ${step.outcome}${codes}${carried}${kept}`;
}

const STEP_ORDER: readonly BeatStepOutcome[] = [
  'passed',
  'split',
  'kept_best',
  'failed',
  'unreadable',
];

function stepsPart(s: RunReplaySummary): string {
  const parts = STEP_ORDER.flatMap((o) => (s.steps[o] ? [`${s.steps[o]} ${o}`] : []));
  return parts.length > 0 ? `; beat steps: ${parts.join(', ')}` : '';
}

/** `✓ run 3 · call 41 · b2 · attempt 0` with the codes and how they compare with the record. */
export function answerLine(entry: ReplayEntry): string {
  const where = `run ${entry.run} · call ${entry.call} · ${entry.beat} · attempt ${entry.attempt}`;
  if (!isReplayed(entry)) return `? ${where}: unreadable answer or context`;
  const codes = entry.replay.length > 0 ? `: ${[...new Set(entry.replay)].join(', ')}` : '';
  const recorded = entry.replayMatches
    ? ''
    : ` (recorded: ${entry.recorded.length > 0 ? entry.recorded.join(', ') : 'none'})`;
  const ifs = Object.entries(whatIfPasses(entry))
    .map(([name, ok]) => `${name} ${ok ? '✓' : '✗'}`)
    .join(' ');
  return `${entry.replay.length === 0 ? '✓' : '✗'} ${where}${codes}${recorded}${ifs ? `  [${ifs}]` : ''}`;
}

export function runLine(s: RunReplaySummary): string {
  const ifs = Object.entries(s.whatIfs)
    .map(([name, t]) => `${name} ${t.passed}/${t.passed + t.failed}`)
    .join(', ');
  return (
    `Run ${s.run}: ${s.passed}/${s.answers} answers pass, ${s.failed} fail` +
    `${s.unparsed > 0 ? `, ${s.unparsed} unreadable` : ''}; ` +
    `${s.beatsPassing}/${s.beats} beats pass on their last answer; ` +
    `${s.mismatched} differ from the record${stepsPart(s)}${ifs ? `; what-ifs: ${ifs}` : ''}`
  );
}
