import { isCrossBeatScriptCode } from '../script/context.ts';
import { sceneChain } from '../spec/scene-chain.ts';
import type { RenderableVideoSpec } from '../spec/shape.ts';
import { reviewBadgeMessage } from './badge-detail.ts';
import { REPAIRABLE_OWNERS, type CodeIssue, type CuratorOwner } from './issue.ts';
import { advisoryRepairFields, repairsCodeWhenAdvisory, type RepairRequest } from './repair.ts';
import type { GateBadge } from './report.ts';
import {
  categoryFixNote,
  FIELD_OWNERS,
  repairsWhenAdvisory,
  type CuratorIssue,
  type Evidence,
  type FixField,
  type PreviousStatus,
} from './review.ts';

/**
 * The Curator's repair loop, its pure parts (P1C.8 step 9): which issues a round sends to which
 * agent, the blocking set a round is judged by, how a scoped second-round review merges with the
 * first, and the badges gate 3 shows. A blocking issue is repairable when the Scriptwriter or the
 * Generator owns it and it sits on a beat; the rest (the Director's, the Researcher's, the whole
 * video's) go to the gate as they are. In the first round an advisory review issue of a category
 * marked `repairAdvisory` (`above_level`, the simpler-beginner plan step b) is sent too, with its
 * `fixNote`, and so is an advisory code finding whose code is in `ADVISORY_ROUND_1_REPAIRS`
 * (`tag_not_spoken`, step e), with the fields that table gives it and its own message as the fix.
 * Neither severity changes, so both stay advisory at the gates.
 */

/** The beat a check finding's path points at (`$.scenes[3]` → that scene's beat), else "". */
export function beatOfPath(spec: RenderableVideoSpec, path: string): string {
  const match = /^\$\.(scenes|script|story\.beats)\[(\d+)\]/.exec(path);
  if (!match) return '';
  const i = Number(match[2]);
  if (match[1] === 'scenes') return spec.scenes[i]?.beatId ?? '';
  if (match[1] === 'script') return spec.script[i]?.beatId ?? '';
  return spec.story.beats[i]?.id ?? '';
}

type Repairable = 'scriptwriter' | 'generator';

const isRepairable = (owner: CuratorOwner): owner is Repairable =>
  REPAIRABLE_OWNERS.includes(owner);

/** The Scriptwriter field a code issue's path points into (`$.script[i].tags` → tags). */
function scriptField(path: string): FixField {
  const field = /^\$\.script\[\d+\]\.([a-zA-Z]+)/.exec(path)?.[1];
  if (field === 'tags' || field === 'headline' || field === 'source') return field;
  if (field === 'statCards') return 'stat_cards';
  return 'narration';
}

const quotesOf = (evidence: readonly Evidence[]) =>
  evidence.flatMap((e) => ('quote' in e && e.quote ? [e.quote] : []));

/** Which issues a round sends: the advisory ones repaired anyway, in round 1 only. */
export interface RepairRoundOptions {
  readonly advisory?: boolean;
  /**
   * A scoped round's beats (the ones its review re-read): the advisory issues that are repaired
   * anyway are asked about only there, so a beat nobody touched contributes only what blocks.
   * Undefined: every beat (an unscoped round).
   */
  readonly advisoryBeats?: ReadonlySet<string>;
}

/**
 * One request per beat and owner, from every repairable blocking issue, and with `advisory` from
 * every repairable advisory issue that is repaired anyway: a review issue whose category says so
 * (`repairsWhenAdvisory`) and a code finding whose code does (`repairsCodeWhenAdvisory`). A
 * blocking issue is sent whichever beat it sits on, so a scoped round repairs what it carried
 * over as well as what it re-read (the simple-review plan, step 1); the advisory guardrails are
 * asked about only on the round's own beats (`advisoryBeats`).
 */
export function repairRequests(
  spec: RenderableVideoSpec,
  code: readonly CodeIssue[],
  review: readonly CuratorIssue[],
  { advisory = false, advisoryBeats }: RepairRoundOptions = {},
): RepairRequest[] {
  /** Whether this beat's advisory issues that are repaired anyway are asked about. */
  const asksAdvisory = (beatId: string) =>
    advisory && (advisoryBeats === undefined || advisoryBeats.has(beatId));
  const byKey = new Map<string, RepairRequest>();
  const add = (
    beatId: string,
    owner: Repairable,
    fields: FixField[],
    issue: RepairRequest['issues'][number],
  ) => {
    const key = `${beatId}|${owner}`;
    const current = byKey.get(key) ?? { beatId, owner, fields: [], issues: [] };
    byKey.set(key, {
      ...current,
      fields: [...new Set([...current.fields, ...fields])],
      issues: [...current.issues, issue],
    });
  };
  for (const issue of code) {
    const beatId = beatOfPath(spec, issue.path);
    const sent =
      issue.severity === 'blocking' ||
      (asksAdvisory(beatId) && repairsCodeWhenAdvisory(issue.code));
    if (!sent || !beatId || !isRepairable(issue.owner)) continue;
    const fields: FixField[] =
      issue.owner === 'generator'
        ? ['board']
        : [...(advisoryRepairFields(issue.code) ?? [scriptField(issue.path)])];
    add(beatId, issue.owner, fields, { code: issue.code, message: issue.message });
  }
  for (const issue of review) {
    if (!isRepairable(issue.owner)) continue;
    // A board defect an earlier beat of the chain left behind is repaired there (`chainBlame`).
    const beatId = chainBlame(spec, issue);
    const sent =
      issue.severity === 'blocking' ||
      (asksAdvisory(beatId) && repairsWhenAdvisory(issue.category));
    if (!sent) continue;
    const owner = issue.owner;
    const own = issue.fields.filter((f) => FIELD_OWNERS[f] === owner);
    const fields: FixField[] =
      own.length > 0 ? own : owner === 'generator' ? ['board'] : ['narration'];
    const quotes = quotesOf(issue.evidence);
    const note = categoryFixNote(issue.category);
    add(beatId, owner, fields, {
      code: issue.category,
      message: `${issue.problem} Fix: ${issue.fix}${note ? ` ${note}` : ''}`,
      ...(quotes.length > 0 ? { quotes } : {}),
    });
  }
  return [...byKey.values()];
}

/** `<beat>:<code or category>` of every blocking issue (a beat-less code issue: `:<code>`). */
export function blockingKeys(
  spec: RenderableVideoSpec,
  code: readonly CodeIssue[],
  review: readonly CuratorIssue[],
): string[] {
  const keys = [
    ...code
      .filter((i) => i.severity === 'blocking')
      .map((i) => `${beatOfPath(spec, i.path)}:${i.code}`),
    ...review.filter((i) => i.severity === 'blocking').map((i) => `${i.beatId}:${i.category}`),
  ];
  return [...new Set(keys)].sort();
}

const issueKey = (issue: { path: string; code: string }) => `${issue.path} ${issue.code}`;

/**
 * Blocking issues per beat (keep-best compares a round's beats by it). A code issue named in
 * `blame` (by path and code, `crossBeatBlame`) counts on the beat given there, not the one its
 * path points at.
 */
export function blockingPerBeat(
  spec: RenderableVideoSpec,
  code: readonly CodeIssue[],
  review: readonly CuratorIssue[],
  blame: ReadonlyMap<string, string> = new Map(),
): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (beatId: string) => beatId && counts.set(beatId, (counts.get(beatId) ?? 0) + 1);
  for (const i of code) {
    if (i.severity === 'blocking') bump(blame.get(issueKey(i)) ?? beatOfPath(spec, i.path));
  }
  for (const i of review) if (i.severity === 'blocking') bump(i.beatId);
  return counts;
}

/**
 * Who caused each new blocking cross-beat script finding (`CROSS_BEAT_SCRIPT_CODES`) a round
 * left on a beat whose script it did not revise: the revised beat whose earlier script, put back
 * alone, clears it (`check`: the script checks on a spec). Keyed by `<path> <code>`. Reliability-2
 * run 4: b2's revision dropped the main term, `topic_not_defined` stood on b1, and keep-best put
 * the whole b1-b3 board back, losing b2's and b3's fixes.
 */
export function crossBeatBlame(args: {
  readonly before: RenderableVideoSpec;
  readonly after: RenderableVideoSpec;
  /** The code issues before the round. */
  readonly had: readonly CodeIssue[];
  /** The code issues after it. */
  readonly code: readonly CodeIssue[];
  readonly check: (spec: RenderableVideoSpec) => readonly { path: string; code: string }[];
}): Map<string, string> {
  const { before, after } = args;
  const earlier = new Map(before.script.map((s) => [s.beatId, s]));
  const revised = after.script
    .filter((s) => JSON.stringify(s) !== JSON.stringify(earlier.get(s.beatId)))
    .map((s) => s.beatId);
  const known = new Set(args.had.map(issueKey));
  const fresh = args.code.filter(
    (i) =>
      i.severity === 'blocking' &&
      isCrossBeatScriptCode(i.code) &&
      !known.has(issueKey(i)) &&
      !revised.includes(beatOfPath(after, i.path)),
  );
  const blame = new Map<string, string>();
  if (fresh.length === 0) return blame;
  const without = new Map(
    revised.map((id) => {
      const script = after.script.map((s) => (s.beatId === id ? (earlier.get(id) ?? s) : s));
      return [id, new Set(args.check({ ...after, script }).map(issueKey))] as const;
    }),
  );
  for (const issue of fresh) {
    const culprit = revised.find((id) => !without.get(id)?.has(issueKey(issue)));
    if (culprit) blame.set(issueKey(issue), culprit);
  }
  return blame;
}

/**
 * Which beat a Generator-owned review issue is repaired on. A board is shared by every beat of a
 * `continuesPrevious` chain, so a defect one beat puts there (an element it never makes exit)
 * shows on the next, and either beat is defensible to the model: run #5's missing exit was filed
 * on `upper_half_search` in v8 and on `sorted_first_mid` in v9. Code pins it: the issue's `label`
 * evidence names a board element, and the beat that is blamed is the one that put the last of
 * those elements on the board — the earlier beat for a defect it left behind, the issue's own
 * beat for a label it added itself (`label_on_wrong_element`: the tag, not its older host).
 * Pure, so the same review always blames the same beat. Only the Generator's issues move: the
 * Scriptwriter's narration problem is on the beat that says the words, whatever the board shows.
 */
export function chainBlame(spec: RenderableVideoSpec, issue: CuratorIssue): string {
  if (issue.owner !== 'generator') return issue.beatId;
  const named = issue.evidence.flatMap((e) => (e.kind === 'label' ? [hostOf(e.elementId)] : []));
  if (named.length === 0) return issue.beatId;
  const chain = sceneChain(spec.scenes, issue.beatId);
  if (chain.length < 2) return issue.beatId;
  const declaredAt = new Map<string, number>();
  chain.forEach((scene, i) => {
    for (const id of [...scene.elements.map((e) => e.id), ...scene.patterns.map((p) => p.id)]) {
      if (!declaredAt.has(id)) declaredAt.set(id, i);
    }
  });
  const indexes = named.flatMap((id) => {
    const i = declaredAt.get(id);
    return i === undefined ? [] : [i];
  });
  return indexes.length > 0 ? chain[Math.max(...indexes)]!.beatId : issue.beatId;
}

/** A pattern's inner element (`<instance>/<id>`) belongs to the beat that declared the instance. */
const hostOf = (elementId: string): string => elementId.split('/')[0] ?? elementId;

/** The earlier round's issues as the next review lists them (`issue-<n>`). */
export const numbered = (issues: readonly CuratorIssue[]) =>
  issues.map((issue, i) => ({ id: `issue-${i + 1}`, issue }));

/**
 * The review after a repair round, scoped: issues on beats the round did not change carry over
 * as they were; on changed beats the new review's issues count, plus an earlier one it marked
 * not_fixed without reporting it again.
 */
export function mergeRoundReview(
  previous: readonly CuratorIssue[],
  round: {
    readonly issues: readonly CuratorIssue[];
    readonly previous?: readonly PreviousStatus[];
  },
  changed: ReadonlySet<string>,
): CuratorIssue[] {
  const status = new Map((round.previous ?? []).map((p) => [p.id, p.status]));
  const carried = previous.filter((issue) => !changed.has(issue.beatId));
  const reopened = numbered(previous)
    .filter(({ id, issue }) => changed.has(issue.beatId) && status.get(id) === 'not_fixed')
    .map(({ issue }) => issue)
    .filter(
      (issue) =>
        !round.issues.some((n) => n.beatId === issue.beatId && n.category === issue.category),
    );
  const fresh = round.issues.filter((issue) => changed.has(issue.beatId));
  return [...carried, ...reopened, ...fresh];
}

/** Every issue left, as gate 3's badges; the Director's and the Researcher's need a plan change. */
export function gateBadges(
  spec: RenderableVideoSpec,
  code: readonly CodeIssue[],
  review: readonly CuratorIssue[],
): GateBadge[] {
  const needsPlanChange = (owner: CuratorOwner) => !isRepairable(owner);
  return [
    ...code.map((i) => {
      const beatId = beatOfPath(spec, i.path);
      return {
        beatId: beatId || null,
        source: 'code' as const,
        code: i.code,
        severity: i.severity,
        owner: i.owner,
        message: i.message,
        needsPlanChange: needsPlanChange(i.owner),
      };
    }),
    ...review.map((i) => ({
      beatId: i.beatId,
      source: 'review' as const,
      code: i.category,
      severity: i.severity,
      owner: i.owner,
      message: reviewBadgeMessage(i),
      needsPlanChange: needsPlanChange(i.owner),
    })),
  ];
}
