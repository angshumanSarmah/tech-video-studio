import type { StepFallback } from '../domain/fallbacks.ts';
import type { DirectorPlan } from '../director/plan.ts';
import type { BeatScriptInput } from '../spec/script.ts';
import { toJsonPath } from '../spec/validate.ts';
import { mentionsTerm } from './terms.ts';

/**
 * The Scriptwriter's last attempt (topics-1 run 2, "H3"): a term the plan asks a beat to
 * introduce (`newTerms`) that its narration never names is dropped from that beat instead of
 * failing the run, as the Researcher drops a number it cannot verify. Each beat is judged on its
 * own, so a term the plan lists on several beats stays only where the script does name it: never
 * introduced, it leaves every later beat's list too. The spec is then assembled from the plan
 * without those terms (`assembleScriptedSpec`), so the Curator's term checks (`term_shown_late`,
 * `new_term_missing`) never re-raise what the Scriptwriter was allowed to drop. Pure.
 */

/** A planned term the script does not name, and the beat it was planned on. */
export interface DroppedTerm {
  readonly beatId: string;
  readonly term: string;
  /** The term's path in the plan (`$.story.beats[i].newTerms[j]`). */
  readonly path: string;
  /** Another beat whose narration does name it, if any (the term moves there, not away). */
  readonly namedIn: string | null;
}

/** The planned terms a script leaves unnamed on the beat that was to introduce them. */
export function missingPlanTerms(
  plan: DirectorPlan,
  script: readonly BeatScriptInput[],
): DroppedTerm[] {
  const narrations = new Map(script.map((beat) => [beat.beatId, beat.narration]));
  return plan.story.beats.flatMap((beat, i) => {
    const narration = narrations.get(beat.id);
    // No script for the beat: beat coverage is a validation error, not a term to drop.
    if (narration === undefined) return [];
    return beat.newTerms.flatMap((term, j) =>
      mentionsTerm(narration, term)
        ? []
        : [
            {
              beatId: beat.id,
              term,
              path: toJsonPath(['story', 'beats', i, 'newTerms', j]),
              namedIn: namedIn(plan, narrations, term, beat.id),
            },
          ],
    );
  });
}

/** Another beat that both plans the term and names it (so the video still introduces it). */
function namedIn(
  plan: DirectorPlan,
  narrations: ReadonlyMap<string, string>,
  term: string,
  except: string,
): string | null {
  const beat = plan.story.beats.find(
    (b) =>
      b.id !== except &&
      b.newTerms.includes(term) &&
      mentionsTerm(narrations.get(b.id) ?? '', term),
  );
  return beat?.id ?? null;
}

/**
 * The plan with every unnamed planned term taken off its beat (`missingPlanTerms`). A plan whose
 * script names every term comes back as it was; running it twice changes nothing.
 */
export function withoutMissingTerms(
  plan: DirectorPlan,
  script: readonly BeatScriptInput[],
): DirectorPlan {
  const dropped = missingPlanTerms(plan, script);
  if (dropped.length === 0) return plan;
  const perBeat = new Map<string, Set<string>>();
  for (const d of dropped) {
    const terms = perBeat.get(d.beatId) ?? new Set<string>();
    terms.add(d.term);
    perBeat.set(d.beatId, terms);
  }
  return {
    ...plan,
    story: {
      ...plan.story,
      beats: plan.story.beats.map((beat) => {
        const drop = perBeat.get(beat.id);
        if (!drop) return beat;
        return { ...beat, newTerms: beat.newTerms.filter((term) => !drop.has(term)) };
      }),
    },
  };
}

/** What each drop did and what a person may want to do about it (`term_dropped` fallbacks). */
export function termDropFallbacks(dropped: readonly DroppedTerm[]): StepFallback[] {
  return dropped.map((d) => ({
    code: 'term_dropped' as const,
    path: d.path,
    message: droppedMessage(d),
  }));
}

function droppedMessage(d: DroppedTerm): string {
  const where = d.namedIn
    ? ` Beat ${d.namedIn} does name it, so the video introduces it there.`
    : ' No beat names it, so the video does not introduce it at all.';
  return (
    `Beat ${d.beatId} was to introduce "${d.term}" but its narration never names it, and the ` +
    `Scriptwriter's repairs did not fix it, so the term was dropped from the beat.${where} ` +
    "To keep it, regenerate the beat's narration with a note asking for the term and its plain " +
    'meaning.'
  );
}
