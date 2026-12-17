import type { ExplanationLevel } from '../config/video.ts';
import type { CuratorOwner, IssueSeverity } from '../curator/issue.ts';
import { DIRECTOR_PROBLEM_CODES } from '../director/checks.ts';
import { ORIGINALITY_CODES } from '../reference/originality.ts';
import { RESEARCH_ISSUE_CODES } from '../research/checks.ts';
import { RESEARCH_GATE_CODES } from '../research/gate.ts';
import { SCRIPT_PROBLEM_CODES } from '../script/context.ts';
import { SPEC_WARNING_CODES } from '../spec/integrity/issue.ts';

/**
 * One table rates every check code (reliability-1, fix 1), with two columns:
 * - `repair`: whether the agent whose check raises it retries on it. A code with `repair` is
 *   the reason for a repair turn and fails the answer on the last attempt; one without is
 *   `soft` (listed in a repair turn, never the reason for one). Codes only the Curator or a gate
 *   raises have no agent check, so their column is unused.
 * - `gate`: at the beat sheet (G2), the scenes gate (G3) and the draft gate (G4), `blocking`
 *   stops auto-approve (and goes to the Curator's repair loop when its owner can repair it);
 *   `advisory` is a warning or a badge. At G3 and G4 a plan rule is advisory whatever this
 *   column says: the beat sheet decided it (`laterGateSeverity`).
 * Validity codes (`VALIDITY_CHECK_CODES`: the spec renders broken) are blocking everywhere, and
 * `ADVISORY_ROUND_1_CODES` are advisory everywhere but still repaired once by the Curator.
 * Validation errors are always blocking and need no entry. A code not in the table is repaired
 * and blocking (a test keeps the table complete, so that never happens by accident).
 */

export type CheckSeverity = IssueSeverity | Readonly<Record<ExplanationLevel, IssueSeverity>>;

export interface CheckRating {
  /** The producing agent retries on it (otherwise the issue is soft in its check). */
  readonly repair: boolean;
  /** Blocking or advisory at G2, G3 and G4 (plan rules: advisory at G3 and G4). */
  readonly gate: CheckSeverity;
}

/**
 * The spec is broken where these are found: an event that acts on nothing or plays hidden, an
 * element placed where its mode has no room. Repaired, and blocking at every gate.
 */
export const VALIDITY_CHECK_CODES = [
  'child_before_container',
  'release_without_lock',
  'recover_without_reject',
  'route_moves_exceed_stops',
  'morph_without_change',
  'unknown_zone',
  'unknown_layout_mode',
  'events_under_ending_card',
  'pin_unresolved',
] as const;

/**
 * Repaired by the agent that raises them, advisory at the gates: board craft the Generator is
 * held to but the renderer draws acceptably anyway, `off_angle` (the Director must fix it, a
 * person may keep a context beat) and `hook_number_repeated` (a person may keep a callback).
 */
export const REPAIRED_ADVISORY_CHECK_CODES = [
  'off_angle',
  // A hook number said again later: usually a deliberate callback (topics-1 runs 10 and 11), so
  // the Curator badges it instead of blocking; the Scriptwriter still repairs one it raises.
  'hook_number_repeated',
  // Spec and registry.
  'transition_on_continuing_beat',
  'scan_too_short',
  'draw_cut_short',
  'pattern_format_mismatch',
  'pattern_layout_conflict',
  // Layout.
  'too_many_elements',
  'layout_mode_ignored',
  'connector_crosses',
  // The Generator's beat, screen-text and cross-board checks (the post-pass retries on these).
  'focus_missing',
  'beat_without_motion',
  'beat_without_change',
  'zoom_from_unplanned',
  'element_without_enter',
  'events_share_word',
  'board_too_busy',
  'highlight_everything',
  'pattern_repeated_on_focus',
  'static_beats',
  'label_term_too_early',
] as const;

/**
 * Never retried by the agent that raises them, advisory at the gates: judgement calls and what
 * reads well enough. A few are still asked for once by the Curator (`ADVISORY_ROUND_1_CODES`).
 */
export const ADVISORY_CHECK_CODES = [
  // Research gate: shown at the top of G1, never stopping it.
  'sources_many',
  'source_thin',
  'angle_not_covered',
  // Fallbacks: a research number dropped on the Researcher's last attempt, a planned new term
  // dropped on the Scriptwriter's and an undeclared one its narration names declared by code (or
  // left over budget, the simpler-beginner plan, step a); a board split onto a
  // fresh board or kept with layout issues after the Generator's last repair (G3 badges); a
  // tag on its last answer snapped to the script's text or removed (reliability-3).
  'number_dropped',
  'term_dropped',
  'term_declared',
  'term_over_budget',
  'board_split',
  'board_kept_best',
  'board_kept_earlier',
  'tag_snapped',
  'tag_removed',
  // Plan and script judgement calls.
  'hook_repeated',
  'narration_describes_visuals',
  'topic_term_unclear',
  // A tag the beat's narration never says: advisory at the gates, and the Scriptwriter never
  // fails its own answer on one (50 over 9 videos on topics-1), but the Curator's first round
  // asks for it (`ADVISORY_ROUND_1_CODES`; the simpler-beginner plan, step e).
  'tag_not_spoken',
  // A glossary term the ending card names that no beat introduced: a guardrail, never repaired.
  'ending_term_not_introduced',
  // Drawn as a placeholder (the final refuses it on its own).
  'unknown_asset',
  // Small but readable: at least the theme's icon at the readable board scale.
  'key_element_too_small',
  'subtitle_word_too_wide',
  // The Curator's own checks.
  'focus_colour_off_focus',
  'ok_element_rejected',
  'pattern_recently_used',
  'video_over_target',
  'readability_low',
] as const;

/** Repaired and blocking codes raised by the renderer's checks (layout, HUD, screen text, assets, Curator). */
export const RENDERER_BLOCKING_CHECK_CODES = [
  'text_too_small',
  'text_too_small_on_screen',
  'text_truncated',
  'overlap',
  'text_covered',
  'avoid_zone',
  'overlay_overlap',
  'script_text_missing',
  'script_text_changed',
  'screen_number_not_in_notes',
  'source_missing_on_screen',
  'beat_over_target',
  'video_out_of_range',
  // A bracket over parts that the layout can only draw over its whole target.
  'bracket_spans_other_parts',
  // A tag pinned to an element that hosts no pins (a stat card): it reads as a property of it.
  'pin_host_refused',
  // Asset requests (P1C.12): soft on the Generator's last attempt only, where code settles them.
  'asset_without_request',
  'asset_request_known',
  'asset_request_unused',
  'asset_request_closest',
  'asset_requests_per_beat',
  'asset_requests_per_video',
] as const;

/** Codes whose gate rating depends on the run's level (clarity, which blocks at beginner). */
export const LEVEL_CHECK_CODES: Readonly<
  Record<string, Readonly<Record<ExplanationLevel, IssueSeverity>>>
> = {
  term_shown_late: { beginner: 'blocking', intermediate: 'advisory', expert: 'advisory' },
};

/**
 * Advisory code findings the Curator's **first** repair round asks their owner to fix anyway are
 * `ADVISORY_ROUND_1_REPAIRS` (`curator/repair.ts`, which also says what fields such a fix may
 * change): the code-side twin of a review category's `CategoryRule.repairAdvisory` (the
 * simpler-beginner plan, step e). Their severity is untouched, so `blockingKeys` ignores them: a
 * round that fixes only one of these still ends `clean`, and one that declines leaves it as a
 * gate badge. Round 2 is for what still blocks, so a tag the Scriptwriter declined once is not
 * asked for again.
 */

/**
 * Codes a run setting rates per finding, outside this table: `sources_disagree` blocks or warns
 * as the run's `research.disagreementBlocks` says, finding by finding.
 */
export const SETTING_RATED_CHECK_CODES = ['sources_disagree'] as const;

/**
 * Plan codes about truth and copying rather than the plan's shape: research ids, numbers and
 * incidents not in the notes, a reference video's names or title. Not plan rules: they block at
 * G3 and G4 too, whoever wrote the text.
 */
export const PLAN_ACCURACY_CODES: readonly string[] = [
  'unknown_fact',
  'mixed_system_numbers',
  'incident_not_in_notes',
  'incident_source_missing',
  'number_not_in_notes',
  // An invented number read as a measurement: unmarked, already in the notes, or under a source
  // line that credits a publisher for it (step d).
  'example_value_not_marked',
  'example_value_in_notes',
  'example_value_with_source',
  ...ORIGINALITY_CODES,
];

const PLAN_ACCURACY: ReadonlySet<string> = new Set(PLAN_ACCURACY_CODES);

/**
 * The plan's rules: the Director's checks (less `PLAN_ACCURACY_CODES`) and the spec warning
 * about the plan's layout modes. Rated by their `gate` column at G2; advisory at G3 and G4
 * (`laterGateSeverity`).
 */
export const PLAN_RULE_CODES: readonly string[] = [
  ...DIRECTOR_PROBLEM_CODES.filter((code) => !PLAN_ACCURACY.has(code)),
  'layout_mode_not_allowed',
];

const SETTING_RATED: ReadonlySet<string> = new Set(SETTING_RATED_CHECK_CODES);
const VALIDITY: ReadonlySet<string> = new Set(VALIDITY_CHECK_CODES);
const PLAN_RULES: ReadonlySet<string> = new Set(PLAN_RULE_CODES);
const SCRIPT_CODES: ReadonlySet<string> = new Set(SCRIPT_PROBLEM_CODES);

const REPAIRED_BLOCKING: CheckRating = { repair: true, gate: 'blocking' };

/** Families whose codes are repaired and blocking unless a list above says otherwise. */
const DEFAULT_FAMILIES: readonly (readonly string[])[] = [
  RESEARCH_ISSUE_CODES,
  RESEARCH_GATE_CODES,
  DIRECTOR_PROBLEM_CODES,
  SCRIPT_PROBLEM_CODES,
  SPEC_WARNING_CODES,
  RENDERER_BLOCKING_CHECK_CODES,
];

const rated = (codes: readonly string[], rating: CheckRating): [string, CheckRating][] =>
  codes.map((code) => [code, rating]);

/** The table: every check code with its two columns. Later entries win over the defaults. */
export const CHECK_RATINGS: Readonly<Record<string, CheckRating>> = Object.fromEntries([
  ...rated(
    DEFAULT_FAMILIES.flat().filter((code) => !SETTING_RATED.has(code)),
    REPAIRED_BLOCKING,
  ),
  ...rated(VALIDITY_CHECK_CODES, REPAIRED_BLOCKING),
  ...rated(REPAIRED_ADVISORY_CHECK_CODES, { repair: true, gate: 'advisory' }),
  ...rated(ADVISORY_CHECK_CODES, { repair: false, gate: 'advisory' }),
  ...Object.entries(LEVEL_CHECK_CODES).map(([code, gate]): [string, CheckRating] => [
    code,
    { repair: true, gate },
  ]),
]);

/** A code's rating; a code not in the table is repaired and blocking. */
export function checkRating(code: string): CheckRating {
  return CHECK_RATINGS[code] ?? REPAIRED_BLOCKING;
}

/** Whether the agent whose check raises this code retries on it (else the issue is soft). */
export function repairsOn(code: string): boolean {
  return checkRating(code).repair;
}

/** A code's rating at the gates (G2; G3 and G4 through `laterGateSeverity`), at a level. */
export function gateSeverity(code: string, level: ExplanationLevel): IssueSeverity {
  const { gate } = checkRating(code);
  return typeof gate === 'string' ? gate : gate[level];
}

/**
 * Whether a finding is a plan rule: a plan rule code on the plan (one the script shares,
 * `source_label_bare`, only where the plan says it, not in the script).
 */
export function isPlanRule(code: string, owner: CuratorOwner): boolean {
  return PLAN_RULES.has(code) && (owner === 'director' || !SCRIPT_CODES.has(code));
}

/**
 * A finding's rating at the scenes and draft gates (the Curator): a plan rule is advisory (the
 * beat sheet decided it), a validity code blocking, the rest as at the gates.
 */
export function laterGateSeverity(
  code: string,
  level: ExplanationLevel,
  owner: CuratorOwner,
): IssueSeverity {
  if (VALIDITY.has(code)) return 'blocking';
  if (isPlanRule(code, owner)) return 'advisory';
  return gateSeverity(code, level);
}

/**
 * Whether a code says the spec renders broken (`VALIDITY_CHECK_CODES`). Read by the plain review
 * screen to put the worst finding on a beat first (the simple-review plan, step 4).
 */
export function isValidityCode(code: string): boolean {
  return VALIDITY.has(code);
}
