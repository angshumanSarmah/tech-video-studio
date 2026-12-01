import {
  effectiveTiming,
  type GateDto,
  type RenderableVideoSpec,
  type RunDetailDto,
  type VideoSpec,
} from '@explainer-studio/shared';
import { beatOfIssuePath } from './scenes-gate.ts';

/**
 * Pure helpers for G4, the draft gate (Phase 1D U6): the chapter and beat markers under the
 * player (from the spec's timing), the beat at a playback time, the final's blockers with the
 * beats they name, and where the final render stands once G4 is approved.
 */

/** A span of the video as the marker bar draws it (percentages of the whole). */
export interface MarkerSpan {
  readonly startSec: number;
  readonly endSec: number;
  readonly leftPct: number;
  readonly widthPct: number;
}

export interface BeatMarker extends MarkerSpan {
  readonly beatId: string;
  readonly chapterId: string;
}

export interface ChapterMarker extends MarkerSpan {
  readonly chapterId: string;
  readonly title: string;
}

export interface DraftMarkers {
  readonly durationSec: number;
  readonly beats: readonly BeatMarker[];
  readonly chapters: readonly ChapterMarker[];
}

/**
 * Where each beat and chapter sits on the draft. A beat's span runs from its start to the next
 * beat's (its scene stays on screen through a gap or landing hold), the last to the video's end,
 * as the draft's clips tile it. Without a timing layer the renderer's estimate is used.
 */
export function draftMarkers(spec: VideoSpec): DraftMarkers {
  const timing = effectiveTiming(spec as RenderableVideoSpec);
  const durationSec = Math.max(timing.endSec, 0.001);
  const span = (startSec: number, endSec: number): MarkerSpan => ({
    startSec,
    endSec,
    leftPct: (startSec / durationSec) * 100,
    widthPct: ((endSec - startSec) / durationSec) * 100,
  });
  const chapterOf = new Map(spec.story.beats.map((b) => [b.id, b.chapterId]));
  const beats = timing.beats.map((beat, i) => ({
    beatId: beat.beatId,
    chapterId: chapterOf.get(beat.beatId) ?? '',
    ...span(beat.startSec, timing.beats[i + 1]?.startSec ?? timing.endSec),
  }));
  const chapters = spec.story.chapters.flatMap((chapter) => {
    const own = beats.filter((b) => b.chapterId === chapter.id);
    const first = own[0];
    const last = own.at(-1);
    return first && last
      ? [{ chapterId: chapter.id, title: chapter.title, ...span(first.startSec, last.endSec) }]
      : [];
  });
  return { durationSec, beats, chapters };
}

/** The beat on screen at `sec` (the last one before the end at the very end). */
export function beatAtSec(markers: DraftMarkers, sec: number): string | null {
  const beat = markers.beats.find((b) => sec >= b.startSec && sec < b.endSec);
  return beat?.beatId ?? markers.beats.at(-1)?.beatId ?? null;
}

/** A final blocker as the gate shows it: never its JSON path (that goes in a tooltip). */
export interface BlockerItem {
  readonly path: string | null;
  readonly code: string | null;
  readonly message: string;
}

/** `$.scenes[3].elements[1].props.asset [unknown_asset] Unknown asset "x".` */
const PATH_LINE = /^(\$\S*) \[([A-Za-z0-9_]+)\] ([\s\S]*)$/;

/**
 * A blocker line as the worker writes it (`finalRenderBlockers`): a check's finding is
 * `<path> [<code>] <message>`, split here so the page names the item instead of showing the
 * path; any other line is its own message.
 */
export function parseBlockerLine(line: string): BlockerItem {
  const match = PATH_LINE.exec(line);
  return match
    ? { path: match[1]!, code: match[2]!, message: match[3]! }
    : { path: null, code: null, message: line };
}

/** "Missing asset x (…)." / "Missing logo logo_x (…)." / "Asset x failed to load: …". */
const ASSET_LINE = /^(?:Missing (?:asset|logo) (\S+) \(|Asset (\S+) failed to load:)/;

export interface FinalBlocker extends BlockerItem {
  /** The beats it names: its path's beat, or every beat whose board draws the asset it names. */
  readonly beatIds: readonly string[];
}

/** The final's blockers with their beats, for links that seek the player there. */
export function finalBlockers(spec: VideoSpec, lines: readonly string[]): FinalBlocker[] {
  return lines.map((line) => {
    const item = parseBlockerLine(line);
    if (item.path) {
      const beatId = beatOfIssuePath(spec, item.path);
      return { ...item, beatIds: beatId ? [beatId] : [] };
    }
    const match = ASSET_LINE.exec(line);
    const id = match?.[1] ?? match?.[2];
    return { ...item, beatIds: id ? beatsDrawing(spec, id) : [] };
  });
}

/** Beats whose own board names `id` as a value (an asset or a logo slot). */
function beatsDrawing(spec: VideoSpec, id: string): string[] {
  const quoted = JSON.stringify(id);
  return (spec.scenes ?? []).filter((s) => JSON.stringify(s).includes(quoted)).map((s) => s.beatId);
}

/** Where the final stands after G4: rendering (with its job), exported, failed, or not yet. */
export type FinalState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'rendering'; readonly jobId: number | null }
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly error: string | null }
  | { readonly kind: 'stopped' };

export function finalState(
  run: Pick<RunDetailDto, 'status' | 'pipelineStep' | 'timeline' | 'lastError'>,
): FinalState {
  if (run.status === 'done') return { kind: 'done' };
  if (run.pipelineStep !== 'final') return { kind: 'waiting' };
  if (run.status === 'failed') return { kind: 'failed', error: run.lastError };
  if (run.status === 'cancelled' || run.status === 'paused') return { kind: 'stopped' };
  const step = run.timeline.find((s) => s.step === 'final');
  return { kind: 'rendering', jobId: step?.attempts.at(-1)?.jobId ?? null };
}

/** "1:05" for a playback time or a length: whole seconds down, as media players show them. */
export function formatClock(sec: number): string {
  const whole = Math.max(0, Math.floor(sec));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The draft's URL version: the subject it was rendered from, so a new draft reloads the player. */
export function draftVersion(gate: Pick<GateDto, 'subject'>): number | undefined {
  return gate.subject?.id;
}
