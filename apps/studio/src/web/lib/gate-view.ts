import {
  scopesReaching,
  type GateDto,
  type GateId,
  type GateIssue,
  type GateSubjectDto,
  type MemoryRuleDto,
  type RegenerateTarget,
  type RuleAgent,
} from '@explainer-studio/shared';
import { gateLabel } from './run-list.ts';

/**
 * Pure helpers for the gate frame (Phase 1D U4): what the gate reviews and where it stands, the
 * rules that reach its agents, where a finding's path points on the page, and what a regenerate
 * can rerun.
 */

/** "research step #12", "spec v7". */
export function subjectLabel(subject: GateSubjectDto): string {
  return subject.kind === 'step' ? `step #${subject.id}` : `spec v${subject.version}`;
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
const WARNING_ORDER = ['angle_not_covered', 'sources_disagree', 'source_thin', 'sources_many'];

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
 * scenes and draft gates, whose reasons are badges and final blockers).
 */
export function blockingReasons(
  gate: Pick<GateDto, 'blocking' | 'blockingIssues'>,
): { path: string | null; code: string | null; message: string }[] {
  if (gate.blockingIssues.length > 0) return gate.blockingIssues;
  return gate.blocking.map((line) => ({ path: null, code: null, message: line }));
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
};

export function regenerateOptions(gate: GateId): readonly RegenerateOption[] {
  return REGENERATE_OPTIONS[gate] ?? [];
}

/** The gate views not built yet: the Phase 1D step that builds each. */
const PLANNED_GATE_VIEWS: Partial<Record<GateId, string>> = {
  draft: 'U6',
};

export function plannedGateView(gate: GateId): string | null {
  return PLANNED_GATE_VIEWS[gate] ?? null;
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
  action: 'approve' | 'reject' | 'edit' | 'regenerate',
  run: { status: string; step: string },
  saved: GateSubjectDto | null,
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
        ? `Saved your edit as ${subjectLabel(saved)}: ${where}.`
        : `Your edit changed nothing, so nothing was saved: ${where}.`;
  }
}
