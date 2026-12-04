import type { ExplanationLevel } from '../config/video.ts';
import type { IssueSeverity } from '../curator/issue.ts';
import { DIRECTOR_PROBLEM_CODES } from '../director/checks.ts';
import { RESEARCH_ISSUE_CODES } from '../research/checks.ts';
import { RESEARCH_GATE_CODES } from '../research/gate.ts';
import { SCRIPT_PROBLEM_CODES } from '../script/context.ts';
import { SPEC_WARNING_CODES } from '../spec/integrity/issue.ts';

/**
 * One severity per check code (reliability-1, fix 1). Every place that judges a finding reads
 * this table, so no code is hard in one place and advisory in another:
 * - an agent's check (Researcher, Director, Scriptwriter, Generator): a `blocking` code is the
 *   reason for a repair turn and fails the answer on the last attempt; an `advisory` one is
 *   `soft` (listed in a repair turn, never the reason for one);
 * - the gates and the Curator: `blocking` stops auto-approve (and goes to the Curator's repair
 *   loop when its owner can repair it); `advisory` is a warning or a badge.
 * Validation errors are always blocking and need no entry. A code not in the table is blocking
 * (a test keeps the table complete, so that never happens by accident).
 *
 * Blocking: what the viewer cannot read or sees hidden, numbers and facts not in the notes or
 * not as written, missing attribution, copies of a reference video, beats far over their length,
 * and every rule the plan and the script are written to. Advisory: board craft the renderer
 * draws acceptably anyway (a busy board, a line crossing a card, an element small but readable,
 * a draw cut short), repeats of recent videos' hooks and patterns, and judgement calls.
 */

export type CheckSeverity = IssueSeverity | Readonly<Record<ExplanationLevel, IssueSeverity>>;

/** Every advisory code, by where it is raised. */
export const ADVISORY_CHECK_CODES = [
  // Research gate: shown at the top of G1, never stopping it.
  'sources_many',
  'source_thin',
  'angle_not_covered',
  // Plan and script judgement calls.
  'hook_repeated',
  'narration_describes_visuals',
  'topic_term_unclear',
  // Spec and registry: the renderer draws these acceptably.
  'transition_on_continuing_beat',
  'unknown_asset',
  'child_before_container',
  'recover_without_reject',
  'release_without_lock',
  'scan_too_short',
  'draw_cut_short',
  'route_moves_exceed_stops',
  'morph_without_change',
  'pattern_format_mismatch',
  'pattern_layout_conflict',
  // Layout: room and placement the board still reads with.
  'too_many_elements',
  'unknown_zone',
  'unknown_layout_mode',
  'layout_mode_ignored',
  'connector_crosses',
  'key_element_too_small',
  'subtitle_word_too_wide',
  // Board craft (the Generator's beat, screen-text and cross-board checks).
  'focus_missing',
  'beat_without_motion',
  'beat_without_change',
  'zoom_from_unplanned',
  'element_without_enter',
  'events_share_word',
  'events_under_ending_card',
  'board_too_busy',
  'highlight_everything',
  'pattern_repeated_on_focus',
  'static_beats',
  'label_term_too_early',
  // The Curator's own checks.
  'focus_colour_off_focus',
  'ok_element_rejected',
  'pattern_recently_used',
  'video_over_target',
  'readability_low',
] as const;

/** Blocking codes raised by the renderer's checks (layout, HUD, screen text, assets, Curator). */
export const RENDERER_BLOCKING_CHECK_CODES = [
  'text_too_small',
  'text_too_small_on_screen',
  'text_truncated',
  'overlap',
  'text_covered',
  'avoid_zone',
  'pin_unresolved',
  'overlay_overlap',
  'script_text_missing',
  'script_text_changed',
  'screen_number_not_in_notes',
  'source_missing_on_screen',
  'beat_over_target',
  'video_out_of_range',
  'hook_number_repeated',
  // Asset requests (P1C.12): soft on the Generator's last attempt only, where code settles them.
  'asset_without_request',
  'asset_request_known',
  'asset_request_unused',
  'asset_request_closest',
  'asset_requests_per_beat',
  'asset_requests_per_video',
] as const;

/** Codes whose severity depends on the run's level (clarity, which blocks at beginner). */
export const LEVEL_CHECK_CODES: Readonly<
  Record<string, Readonly<Record<ExplanationLevel, IssueSeverity>>>
> = {
  term_shown_late: { beginner: 'blocking', intermediate: 'advisory', expert: 'advisory' },
};

/**
 * Codes a run setting rates per finding, outside this table: `sources_disagree` blocks or warns
 * as the run's `research.disagreementBlocks` says, finding by finding.
 */
export const SETTING_RATED_CHECK_CODES = ['sources_disagree'] as const;

const ADVISORY: ReadonlySet<string> = new Set(ADVISORY_CHECK_CODES);
const SETTING_RATED: ReadonlySet<string> = new Set(SETTING_RATED_CHECK_CODES);

const BLOCKING_FAMILIES: readonly (readonly string[])[] = [
  RESEARCH_ISSUE_CODES,
  RESEARCH_GATE_CODES,
  DIRECTOR_PROBLEM_CODES,
  SCRIPT_PROBLEM_CODES,
  SPEC_WARNING_CODES,
  RENDERER_BLOCKING_CHECK_CODES,
];

/** The table: every check code with its severity. */
export const CHECK_SEVERITY: Readonly<Record<string, CheckSeverity>> = Object.fromEntries([
  ...BLOCKING_FAMILIES.flat()
    .filter((code) => !ADVISORY.has(code) && !SETTING_RATED.has(code))
    .map((code): [string, CheckSeverity] => [code, 'blocking']),
  ...ADVISORY_CHECK_CODES.map((code): [string, CheckSeverity] => [code, 'advisory']),
  ...Object.entries(LEVEL_CHECK_CODES),
]);

/** A check code's severity at a level; a code not in the table is blocking. */
export function checkSeverity(code: string, level: ExplanationLevel): IssueSeverity {
  const rated = CHECK_SEVERITY[code];
  if (rated === undefined) return 'blocking';
  return typeof rated === 'string' ? rated : rated[level];
}

/** Whether a finding with this code is advisory at this level. */
export function isAdvisoryCode(code: string, level: ExplanationLevel): boolean {
  return checkSeverity(code, level) === 'advisory';
}
