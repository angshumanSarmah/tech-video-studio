import { containsPhrase, foldTerm } from '../text/phrase.ts';
import type { Ending } from '../spec/story.ts';
import type { TermSpend } from './checks.ts';

/**
 * Glossary terms the ending card names that no beat of the video introduces (the simpler-beginner
 * plan, steps c and e): the viewer reads them after the last gloss, with nothing to go on. One
 * matcher, used by the eval report's clarity measure and by the advisory
 * `ending_term_not_introduced` guardrail, so the baseline and the check cannot drift. Pure.
 *
 * "Introduced" is what the term budget counts as spent on a beat (`TermSpend.introduced`, from
 * `newTerms`), plus the topic's own name (`free`), which the opening beats must say anyway
 * (`topic_not_defined`). A term the plan's prose only leans on is not introduced, so a card
 * naming it is still a term the viewer never met; counting that prose is the budget's job
 * (`too_many_new_terms`). The caller passes the spend it already computed, so this module stays
 * out of the Director's check graph.
 */

/** A glossary entry the card may name, with the words a gloss would use. */
export interface EndingGlossaryEntry {
  readonly term: string;
  readonly plainMeaning: string;
}

/** A term the ending card names, with where it is written. */
export interface UnexplainedEndingTerm {
  readonly term: string;
  readonly plainMeaning: string;
  /** Path into the plan or spec: `story.ending.specCard.lines[i]`, or `story.ending.cta`. */
  readonly path: (string | number)[];
  /** The line or CTA that names it. */
  readonly text: string;
}

/**
 * Every glossary term the ending card names that the video never introduced, in the order the
 * card writes them, each reported once (at the first line that names it).
 */
export function unexplainedEndingTerms(
  ending: Ending,
  spend: Pick<TermSpend, 'introduced' | 'free'>,
  glossary: readonly EndingGlossaryEntry[],
): UnexplainedEndingTerm[] {
  const texts: { readonly path: (string | number)[]; readonly text: string }[] = [
    ...(ending.specCard?.lines ?? []).map((text, i) => ({
      path: ['story', 'ending', 'specCard', 'lines', i],
      text,
    })),
    ...(ending.cta ? [{ path: ['story', 'ending', 'cta'], text: ending.cta }] : []),
  ];
  const known = (folded: string) => spend.introduced.has(folded) || spend.free.has(folded);
  const found = new Set<string>();
  const out: UnexplainedEndingTerm[] = [];
  for (const { path, text } of texts) {
    for (const { term, plainMeaning } of glossary) {
      const folded = foldTerm(term);
      if (known(folded) || found.has(folded)) continue;
      if (!containsPhrase(text, term, { plural: true })) continue;
      found.add(folded);
      out.push({ term, plainMeaning, path, text });
    }
  }
  return out;
}
