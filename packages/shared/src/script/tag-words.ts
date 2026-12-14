import { stemWord } from '../text/terms.ts';

/**
 * Whether a beat's narration says the words of a tag (the simpler-beginner plan, steps c and e).
 * A tag the narration never says is a term the viewer reads and never hears, which is the single
 * largest source of unheard vocabulary in a beginner video (topics-1: about 5 a video). One
 * matcher, used by the eval report's clarity measure and by the `tag_not_spoken` check, so the
 * baseline and the check can never drift apart. Pure.
 */

/**
 * Words a tag may draw without the narration saying them: grammar, not terms. Determiners,
 * quantifiers, pronouns, prepositions, conjunctions and auxiliaries are free, and so are the
 * everyday numbers (`numberMentions` treats one to three the same way), the degree words a tag
 * leans on ("too much traffic" is said once the narration says "traffic") and question words.
 * "Link down" counts as spoken once the narration says "link".
 */
export const TAG_STOPWORDS: ReadonlySet<string> = new Set(
  (
    'a an the this that these those its their our your you it they ' +
    'all any both each either every few many more most much neither no none one two three ' +
    'other same several some such ' +
    'about above across against along among and around at after back before below beneath ' +
    'beside between by down during for from in inside into near of off on onto or out outside ' +
    'over past per so than then through to toward towards under up via vs while with within ' +
    'without ' +
    'be been is are was were do does did has have had can may might must should will would get gets ' +
    'again also always just never not now often only quite still too very what when which who why'
  ).split(' '),
);

/**
 * A tag's content words: what is left after grammar (`TAG_STOPWORDS`) and after any word carrying
 * a digit. Numbers are free because narration carries no digits at all
 * (`digits_in_narration`): a "429" tag is said as "four twenty-nine" and a "2M" tag as "two
 * million", so a word with a digit in it would always read as unspoken. A number a tag repeats
 * from its beat's stat card has its own check (`tag_repeats_stat_card`).
 */
export function tagContentWords(tag: string): string[] {
  return tag
    .split(/[^\p{L}\d]+/u)
    .filter(
      (word) => word.length > 0 && !TAG_STOPWORDS.has(word.toLowerCase()) && !/\d/.test(word),
    );
}

/**
 * The tag's content words this narration never says, in the words the tag writes them. A word
 * counts as spoken when the narration says any form of it: whole words, any case, compared by
 * stem (`stemWord`), so a tag reading "CHECKOUT FAILING" over "checkout failed" is spoken, and so
 * are "local limits" over "rate limiter" and "message retrieved" over "retrieve". The viewer who
 * hears the word in another form has still heard it. Empty when the beat speaks every one.
 */
export function unspokenTagWords(narration: string, tag: string): string[] {
  const spoken = new Set(wordsOf(narration).map(fold));
  return tagContentWords(tag).filter((word) => !spoken.has(fold(word.toLowerCase())));
}

/** A text's word tokens, lower case: letters and digits, everything else a break. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word.length > 0);
}

/** One word, plural folded then stemmed, so every form of it has the same key. */
function fold(word: string): string {
  const singular =
    word.length > 3 && word.endsWith('s') && !/(?:ss|us|is)$/.test(word) ? word.slice(0, -1) : word;
  return stemWord(singular);
}
