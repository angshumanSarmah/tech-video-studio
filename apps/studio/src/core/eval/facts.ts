import type { CuratorReport, GenerateOutput, RepairOutput } from '@explainer-studio/shared';
import type {
  BeatFill,
  BoardText,
  LabelOverlap,
  ThinBeat,
} from '@explainer-studio/renderer/catalog';

/**
 * What the eval report reads about one video, gathered from the DB and the run folders by
 * `collectVideoFacts` and nothing else: the metrics (`metrics.ts`) are pure functions of it, so
 * tests build facts by hand. Times are epoch milliseconds.
 */

export interface RunStatusFact {
  readonly step: string | null;
  readonly status: string;
  readonly atMs: number;
}

export interface GateEventFact {
  readonly gate: string;
  readonly status: string;
  readonly decidedBy: string | null;
  readonly blocking: readonly string[];
  /** A user decision's action (approve, reject, edit, regenerate); none in an unattended run. */
  readonly action: string | null;
  readonly atMs: number;
}

export interface JobFact {
  readonly id: number;
  readonly type: string;
  readonly status: string;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly error: string | null;
}

export interface CallFact {
  readonly role: string;
  readonly attempt: number;
  readonly error: string | null;
  readonly costUsd: number;
}

export interface ProbeFacts {
  /** The spec version the probes measured (the run's latest with boards). */
  readonly specVersion: number;
  readonly fill: readonly BeatFill[];
  readonly overlaps: readonly LabelOverlap[];
  readonly texts: readonly BoardText[];
  readonly thin: readonly ThinBeat[];
}

/**
 * The beginner-clarity measures on the run's latest spec (`beginnerClarity`, step c of the
 * simpler-beginner plan). Report only. Each list holds the offending items so the report can
 * name them.
 */
export interface ClarityFacts {
  readonly level: string;
  /** The level's term budget (`NEW_TERM_LIMITS`); null at expert, which has none. */
  readonly termLimit: number | null;
  /** Glossary terms the video's beats introduce, its own name aside. */
  readonly termsIntroduced: readonly string[];
  /** Terms a narration names that no beat introduces, `<term> (<beat>)`. */
  readonly termsNotDeclared: readonly string[];
  /** Glossary terms the ending card names that the video never introduced. */
  readonly endingCardTerms: readonly string[];
  /** Tags the beat's narration never speaks, `<beat>: "<tag>" (<words missing>)`. */
  readonly tagsNotSpoken: readonly string[];
  /** Beats the plan marks as showing example numbers. */
  readonly exampleNumberBeats: readonly string[];
  readonly boards: number;
  readonly boardsShowingExample: number;
  /** Which rule counted them: the plan's literals (step d), else the running-example proxy. */
  readonly exampleSource: 'exampleValues' | 'mentionsExample';
}

export interface RunFacts {
  readonly id: number;
  /** A part's place (1-based); null for a single video or a multi-part video's parent. */
  readonly partIndex: number | null;
  readonly status: string;
  readonly pipelineStep: string;
  readonly lastError: string | null;
  readonly createdAtMs: number;
  /** Which gates the run approves itself when nothing blocks (`settings.autoApprove`). */
  readonly autoApprove: Readonly<Record<string, boolean>>;
  readonly runStatus: readonly RunStatusFact[];
  readonly gates: readonly GateEventFact[];
  /** `warn` log lines on the run. */
  readonly warnings: readonly string[];
  readonly jobs: readonly JobFact[];
  readonly calls: readonly CallFact[];
  /** Every finished curate step's report, oldest first. */
  readonly curate: readonly CuratorReport[];
  readonly generate: readonly GenerateOutput[];
  readonly repairs: readonly RepairOutput[];
  /** Each fallback a finished step of the run took (`number_dropped`), by stage. */
  readonly fallbacks: readonly { readonly stage: string; readonly code: string }[];
  /** Advisory warning codes the beat sheet and scenes gates show (e.g. `hook_repeated`). */
  readonly gateWarningCodes: readonly string[];
  /** The gate the run waits at, with what blocks it. */
  readonly waiting: { readonly gate: string; readonly blocking: readonly string[] } | null;
  /** The plan's length for this video (or part), and the run's configured range. */
  readonly targetSec: number | null;
  readonly rangeSec: { readonly min: number; readonly max: number };
  readonly exportSec: number | null;
  /** Beats of the exported (or latest) spec: planned seconds and timed span. */
  readonly beats: readonly { beatId: string; targetSec: number; spanSec: number | null }[];
  readonly probes: ProbeFacts | null;
  /** Why `probes` is null (no spec yet, no boards or timing yet, layout failed); null when measured. */
  readonly probeGap: string | null;
  readonly clarity: ClarityFacts | null;
  /** Why `clarity` is null (no spec or script yet, no research glossary); null when measured. */
  readonly clarityGap: string | null;
}

export interface VideoFacts {
  /** 1-based place in the batch (0 for an ad-hoc `--runs` report). */
  readonly index: number;
  readonly title: string;
  readonly series: string;
  readonly rootRunId: number;
  /** The root first, then its parts in order. */
  readonly runs: readonly RunFacts[];
  /** Calls with no run made while this video ran (the Asset drafter), by role. */
  readonly runlessCalls: readonly CallFact[];
  /** Wall clock from the run's creation to its last status change. */
  readonly wallMs: number;
}
