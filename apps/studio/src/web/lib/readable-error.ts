import { beatName, findingLabel } from './gate-view.ts';

/** A JSON path in an error's text: `$.script[1].narration`, `$.story.beats[0]` (never "$0.75"). */
const JSON_PATH = /\$(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])+/g;

/**
 * An agent's answer that failed its checks, as the LLM client words it; a one-beat answer (the
 * Generator's) names its beat: "generator output is still invalid after 2 repair attempts (beat
 * beat4):".
 */
const INVALID_HEAD =
  /^(\w+) output is still invalid after \d+ repair attempts?(?: \(beat (\S+)\))?:$/;

/** Lists of a one-beat answer (`$.elements[1]`), named by the beat the failure names. */
const ANSWER_ITEMS: Record<string, string> = {
  elements: 'element',
  events: 'event',
  patterns: 'pattern',
  missingAssetRequests: 'asset request',
  missingPrimitiveRequests: 'primitive request',
};
const ANSWER_ITEM_PATH = /^\$\.([A-Za-z]+)\[(\d+)\]/;

/** The beat a failure's first line names (a one-beat answer), else null. */
function headBeat(text: string): string | null {
  return INVALID_HEAD.exec(text.split('\n')[0]?.trim() ?? '')?.[2] ?? null;
}

/**
 * A path as a reviewer reads it: a one-beat answer's item by its beat ("beat4 · element 2",
 * "Element 2" when no beat is named), anything else as the gates name findings.
 */
function pathLabel(path: string, beatIds: readonly string[], beat: string | null): string {
  const item = ANSWER_ITEM_PATH.exec(path);
  const noun = item ? ANSWER_ITEMS[item[1]!] : undefined;
  if (item && noun) {
    const label = `${noun} ${Number(item[2]) + 1}`;
    return beat ? `${beatName(beat)} · ${label}` : label.charAt(0).toUpperCase() + label.slice(1);
  }
  return findingLabel(path, { beats: beatIds, script: beatIds, scenes: beatIds });
}

/**
 * An error as a reviewer reads it: every JSON path in it named as the gates name findings
 * (`findingLabel`): "- $.script[1].narration: …" → "- Beat b2 · narration: …"; a one-beat
 * answer's paths by the beat its first line names ("- $.elements[1]…" → "- beat4 · element 2").
 * `beatIds` are the run's plan beat ids (`RunDto.beatIds`), which the per-beat lists follow;
 * without them a beat is named by its number. Keep the raw text for a tooltip.
 */
export function readableError(text: string, beatIds: readonly string[] = []): string {
  const beat = headBeat(text);
  return text.replace(JSON_PATH, (path) => pathLabel(path, beatIds, beat));
}

/** How long a run's error summary may be (the Runs row clamps it to 2 lines as well). */
export const ERROR_SUMMARY_MAX_CHARS = 160;

/** The agent behind each call role, as the pages name it. */
const AGENT_NAMES: Record<string, string> = {
  researcher: 'Researcher',
  director: 'Director',
  scriptwriter: 'Scriptwriter',
  generator: 'Generator',
  curator: 'Curator',
  analyst: 'Analyst',
  reference: 'Reference analyst',
  asset: 'Asset drafter',
  metadata: 'Metadata',
};

interface Issue {
  readonly path: string;
  readonly message: string;
  readonly advisory: boolean;
}

/** "- $.scenes[3]: (advisory) The board…" → its path, message and whether it is advisory. */
function parseIssue(line: string): Issue | null {
  const match = /^- (\$\S*?): (\(advisory\) )?(.*)$/.exec(line);
  if (!match) return null;
  return { path: match[1]!, advisory: match[2] !== undefined, message: match[3]! };
}

/** The beat an issue is about: its per-beat list's id (by number without ids), else the head's. */
function issueBeat(path: string, beatIds: readonly string[], head: string | null): string | null {
  const match = /^\$(?:\.story)?\.(beats|script|scenes)\[(\d+)\]/.exec(path);
  if (!match) return ANSWER_ITEM_PATH.test(path) ? head : null;
  const n = Number(match[2]);
  return beatIds[n] ?? `beat ${n + 1}`;
}

/** What a known failure says, in a few words; `beat` is null when the issue names none. */
interface Rule {
  readonly test: RegExp;
  /** The phrase for `count` such issues on one beat; `possessive` is "beat4's" or null. */
  readonly phrase: (m: RegExpExecArray, count: number, possessive: string | null) => string;
  /** Whether the phrase already names its beat (else " in beat4" is added once). */
  readonly namesBeat?: boolean;
}

const RULES: readonly Rule[] = [
  {
    test: /only fits at (\d+)%.*?readable needs (\d+)%/,
    phrase: (m, _n, of) => `${of ?? 'the'} board didn't fit (${m[1]}% of the ${m[2]}% needed)`,
    namesBeat: true,
  },
  {
    test: /tag is not one of this beat's script items/,
    phrase: (_m, n) => (n === 1 ? "a tag wasn't a script item" : `${n} tags weren't script items`),
  },
  {
    test: /sentence \d+ has (\d+) words/,
    phrase: (m, n) => (n === 1 ? `a sentence ran long (${m[1]} words)` : `${n} sentences ran long`),
  },
];

/** The first sentence or clause of a message, cut short. */
function gist(message: string): string {
  const first = message.split(/(?<=[.;])\s|:\s/)[0] ?? message;
  const text = first.replace(/[.;]$/, '');
  return text.length > 70 ? `${text.slice(0, 69)}…` : text;
}

/** One phrase per kind of issue on a beat, counted, each beat named once (the first time). */
function phrases(issues: readonly Issue[], beatIds: readonly string[], head: string | null) {
  const groups = new Map<string, { issue: Issue; rule?: Rule; m?: RegExpExecArray; n: number }>();
  for (const issue of issues) {
    const beat = issueBeat(issue.path, beatIds, head);
    const rule = RULES.find((r) => r.test.test(issue.message));
    const key = rule ? `${RULES.indexOf(rule)}|${beat ?? ''}` : `${issue.path}|${issue.message}`;
    const group = groups.get(key);
    if (group) group.n++;
    else
      groups.set(key, {
        issue,
        n: 1,
        ...(rule ? { rule, m: rule.test.exec(issue.message)! } : {}),
      });
  }
  const named = new Set<string>();
  return [...groups.values()].map(({ issue, rule, m, n }) => {
    const beat = issueBeat(issue.path, beatIds, head);
    if (!rule || !m) {
      if (beat) named.add(beat);
      return `${pathLabel(issue.path, beatIds, head)}: ${gist(issue.message)}`;
    }
    const fresh = beat !== null && !named.has(beat);
    if (beat) named.add(beat);
    const text = rule.phrase(m, n, beat ? `${beat}'s` : null);
    return fresh && !rule.namesBeat ? `${text} in ${beat}` : text;
  });
}

const clip = (text: string) =>
  text.length > ERROR_SUMMARY_MAX_CHARS ? `${text.slice(0, ERROR_SUMMARY_MAX_CHARS - 1)}…` : text;

/**
 * A run's error in a line or two for the Runs list (the run page keeps the whole message):
 * an agent's invalid answer as "Generator: beat4's board didn't fit (68% of the 75% needed);
 * a tag wasn't a script item" (blocking issues only, one phrase per kind, known failures in
 * plain words, others as their place and first clause); any other error as its text with its
 * paths named, cut at `ERROR_SUMMARY_MAX_CHARS`. Never a JSON path.
 */
export function errorSummary(text: string, beatIds: readonly string[] = []): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines[0] ?? '';
  const invalid = INVALID_HEAD.exec(first);
  const issues = lines.map(parseIssue).filter((i): i is Issue => i !== null);
  const blocking = issues.filter((i) => !i.advisory);
  const shown = blocking.length > 0 ? blocking : issues;
  if (shown.length === 0) return clip(readableError(lines.join(' '), beatIds));
  const lead = invalid
    ? (AGENT_NAMES[invalid[1]!] ?? invalid[1]!)
    : parseIssue(first)
      ? null
      : readableError(first, beatIds).replace(/:$/, '');
  const body = phrases(shown, beatIds, invalid?.[2] ?? null).join('; ');
  return clip(lead ? `${lead}: ${body}` : body);
}
