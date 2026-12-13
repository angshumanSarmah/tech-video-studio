import {
  containsPhrase,
  foldTerm,
  NEW_TERM_LIMITS,
  planOfSpec,
  termSpend,
  mentionsTerm,
  undeclaredScriptTerms,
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
 * They are measured on the run's latest spec with a script. Two of them are the measurements
 * behind later steps of the plan: the tags are step (e)'s `tag_not_spoken` check counted before
 * it exists, and the example count reads step (d)'s `exampleValues` the moment that field lands
 * (`exampleLiterals`), falling back to the `mentionsExample` proxy until then.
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

/**
 * Words a tag may draw without the narration saying them: grammar, not terms. The measure is
 * about a term the viewer reads and never hears, so determiners, quantifiers, pronouns,
 * prepositions, conjunctions and auxiliaries are free, and so are the everyday numbers
 * (`numberMentions` treats one to three the same way). "Link down" counts as spoken once the
 * narration says "link".
 */
const TAG_STOPWORDS = new Set(
  (
    'a an the this that these those its their our your you it they ' +
    'all any both each either every few many more most much neither no none one two three ' +
    'other same several some such ' +
    'about above across against along among and around at after back before below beneath ' +
    'beside between by down during for from in inside into near of off on onto or out outside ' +
    'over past per so than then through to toward towards under up via vs while with within ' +
    'without ' +
    'be been is are was were do does did has have had can may might must should will would get gets'
  ).split(' '),
);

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
 * them after the last gloss, with nothing to go on.
 */
function endingCardTerms(spec: VideoSpec, ctx: ClarityContext): string[] {
  const { ending } = spec.story;
  const texts = [...(ending.specCard?.lines ?? []), ...(ending.cta ? [ending.cta] : [])];
  if (texts.length === 0) return [];
  const spend = spendOf(spec, ctx);
  const known = (folded: string) => spend.introduced.has(folded) || spend.free.has(folded);
  const out = new Map<string, string>();
  for (const text of texts) {
    for (const { term } of ctx.glossary) {
      const folded = foldTerm(term);
      if (known(folded) || out.has(folded)) continue;
      if (containsPhrase(text, term, { plural: true })) out.set(folded, term);
    }
  }
  return [...out.values()];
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
 * viewer reads but never hears. A tag counts as spoken when the narration names every content
 * word of it (`mentionsTerm`: whole words, any case, singular or inflected). Small joining words
 * are free, and so is a number: narration carries no digits (`digits_in_narration`), so "429" is
 * said as words and a digit tag would always read as unspoken.
 */
function tagsNotSpoken(script: readonly { beatId: string; narration: string; tags: string[] }[]) {
  const out: string[] = [];
  for (const beat of script) {
    for (const tag of beat.tags) {
      const missing = contentWords(tag).filter((word) => !mentionsTerm(beat.narration, word));
      if (missing.length > 0) out.push(`${beat.beatId}: "${tag}" (${missing.join(', ')})`);
    }
  }
  return out;
}

function contentWords(tag: string): string[] {
  return tag
    .split(/[^\p{L}\d]+/u)
    .filter(
      (word) => word.length > 0 && !TAG_STOPWORDS.has(word.toLowerCase()) && !/^\d+$/.test(word),
    );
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
