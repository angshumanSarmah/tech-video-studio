import {
  scopesReaching,
  type GateDto,
  type GateFixDto,
  type GateId,
  type GateIssue,
  type GateSubjectDto,
  type MemoryRuleDto,
  type RegenerateTarget,
  type RuleAgent,
} from '@explainer-studio/shared';
import { parseBlockerLine } from './draft-gate.ts';
import { gateLabel } from './run-list.ts';

/**
 * Pure helpers for the gate frame (Phase 1D U4): what the gate reviews and where it stands, the
 * rules that reach its agents, where a finding's path points on the page, and what a regenerate
 * can rerun.
 */

/** What a gate's subject is a version of, in words. */
const SUBJECT_NOUNS: Record<GateId, string> = {
  research: 'research',
  beat_sheet: 'beat sheet',
  scenes: 'scenes',
  draft: 'draft',
};

/** "research version 3", "scenes version 5": its version in the run, never a raw id. */
export function subjectLabel(subject: GateSubjectDto, gate: GateId): string {
  return `${SUBJECT_NOUNS[gate]} version ${subject.version}`;
}

/** The raw ids, for a tooltip: "run step #12", "spec version #40 (v7)". */
export function subjectTitle(subject: GateSubjectDto): string {
  return subject.kind === 'step'
    ? `run step #${subject.id}`
    : `spec version #${subject.id} (v${subject.version})`;
}

/** Items of a list, by their list's key, as a reviewer names them ("Open question 2"). */
const ITEM_NOUNS: Record<string, string> = {
  openQuestions: 'Open question',
  facts: 'Fact',
  numbers: 'Number',
  sources: 'Source',
  glossary: 'Glossary term',
  analogies: 'Analogy',
  misconceptions: 'Misconception',
  tradeOffs: 'Trade-off',
  rejectedAlternatives: 'Rejected alternative',
  failureModes: 'Failure mode',
  hooks: 'Hook',
  chapters: 'Chapter',
  parts: 'Part',
};

/** Whole sections whose key does not read well as words. */
const SECTION_NAMES: Record<string, string> = {
  meta: 'Title and format',
  plainSummary: 'Plain summary',
  tradeOffs: 'Trade-offs',
};

/** Lists with one entry per beat: their index names a beat. */
const BEAT_LISTS = new Set(['beats', 'script', 'scenes']);

/** Each per-beat list's beat ids in its own order (`subjectBeatIds`). */
export type BeatIndex = Partial<Record<'beats' | 'script' | 'scenes', readonly string[]>>;

/** `plantedQuestion` → "Planted question". */
function words(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * A beat as a reviewer names it: "Beat b2", "Beat 3" (by number), but an id that already says
 * it is a beat bare ("beat4", never "Beat beat4").
 */
export function beatName(id: string | number): string {
  return typeof id === 'string' && /^beat/i.test(id) ? id : `Beat ${id}`;
}

/** What part of a beat a path under it names: its board, a script field, a plan field. */
function beatPart(list: string, rest: string): string | null {
  if (list === 'scenes') return 'board';
  const field = /^\.([A-Za-z]+)/.exec(rest)?.[1];
  return field ? words(field).toLowerCase() : null;
}

/**
 * A finding's place on the page in words, never its JSON path (keep that for a tooltip):
 * `$.openQuestions[1]` → "Open question 2", `$.facts[6].statement` → "Fact 7",
 * `$.story.beats[3].intent` → "Beat b4 · intent" (ids from `beats`, each list in its order),
 * `$.scenes[0].events[0]` → "Beat b1 · board", `$.meta.title` → "Title", `$` → "The whole".
 */
export function findingLabel(path: string, beats: BeatIndex = {}): string {
  const match = /^\$(?:\.story)?(?:\.([A-Za-z]+)(?:\[(\d+)\])?)?(.*)$/.exec(path);
  const [, key, index, rest = ''] = match ?? [];
  if (!key) return 'The whole';
  const n = index === undefined ? null : Number(index);
  if (BEAT_LISTS.has(key) && n !== null) {
    const part = beatPart(key, rest);
    const id = beats[key as keyof BeatIndex]?.[n];
    return `${beatName(id ?? n + 1)}${part ? ` · ${part}` : ''}`;
  }
  if (key === 'meta') {
    const field = /^\.([A-Za-z]+)/.exec(rest)?.[1];
    return field ? words(field) : SECTION_NAMES.meta!;
  }
  if (key === 'mechanism') {
    const step = /^\.steps\[(\d+)\]/.exec(rest)?.[1];
    return step === undefined ? 'Mechanism' : `Mechanism step ${Number(step) + 1}`;
  }
  if (n !== null) return `${ITEM_NOUNS[key] ?? words(key)} ${n + 1}`;
  return SECTION_NAMES[key] ?? words(key);
}

/** The beat ids of what a gate reviews, per list (findings name beats by index). */
export function subjectBeatIds(content: GateDto['content'] | null | undefined): BeatIndex {
  if (content?.gate === 'beat_sheet') return { beats: content.plan.story.beats.map((b) => b.id) };
  if (content?.gate === 'scenes' || content?.gate === 'draft') {
    const { spec } = content;
    return {
      beats: spec.story.beats.map((b) => b.id),
      script: (spec.script ?? []).map((b) => b.beatId),
      scenes: (spec.scenes ?? []).map((s) => s.beatId),
    };
  }
  return {};
}

/** Where the gate stands: waiting for you, decided (by whom, carried from where), or not yet. */
export function gateStateLine(gate: GateDto): string {
  if (gate.waiting) return 'waiting for your review';
  if (gate.status === null) return 'not reached yet';
  if (gate.status === 'pending') return 'not waiting for a decision now';
  if (gate.status === 'rejected') return 'rejected';
  const approved = gate.decidedBy === 'auto' ? 'approved itself' : 'approved by you';
  return gate.carriedFrom ? `${approved}, carried from ${gateLabel(gate.carriedFrom)}` : approved;
}

/** The agents whose prompts a gate's decisions shape (`scopesReaching` gives their rules). */
const GATE_RULE_AGENTS: Record<GateId, readonly RuleAgent[]> = {
  // No style rule reaches the Researcher.
  research: [],
  beat_sheet: ['director'],
  scenes: ['scriptwriter', 'generator', 'curator'],
  draft: ['scriptwriter', 'generator', 'curator'],
};

export function gateRuleAgents(gate: GateId): readonly RuleAgent[] {
  return GATE_RULE_AGENTS[gate];
}

/** The active rules that reach any of the gate's agents, oldest first (as the list comes). */
export function rulesInEffect(rules: readonly MemoryRuleDto[], gate: GateId): MemoryRuleDto[] {
  const scopes = new Set(gateRuleAgents(gate).flatMap(scopesReaching));
  return rules.filter((r) => r.status === 'active' && scopes.has(r.scope));
}

/**
 * The page element a finding's path points at: `item-<list>-<n>` for an item of a list
 * (`$.openQuestions[5].question` → `item-openQuestions-5`), `item-<key>` for a section
 * (`$.facts`, `$.mechanism.steps[1]`); null for the whole subject (`$`). A plan's story layer
 * is read through: `$.story.beats[3].intent` → `item-beats-3`.
 */
export function issueAnchorId(path: string): string | null {
  const match = /^\$\.(?:story\.)?([A-Za-z]+)(?:\[(\d+)\])?/.exec(path);
  if (!match) return null;
  const [, key, index] = match;
  return index === undefined ? `item-${key}` : `item-${key}-${index}`;
}

/** Warning codes in the order the research gate shows them; others follow in their order. */
const WARNING_ORDER = [
  'angle_not_covered',
  'sources_disagree',
  'number_dropped',
  'source_thin',
  'sources_many',
];

export function orderedWarnings(warnings: readonly GateIssue[]): GateIssue[] {
  const rank = (code: string) => {
    const i = WARNING_ORDER.indexOf(code);
    return i === -1 ? WARNING_ORDER.length : i;
  };
  return warnings
    .map((issue, i) => ({ issue, i }))
    .sort((a, b) => rank(a.issue.code) - rank(b.issue.code) || a.i - b.i)
    .map(({ issue }) => issue);
}

/**
 * The blocking reasons to list: by path when the payload has them, else its plain lines (the
 * scenes and draft gates, whose reasons are badges and final blockers). A final blocker written
 * as `<path> [<code>] <message>` is split, so the page names its item instead of the path.
 */
export function blockingReasons(
  gate: Pick<GateDto, 'blocking' | 'blockingIssues'>,
): { path: string | null; code: string | null; message: string }[] {
  if (gate.blockingIssues.length > 0) return gate.blockingIssues;
  return gate.blocking.map(parseBlockerLine);
}

/**
 * The beat a finding's path names (`$.scenes[2]...` → "b3"), by the ids of the list it indexes,
 * or null: a finding with no item of its own on the page jumps to its beat (`beat-<id>`).
 */
export function beatIdOfPath(path: string, beats: BeatIndex = {}): string | null {
  const match = /^\$\.(?:story\.)?(beats|script|scenes)\[(\d+)\]/.exec(path);
  if (!match) return null;
  return beats[match[1] as keyof BeatIndex]?.[Number(match[2])] ?? null;
}

export interface RegenerateOption {
  readonly target: RegenerateTarget;
  readonly label: string;
}

/** What the action bar's Regenerate can rerun at a gate (a source's re-fetch is per row). */
const REGENERATE_OPTIONS: Partial<Record<GateId, readonly RegenerateOption[]>> = {
  research: [{ target: 'researcher', label: 'Regenerate the Researcher' }],
  beat_sheet: [{ target: 'director', label: 'Regenerate the Director' }],
  // One beat is regenerated from its detail; these rerun every beat.
  scenes: [
    { target: 'scriptwriter', label: 'Rewrite every script' },
    { target: 'generator', label: 'Redraw every board' },
  ],
  draft: [
    { target: 'scriptwriter', label: 'Rewrite every script' },
    { target: 'generator', label: 'Redraw every board' },
  ],
};

export function regenerateOptions(gate: GateId): readonly RegenerateOption[] {
  return REGENERATE_OPTIONS[gate] ?? [];
}

/** What Approve says: at G4 it starts the final render. */
export function approveLabel(gate: GateId): string {
  return gate === 'draft' ? 'Approve final' : 'Approve';
}

/**
 * The note box's part of a decision: `notes` (approve, reject, edit) or `feedback` (regenerate),
 * trimmed, and `proposeRule` only with text (the server refuses a proposal without one).
 */
export function noteFields(
  key: 'notes' | 'feedback',
  text: string,
  proposeRule: boolean,
): { notes?: string; feedback?: string; proposeRule?: true } {
  const note = text.trim();
  if (!note) return {};
  return proposeRule ? { [key]: note, proposeRule: true } : { [key]: note };
}

/** What the JSON edit opens on: the whole subject, as the gate's `edit` takes it back. */
export function editableSubject(content: NonNullable<GateDto['content']>): unknown {
  switch (content.gate) {
    case 'research':
      return content.notes;
    case 'beat_sheet':
      return content.plan;
    case 'scenes':
    case 'draft':
      return content.spec;
  }
}

/** One line on what a decision did, from its response's run. */
export function decisionLine(
  action: 'approve' | 'reject' | 'edit' | 'regenerate' | 'fix',
  run: { status: string; step: string },
  saved: GateSubjectDto | null,
  gate: GateId,
): string {
  const where = `the run is ${run.status.replace('_', ' ')} at ${run.step.replaceAll('_', ' ')}`;
  switch (action) {
    case 'approve':
      return `Approved: ${where}.`;
    case 'reject':
      return `Rejected: ${where}.`;
    case 'regenerate':
      return `Sent back: ${where}.`;
    case 'edit':
      return saved
        ? `Saved your edit as ${subjectLabel(saved, gate)}: ${where}.`
        : `Your edit changed nothing, so nothing was saved: ${where}.`;
    case 'fix':
      return `Fixing: ${where}.`;
  }
}

/**
 * The "Fix automatically" button and what to say beside it (the simple-review plan, step 2).
 * `null` while nothing blocks the gate: there is nothing to fix, so no button is shown. With
 * `reason`, the button is there but disabled and the sentence says why pressing it would do
 * nothing — the person reads it without spending a round to find out.
 */
export function fixAction(
  fix: GateFixDto | null,
): { readonly label: string; readonly title: string; readonly reason: string | null } | null {
  if (!fix) return null;
  if (fix.reason !== null) {
    return { label: 'Fix automatically', title: fix.reason, reason: fix.reason };
  }
  const beats = fix.beatIds.join(', ');
  return {
    label: 'Fix automatically',
    title: `Sends what blocks this gate back to the agents that own it, on ${
      fix.beatIds.length === 1 ? `beat ${beats}` : `beats ${beats}`
    }.`,
    reason: null,
  };
}
