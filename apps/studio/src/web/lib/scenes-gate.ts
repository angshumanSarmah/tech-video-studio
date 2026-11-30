import {
  feedbackAbout,
  outcomeLine,
  regenerateRunsLine,
  type BeatScript,
  type Evidence,
  type FeedbackAbout,
  type FixField,
  type GateBadge,
  type GateDto,
  type RegenerateOutcome,
  type VideoSpec,
} from '@explainer-studio/shared';

/**
 * Pure helpers for G3, the scenes gate (Phase 1D U5): one row per beat (its script, still and
 * badges), the findings a path names on a beat, a badge's evidence as text, a beat regenerate's
 * fields and what it runs, and the outcome lines of the last one.
 */

export interface BadgeCounts {
  readonly blocking: number;
  readonly advisory: number;
}

export interface SceneBeat {
  readonly beatId: string;
  readonly index: number;
  readonly intent: string;
  readonly chapterTitle: string | null;
  readonly script: BeatScript | null;
  /** Data-dir path of the beat's still of this version; null while none shows it. */
  readonly stillPath: string | null;
  /** What the still was drawn from (its URL version): changes only when it is drawn again. */
  readonly stillVersion: string | null;
  readonly badges: readonly GateBadge[];
  readonly counts: BadgeCounts;
}

export function badgeCounts(badges: readonly GateBadge[]): BadgeCounts {
  const blocking = badges.filter((b) => b.severity === 'blocking').length;
  return { blocking, advisory: badges.length - blocking };
}

/** Every beat of the spec, in story order, with what the gate shows about it. */
export function sceneBeats(spec: VideoSpec, gate: Pick<GateDto, 'badges' | 'stills'>): SceneBeat[] {
  const chapters = new Map(spec.story.chapters.map((c) => [c.id, c.title]));
  return spec.story.beats.map((beat, index) => {
    const badges = gate.badges.filter((b) => b.beatId === beat.id);
    const still = gate.stills.find((s) => s.beatId === beat.id);
    return {
      beatId: beat.id,
      index,
      intent: beat.intent,
      chapterTitle: chapters.get(beat.chapterId) ?? null,
      script: spec.script?.find((s) => s.beatId === beat.id) ?? null,
      stillPath: still?.path ?? null,
      stillVersion: still?.version ?? null,
      badges,
      counts: badgeCounts(badges),
    };
  });
}

/** Badges on the whole video (no beat). */
export function videoBadges(badges: readonly GateBadge[]): GateBadge[] {
  return badges.filter((b) => b.beatId === null);
}

/**
 * The beat a finding's path names in this spec (`$.script[2].narration`, `$.scenes[4]...`,
 * `$.story.beats[1]`), or null for one about the whole video.
 */
export function beatOfIssuePath(spec: VideoSpec, path: string): string | null {
  const match = /^\$\.(script|scenes|story\.beats)\[(\d+)\]/.exec(path);
  if (!match) return null;
  const i = Number(match[2]);
  switch (match[1]) {
    case 'script':
      return spec.script?.[i]?.beatId ?? null;
    case 'scenes':
      return spec.scenes?.[i]?.beatId ?? null;
    default:
      return spec.story.beats[i]?.id ?? null;
  }
}

/** A finding as a decision returns it: an edit's checks carry a code, a 400's issues may not. */
export interface ShownIssue {
  readonly path: string;
  readonly message: string;
  readonly code?: string;
}

/** Findings grouped by the beat their path names; `null` holds the rest. */
export function issuesByBeat<T extends { readonly path: string }>(
  spec: VideoSpec,
  issues: readonly T[],
): Map<string | null, T[]> {
  const byBeat = new Map<string | null, T[]>();
  for (const issue of issues) {
    const beatId = beatOfIssuePath(spec, issue.path);
    byBeat.set(beatId, [...(byBeat.get(beatId) ?? []), issue]);
  }
  return byBeat;
}

/** One evidence item as the badge shows it: where it is, then what it quotes or cites. */
export function evidenceLine(evidence: Evidence): string {
  switch (evidence.kind) {
    case 'label':
      return `label on ${evidence.elementId}: “${evidence.quote}”`;
    case 'fact':
      return evidence.quote ? `${evidence.id}: “${evidence.quote}”` : evidence.id;
    case 'number':
      return evidence.id;
    case 'stat_card':
      return `stat card: “${evidence.quote}”`;
    default:
      return `${evidence.kind}: “${evidence.quote}”`;
  }
}

/** A tag as drawn: a leading or trailing space shown as "␣" (the board does the same). */
export function shownTag(tag: string): string {
  const lead = /^\s+/.exec(tag)?.[0].length ?? 0;
  const trail = /\s+$/.exec(tag)?.[0].length ?? 0;
  if (lead + trail === 0 || tag.trim() === '') return tag;
  return `${'␣'.repeat(lead)}${tag.trim()}${'␣'.repeat(trail)}`;
}

/** What a beat regenerate changes: the narration, the board, or both. */
export type RegenerateChoice = FeedbackAbout;

export const REGENERATE_CHOICES: readonly { value: RegenerateChoice; label: string }[] = [
  { value: 'narration', label: 'Narration' },
  { value: 'board', label: 'Board' },
  { value: 'both', label: 'Both' },
];

/** The choice preselected for a note (`feedbackAbout`), as the CLI suggests it. */
export function suggestedChoice(feedback: string): RegenerateChoice {
  return feedbackAbout(feedback);
}

export function choiceFields(choice: RegenerateChoice): FixField[] {
  return choice === 'both' ? ['narration', 'board'] : [choice];
}

/** "Regenerating b2 (board): runs the Generator, then a Curator review of the beat." */
export function regenerateLine(beatId: string, choice: RegenerateChoice): string {
  return regenerateRunsLine(beatId, choiceFields(choice));
}

export interface OutcomeLine {
  readonly changed: boolean;
  readonly beatId: string;
  /** "↻ b2 board: changed", "✗ b2 board: unchanged: the Generator returned the same board". */
  readonly text: string;
}

/** The last beat regenerate's outcome, one line per request (the CLI prints the same). */
export function outcomeLines(regenerated: RegenerateOutcome | null): OutcomeLine[] {
  return (regenerated?.requests ?? []).map((r) => ({
    changed: r.outcome === 'changed',
    beatId: r.beatId,
    text: `${r.outcome === 'changed' ? '↻' : '✗'} ${outcomeLine(r)}`,
  }));
}
