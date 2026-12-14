import {
  foldTerm,
  NEW_TERM_LIMITS,
  planOfSpec,
  termSpend,
  undeclaredScriptTerms,
  unexplainedEndingTerms,
  unspokenTagWords,
  type ExplanationLevel,
  type VideoSpec,
} from '@explainer-studio/shared';
import type { BoardText } from '@explainer-studio/renderer/catalog';
import type { ClarityFacts } from './facts.ts';

/**
 * The beginner-clarity measures of the eval report (the simpler-beginner plan, step c): how many
 * terms a finished video introduces, how many it names without introducing, whether it shows a
 * concrete example, what the ending card says that was never explained, and which tags the
 * narration never speaks. Report only, like the U8 probes: no agent, check or repair reads them,
 * and nothing here changes a run. Pure, so the tests build a spec by hand.
 *
 * They are measured on the run's latest spec with a script. Two of them share their matcher with
 * a check built after them, so the baseline stays the thing the check measures: the tags with
 * `tag_not_spoken` and the ending card with `ending_term_not_introduced` (step e). The example
 * count reads step (d)'s `exampleValues` the moment that field lands (`exampleLiterals`),
 * falling back to the `mentionsExample` proxy until then.
 */

/** What the measures read besides the spec: the research glossary, the topic and the level. */
export interface ClarityContext {
  readonly glossary: readonly { readonly term: string; readonly plainMeaning: string }[];
  readonly topicTitle: string;
  readonly level: ExplanationLevel;
  /** The boards' texts, as the U8 probe measured them; none when the spec has no boards yet. */
  readonly boards: readonly BoardText[];
  /** The plan's example literals (`exampleLiterals`); empty before step (d) adds the field. */
  readonly exampleLiterals: readonly string[];
}

export function beginnerClarity(spec: VideoSpec, ctx: ClarityContext): ClarityFacts {
  const script = spec.script ?? [];
  const limit = NEW_TERM_LIMITS[ctx.level];
  return {
    level: ctx.level,
    termLimit: Number.isFinite(limit) ? limit : null,
    termsIntroduced: introducedTerms(spec, ctx),
    termsNotDeclared: notDeclared(spec, ctx),
    endingCardTerms: endingCardTerms(spec, ctx),
    tagsNotSpoken: tagsNotSpoken(script),
    exampleNumberBeats: spec.story.beats.filter((b) => b.exampleNumbers).map((b) => b.id),
    boards: ctx.boards.length,
    ...boardsShowingExample(ctx),
  };
}

/** The glossary terms the video's beats introduce, the topic's own name aside (`termSpend`). */
function introducedTerms(spec: VideoSpec, ctx: ClarityContext): string[] {
  const spend = spendOf(spec, ctx);
  const byFolded = new Map(ctx.glossary.map((g) => [foldTerm(g.term), g.term]));
  return [...spend.introduced].map((folded) => byFolded.get(folded) ?? folded);
}

/**
 * Terms the narration names that no beat introduces, as `<term> (<beat>)`. Empty at the expert
 * level, which has no term budget and so no notion of a term the video owes the viewer.
 */
function notDeclared(spec: VideoSpec, ctx: ClarityContext): string[] {
  if (!spec.script) return [];
  return undeclaredScriptTerms(planOfSpec(spec), spec.script, ctx).map(
    (t) => `${t.term} (${t.beatId})`,
  );
}

/**
 * Glossary terms the ending card names that no beat of the video introduces: the viewer reads
 * them after the last gloss, with nothing to go on. The same matcher as the advisory
 * `ending_term_not_introduced` check (step e), so the baseline and the check cannot drift.
 */
function endingCardTerms(spec: VideoSpec, ctx: ClarityContext): string[] {
  const found = unexplainedEndingTerms(spec.story.ending, spendOf(spec, ctx), ctx.glossary);
  return found.map((f) => f.term);
}

function spendOf(spec: VideoSpec, ctx: ClarityContext) {
  return termSpend(planOfSpec(spec), {
    glossary: ctx.glossary.map((g) => g.term),
    topicTitle: ctx.topicTitle,
    level: ctx.level,
  });
}

/**
 * Tags whose words the beat's narration never says, as `<beat>: "<tag>" (<words>)`: a term the
 * viewer reads but never hears. The same matcher as the `tag_not_spoken` check (step e;
 * `unspokenTagWords`), so this baseline is what the check now finds.
 */
function tagsNotSpoken(script: readonly { beatId: string; narration: string; tags: string[] }[]) {
  const out: string[] = [];
  for (const beat of script) {
    for (const tag of beat.tags) {
      const missing = unspokenTagWords(beat.narration, tag);
      if (missing.length > 0) out.push(`${beat.beatId}: "${tag}" (${missing.join(', ')})`);
    }
  }
  return out;
}

/**
 * How many boards show a concrete example: the plan's example literals drawn word for word when
 * it marks any (step d), else the proxy of a board text sharing a word with the running example.
 */
function boardsShowingExample(ctx: ClarityContext) {
  const byLiteral = ctx.exampleLiterals.length > 0;
  return {
    exampleSource: byLiteral ? ('exampleValues' as const) : ('mentionsExample' as const),
    boardsShowingExample: ctx.boards.filter((b) => (byLiteral ? b.showsExample : b.mentionsExample))
      .length,
  };
}
