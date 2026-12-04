/**
 * What-ifs for `eval replay-generator`: what the same saved Generator answers would have met
 * under other settings, without calling a model. Theme what-ifs re-run `generatorCheck` with a
 * theme whose safe-area bands are changed (more room for the board); probes search for the
 * smallest change that clears the layout codes, or redraw a continuing beat as a fresh board.
 * Names only (no imports), so the CLI's argument parser can read them.
 */
export const THEME_WHAT_IFS = ['hudTight', 'hudHead', 'allBands', 'allBandsGutter48'] as const;
export type ThemeWhatIf = (typeof THEME_WHAT_IFS)[number];

/**
 * - `extraH`: px of board height needed (taken from the subtitle band, then the HUD band).
 * - `gutter`: the widest side gutter that clears the layout codes.
 * - `head2`: layout codes with tight bands and room for a two-line headline.
 * - `fresh`: a continuing beat drawn on a fresh board carrying only what it references.
 */
export const PROBE_WHAT_IFS = ['extraH', 'gutter', 'head2', 'fresh'] as const;
export type ProbeWhatIf = (typeof PROBE_WHAT_IFS)[number];

export const WHAT_IF_NAMES = [...THEME_WHAT_IFS, ...PROBE_WHAT_IFS] as const;
export type WhatIfName = (typeof WHAT_IF_NAMES)[number];

/** `--what-if all`: every what-if (the original scratch tool's output). */
export const ALL_WHAT_IFS = 'all';
