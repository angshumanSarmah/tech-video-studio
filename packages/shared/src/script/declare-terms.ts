import type { ExplanationLevel } from '../config/video.ts';
import { termSpend } from '../director/checks.ts';
import type { DirectorPlan } from '../director/plan.ts';
import type { StepFallback } from '../domain/fallbacks.ts';
import type { BeatScriptInput } from '../spec/script.ts';
import { toJsonPath } from '../spec/validate.ts';
import { foldTerm } from '../text/phrase.ts';
import { mentionsTerm } from './terms.ts';

/**
 * The Scriptwriter's last attempt (topics-1 run 2, "Routing engine"): a glossary term the
 * narration names that no beat of the plan introduces (`term_not_declared`) is settled by code
 * instead of failing the run. When the video's term budget (`termSpend`) still has room, the term
 * is declared on the beat that first names it, so the video introduces what the viewer hears (a
 * `term_declared` fallback); when the budget is full, nothing is declared and the term is left as
 * it is (a `term_over_budget` fallback), since code cannot pay for a term the video has no slot
 * for. Either way the run goes on, and a person can regenerate the beat's narration.
 *
 * A declared term is the plan's from then on: the Curator asks the beat for a concept headline
 * ("<term> = <plain meaning>", `headline_not_concept`) and for the term to be shown in time
 * (`term_shown_late`), both repairable at gate 3. Pure.
 */

/** What the term fallbacks read: the research glossary, the topic's title and the level. */
export interface DeclareTermsContext {
  readonly glossary: readonly { readonly term: string; readonly plainMeaning: string }[];
  readonly topicTitle: string;
  readonly level: ExplanationLevel;
}

/** A glossary term a narration names that no beat introduces, and what code did about it. */
export interface TermDeclaration {
  /** The beat whose narration first names it. */
  readonly beatId: string;
  readonly term: string;
  /** The glossary's plain words for it (what the narration may say instead). */
  readonly plainMeaning: string;
  /** Whether the budget had room: declared on the beat, else left undeclared. */
  readonly declared: boolean;
  /** The level's term limit, for the fallback's message. */
  readonly limit: number;
  /**
   * Where it applies: the term's place in the beat's `newTerms` when declared, the narration that
   * names it when the budget was full.
   */
  readonly path: string;
}

/**
 * Every glossary term a narration names that no beat of the plan introduces, in the order the
 * video says them, each marked `declared` while the budget has room. The count starts from what
 * the plan already spends (`termSpend`: the terms its beats introduce and the ones its prose only
 * leans on, the topic's own name aside), counting a term this script names in the prose only
 * once. At the expert level there is no budget and nothing to settle.
 */
export function undeclaredScriptTerms(
  plan: DirectorPlan,
  script: readonly BeatScriptInput[],
  ctx: DeclareTermsContext,
): TermDeclaration[] {
  const spend = termSpend(plan, {
    glossary: ctx.glossary.map((g) => g.term),
    topicTitle: ctx.topicTitle,
    level: ctx.level,
  });
  const { limit } = spend;
  if (!Number.isFinite(limit)) return [];
  const beatIndex = new Map(plan.story.beats.map((beat, i) => [beat.id, i]));
  const found: { beatId: string; term: string; plainMeaning: string }[] = [];
  const seen = new Set<string>();
  for (const beat of script) {
    for (const { term, plainMeaning } of ctx.glossary) {
      const folded = foldTerm(term);
      if (seen.has(folded) || spend.free.has(folded) || spend.introduced.has(folded)) continue;
      if (!mentionsTerm(beat.narration, term)) continue;
      seen.add(folded);
      // A beat with no plan beat cannot introduce anything (beat coverage is a spec error).
      if (beatIndex.has(beat.beatId)) found.push({ beatId: beat.beatId, term, plainMeaning });
    }
  }
  // The prose-named terms this script does not name itself still hold their slots.
  const heldElsewhere = [...spend.named.keys()].filter((folded) => !seen.has(folded)).length;
  let spent = spend.introduced.size + heldElsewhere;
  return found.map((f) => {
    const declared = spent < limit;
    if (declared) spent += 1;
    const i = beatIndex.get(f.beatId)!;
    const path = declared
      ? toJsonPath(['story', 'beats', i, 'newTerms', plan.story.beats[i]!.newTerms.length])
      : toJsonPath(['script', script.findIndex((b) => b.beatId === f.beatId), 'narration']);
    return { ...f, declared, limit, path };
  });
}

/**
 * The plan with every undeclared term the budget had room for added to the beat that names it
 * (`undeclaredScriptTerms`). A plan that introduces every term its narration names comes back as
 * it was; running it twice changes nothing.
 */
export function withDeclaredTerms(
  plan: DirectorPlan,
  script: readonly BeatScriptInput[],
  ctx: DeclareTermsContext,
): DirectorPlan {
  const declared = undeclaredScriptTerms(plan, script, ctx).filter((d) => d.declared);
  if (declared.length === 0) return plan;
  const perBeat = new Map<string, string[]>();
  for (const d of declared) perBeat.set(d.beatId, [...(perBeat.get(d.beatId) ?? []), d.term]);
  return {
    ...plan,
    story: {
      ...plan.story,
      beats: plan.story.beats.map((beat) => {
        const add = perBeat.get(beat.id);
        return add ? { ...beat, newTerms: [...beat.newTerms, ...add] } : beat;
      }),
    },
  };
}

/** What each term did and what a person may want to do about it (step fallbacks). */
export function termDeclareFallbacks(terms: readonly TermDeclaration[]): StepFallback[] {
  return terms.map((t) => ({
    code: t.declared ? ('term_declared' as const) : ('term_over_budget' as const),
    path: t.path,
    message: declaredMessage(t),
  }));
}

function declaredMessage(t: TermDeclaration): string {
  const named =
    `Beat ${t.beatId}'s narration names "${t.term}", which no beat of the plan introduces, and ` +
    "the Scriptwriter's repairs did not fix it, so ";
  return t.declared
    ? named +
        'code introduced it on that beat: the video now explains what it says. The beat needs a ' +
        `concept headline ("${t.term} = ${t.plainMeaning}"), which the Curator asks for. To say ` +
        "it in plain words instead, regenerate the beat's narration with a note."
    : named +
        `the video already names its ${t.limit} terms, so it was left undeclared: the viewer ` +
        "hears a term the video never explains. Regenerate the beat's narration with a note " +
        `asking for plain words ("${t.plainMeaning}"), or drop another term.`;
}
