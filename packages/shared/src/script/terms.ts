import { foldTerm } from '../director/checks.ts';

/**
 * Matching glossary terms in narration and titles, and finding the topic's main term. A term
 * matches whole words in any case, each word singular or inflected ("token buckets", "fails
 * closed", "rate limiter" for "Rate limiters"), with spaces or hyphens between them.
 */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** An inflection a term's word may carry ("buckets", "fails closed", "limiters"). */
const INFLECTION = '(?:s|es|ed|ing)?';

/**
 * A plural term word made singular, so the singular matches too ("limiters" → "limiter",
 * "indexes" → "index").
 */
function singular(word: string): string {
  if (word.length > 4 && word.endsWith('xes')) return word.slice(0, -2);
  return word.length > 3 && word.endsWith('s') && !/(?:ss|us|is)$/.test(word)
    ? word.slice(0, -1)
    : word;
}

/**
 * The forms a term can be said in (pure). Plans and glossaries write alternatives: "multiplexing
 * / event loop" (a slash with spaces around it) and "round trip (RTT)" (a parenthesised alias),
 * so either side names the term. A slash inside a word ("I/O", "TCP/IP") is part of the term.
 */
export function termForms(term: string): string[] {
  const forms = term.split(/\s+\/\s+/).flatMap((part) => {
    const alias = /^(.*?)\(([^)]+)\)(.*)$/.exec(part);
    return alias ? [`${alias[1]} ${alias[3]}`, alias[2]!] : [part];
  });
  const clean = forms.map((f) => f.replace(/\s+/g, ' ').trim()).filter((f) => f.length > 0);
  return clean.length > 0 ? [...new Set(clean)] : [term];
}

/**
 * Whether a text names a term in any of its forms (`termForms`): case-insensitive, whole words,
 * each word inflected or not.
 */
export function mentionsTerm(text: string, term: string): boolean {
  return termForms(term).some((form) => mentionsForm(text, form));
}

function mentionsForm(text: string, form: string): boolean {
  const words = foldTerm(form)
    .split(' ')
    .map((w) => escapeRegExp(singular(w)) + INFLECTION)
    .join('[\\s-]+');
  return new RegExp(`(?<![\\p{L}\\d])${words}(?![\\p{L}\\d])`, 'iu').test(text);
}

const wordCount = (term: string) => foldTerm(term).split(' ').length;

/** The longest of some terms (by words), the first on a tie; undefined for none. */
function longest(terms: readonly string[]): string | undefined {
  return terms.reduce<string | undefined>(
    (best, term) => (best === undefined || wordCount(term) > wordCount(best) ? term : best),
    undefined,
  );
}

/**
 * A topic's main term, and whether it is `clear`: a glossary term, or a short noun phrase of the
 * topic title. Not clear when the title gave no short noun phrase and its subject is a guess
 * (`topicSubjectOf`); the check that the script names it is then advisory.
 */
export interface MainTerm {
  readonly term: string;
  readonly clear: boolean;
}

/**
 * The topic's main term: the longest of the topic's subject and the glossary terms that the
 * video title (the plan's `meta.title`) names (the subject wins a tie, then glossary order), else
 * the subject. The plan has no main-term field of its own. The subject is what the topic title is
 * about (`topicSubjectOf`: "How Redis works" → "Redis"). Pure.
 */
export function mainTermOf(
  title: string,
  topicTitle: string,
  glossary: readonly string[],
): MainTerm {
  const subject = topicSubjectOf(topicTitle, glossary);
  const term = longest([subject.term, ...glossary].filter((t) => mentionsTerm(title, t)));
  return term === undefined || term === subject.term ? subject : { term, clear: true };
}

/** The main term alone (`mainTermOf`). */
export function mainTerm(title: string, topicTitle: string, glossary: readonly string[]): string {
  return mainTermOf(title, topicTitle, glossary).term;
}

/** Words that open a topic as a question ("how", "what is", "why does"). */
const LEADING_FRAMING =
  /^(?:how|what|what's|why|when|where|who|which|understanding|explaining|inside)(?:\s+(?:is|are|does|do|did|can|was|were|a|an|the))*\s+/i;

/** Words that close a topic as a question or a frame ("works", "explained"). */
const TRAILING_FRAMING = /\s+(?:works?|explained|really works?|under the hood)$/i;

/**
 * Verbs a topic title's clause turns on ("indexes make queries fast", "caches fail"): the
 * subject ends before the first. Only words that are rarely nouns in a tech title ("stores",
 * "limits" and "caches" are left out).
 */
const MAIN_VERBS = new Set(
  (
    'work works make makes keep keeps handle handles help helps let lets use uses get gets ' +
    'find finds avoid avoids prevent prevents turn turns become becomes fail fails break ' +
    'breaks decide decides choose chooses stay stays is are was were do does can will should'
  ).split(' '),
);

/** Words a capped subject does not end on ("consistent hashing in" → "consistent hashing"). */
const TRAILING_FUNCTION_WORDS =
  /\s+(?:a|an|the|in|of|for|with|and|or|to|on|at|by|from|across|into|over|between|per|via|within|without|under)$/i;

/** A main term longer than this is a clause, not a term a narration can say in passing. */
export const MAX_SUBJECT_WORDS = 3;

/**
 * What a topic title is about (pure): the longest glossary term it names (case-insensitive,
 * plural or singular: "indexes" names "index"), else its noun phrase: the title without its
 * question and framing words, cut before its main verb ("How database indexes make queries fast"
 * → "database indexes", "How Redis works" → "Redis", "What is a tokenizer?" → "tokenizer"). A
 * phrase still longer than `MAX_SUBJECT_WORDS` is cut to that many words and is not `clear`.
 */
export function topicSubjectOf(topicTitle: string, glossary: readonly string[] = []): MainTerm {
  const named = longest(glossary.filter((term) => mentionsTerm(topicTitle, term)));
  if (named !== undefined) return { term: named, clear: true };
  const framed = topicTitle
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(LEADING_FRAMING, '')
    .replace(TRAILING_FRAMING, '')
    .trim();
  const words = framed.split(/\s+/).filter((w) => w.length > 0);
  const verb = words.findIndex((w, i) => i > 0 && MAIN_VERBS.has(w.toLowerCase()));
  const phrase = verb > 0 ? words.slice(0, verb) : words;
  if (phrase.length === 0) return { term: topicTitle.trim(), clear: false };
  if (phrase.length <= MAX_SUBJECT_WORDS) return { term: phrase.join(' '), clear: true };
  let capped = phrase.slice(0, MAX_SUBJECT_WORDS).join(' ');
  while (TRAILING_FUNCTION_WORDS.test(capped)) capped = capped.replace(TRAILING_FUNCTION_WORDS, '');
  return { term: capped, clear: false };
}

/** The subject alone (`topicSubjectOf`). */
export function topicSubject(topicTitle: string, glossary: readonly string[] = []): string {
  return topicSubjectOf(topicTitle, glossary).term;
}
