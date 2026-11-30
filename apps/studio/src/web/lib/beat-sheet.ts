import {
  TARGET_LENGTH_TOLERANCE,
  type BeatEdit,
  type Chapter,
  type DirectorPlan,
  type GateIssue,
  type MissingPrimitiveRequest,
  type RunDetailDto,
  type StoryBeat,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the G2 beat-sheet view (Phase 1D U4): the plan's videos (one, or each part)
 * with their length against target, chapters with their beats, what each beat does in the story,
 * the backlog requests and findings that belong on a card, and a card's values with its edit.
 */

export interface IndexedBeat {
  readonly beat: StoryBeat;
  /** Its index in `story.beats` (what a finding's path names). */
  readonly index: number;
}

export interface PlanVideo {
  /** Null for a single video. */
  readonly part: number | null;
  readonly title: string | null;
  readonly mainIdea: string | null;
  /** What the plan says it runs; null when a single video names none. */
  readonly targetSec: number | null;
  /** Its beats' seconds together. */
  readonly plannedSec: number;
  readonly chapters: { readonly chapter: Chapter; readonly beats: IndexedBeat[] }[];
}

/** The plan as videos: the whole plan, or each part with its own beats and target. */
export function planVideos(plan: DirectorPlan, seconds: (beat: StoryBeat) => number): PlanVideo[] {
  const indexed = plan.story.beats.map((beat, index) => ({ beat, index }));
  const video = (ids: readonly string[] | null) => {
    const beats = ids ? indexed.filter((b) => ids.includes(b.beat.id)) : indexed;
    return {
      plannedSec: beats.reduce((sum, b) => sum + seconds(b.beat), 0),
      chapters: chaptersOf(plan.story.chapters, beats),
    };
  };
  if (!plan.parts) {
    return [
      {
        part: null,
        title: null,
        mainIdea: null,
        targetSec: plan.meta.targetLengthSec ?? null,
        ...video(null),
      },
    ];
  }
  return plan.parts.map((p) => ({
    part: p.part,
    title: p.title,
    mainIdea: p.mainIdea,
    targetSec: p.targetLengthSec,
    ...video(p.beatIds),
  }));
}

/** Chapters in the order their beats come, each with its beats. */
function chaptersOf(chapters: readonly Chapter[], beats: readonly IndexedBeat[]) {
  const groups: { chapter: Chapter; beats: IndexedBeat[] }[] = [];
  for (const b of beats) {
    const last = groups.at(-1);
    if (last?.chapter.id === b.beat.chapterId) last.beats.push(b);
    else {
      const chapter = chapters.find((c) => c.id === b.beat.chapterId) ?? {
        id: b.beat.chapterId,
        title: b.beat.chapterId,
      };
      groups.push({ chapter, beats: [b] });
    }
  }
  return groups;
}

export type LengthState = 'ok' | 'over' | 'under' | 'unknown';

/** Planned seconds against the target, within the Director's ±10% tolerance. */
export function lengthState(plannedSec: number, targetSec: number | null): LengthState {
  if (targetSec === null) return 'unknown';
  const slack = targetSec * TARGET_LENGTH_TOLERANCE;
  if (plannedSec > targetSec + slack) return 'over';
  if (plannedSec < targetSec - slack) return 'under';
  return 'ok';
}

/** The length the run asks for: its fixed length, else the configured range. */
export function lengthRule(run: Pick<RunDetailDto, 'settings' | 'resolvedSettings'>): string {
  const fixed = run.settings.lengthOverrideSec;
  if (fixed !== undefined) return `fixed at ${fixed} s`;
  const { lengthMinSec, lengthMaxSec } = run.resolvedSettings.video;
  return `${lengthMinSec}–${lengthMaxSec} s`;
}

/** What a beat does in the story beyond its intent, as short labels. */
export function beatRoles(plan: DirectorPlan, beat: StoryBeat): string[] {
  const { plantedQuestion: q, rejectedAlternative: r } = plan.story;
  const roles: string[] = [];
  if (beat.hookNumberIds?.length) roles.push('hook');
  if (q?.beatId === beat.id) roles.push('plants the question');
  if (q?.payoffBeatId === beat.id) roles.push('pays off the question');
  if (r?.beatId === beat.id) roles.push('rejected alternative');
  if (r?.chosenBeatId === beat.id) roles.push('chosen design');
  if (beat.continuesPrevious) roles.push('continues the board');
  return roles;
}

/**
 * The plan's missing-primitive requests on the beats they stand in for: a request names the
 * primitive or pattern used instead (`fallbackUsed`), so it goes on each beat that suggests that
 * pattern. Requests no beat suggests are listed for the video.
 */
export function requestsByBeat(plan: DirectorPlan): {
  readonly byBeat: Map<string, MissingPrimitiveRequest[]>;
  readonly unplaced: MissingPrimitiveRequest[];
} {
  const byBeat = new Map<string, MissingPrimitiveRequest[]>();
  const unplaced: MissingPrimitiveRequest[] = [];
  for (const request of plan.story.missingPrimitiveRequests) {
    const beats = plan.story.beats.filter((b) =>
      b.suggestedPatternIds.includes(request.fallbackUsed),
    );
    if (beats.length === 0) unplaced.push(request);
    for (const b of beats) byBeat.set(b.id, [...(byBeat.get(b.id) ?? []), request]);
  }
  return { byBeat, unplaced };
}

/** The beat index a finding's path names (`$.story.beats[3]…`), else null. */
export function beatIndexOf(path: string): number | null {
  const match = /^\$\.story\.beats\[(\d+)\]/.exec(path);
  return match ? Number(match[1]) : null;
}

/** Findings by the beat index they name; the rest stay in the top band only. */
export function issuesByBeat(
  issues: readonly (GateIssue & { readonly severity: 'blocking' | 'warning' })[],
): Map<number, (GateIssue & { severity: 'blocking' | 'warning' })[]> {
  const byBeat = new Map<number, (GateIssue & { severity: 'blocking' | 'warning' })[]>();
  for (const issue of issues) {
    const index = beatIndexOf(issue.path);
    if (index !== null) byBeat.set(index, [...(byBeat.get(index) ?? []), issue]);
  }
  return byBeat;
}

/** A card's shown values: the plan's, with its unsaved edit over them. */
export function beatValues(beat: StoryBeat, edit: BeatEdit | undefined) {
  return { intent: edit?.intent ?? beat.intent, targetSec: edit?.targetSec ?? beat.targetSec };
}
