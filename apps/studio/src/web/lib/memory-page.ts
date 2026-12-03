import {
  MAX_RULES_PER_AGENT,
  MEMORY_RULE_SCOPES,
  RULE_AGENTS,
  scopesReaching,
  type GateId,
  type MemoryRuleDto,
  type MemoryRuleScope,
  type RuleAgent,
  type UsageCount,
  type UsageKind,
  type UsageVideo,
} from '@explainer-studio/shared';

/**
 * Pure helpers for the Memory page (P1D.8, Phase 1D U10): style rules by status and scope, how
 * many active rules reach each agent against its cap, and the usage history: which videos the
 * Director compares with, which hooks, main pattern sequences and endings repeat across videos,
 * and the counts per kind as bars.
 */

/** Videos the usage view can cover (`GET /api/memory/usage?videos=`). */
export const USAGE_VIDEO_OPTIONS = [5, 10, 20, 50] as const;

/** Kinds drawn as bars first; the rest are folded under "More kinds". */
export const MAIN_USAGE_KINDS: readonly UsageKind[] = ['device', 'layout', 'pattern'];

const KIND_LABELS: Record<UsageKind, string> = {
  device: 'Devices',
  layout: 'Layout modes',
  pattern: 'Patterns',
  primitive: 'Primitives placed directly',
  metaphor_world: 'Metaphor worlds',
  topic_class: 'Topic classes',
  device_layout: 'Device / layout combos',
  hook: 'Hooks',
  ending: 'Endings',
  pattern_sequence: 'Main pattern sequences',
  reference: 'Reference videos shown',
};

export const kindLabel = (kind: UsageKind): string => KIND_LABELS[kind];

/** Kinds not drawn among the main bars, in their listed order, those with any value first. */
export function moreKinds(counts: Partial<Record<UsageKind, readonly UsageCount[]>>): UsageKind[] {
  const rest = (Object.keys(KIND_LABELS) as UsageKind[]).filter(
    (k) => !MAIN_USAGE_KINDS.includes(k),
  );
  return [...rest.filter((k) => counts[k]?.length), ...rest.filter((k) => !counts[k]?.length)];
}

/** A bar's width: the share of the videos covered that used the value. */
export function barPercent(count: UsageCount, videos: number): number {
  return videos > 0 ? Math.round((count.videos / videos) * 100) : 0;
}

/** The structure fields compared across videos. */
export type StructureField = 'hooks' | 'sequences' | 'endings';

export interface Repeat {
  readonly value: string;
  /** The videos that used it, newest first. */
  readonly videos: readonly UsageVideo[];
}

/** Values of one structure field that more than one video used. */
export function repeatsOf(videos: readonly UsageVideo[], field: StructureField): Repeat[] {
  const by = new Map<string, UsageVideo[]>();
  for (const video of videos) {
    for (const value of video[field]) by.set(value, [...(by.get(value) ?? []), video]);
  }
  return [...by]
    .filter(([, list]) => list.length > 1)
    .map(([value, list]) => ({ value, videos: list }));
}

/** Whether this video's value of the field is one another video (of these) also used. */
export function isRepeated(
  videos: readonly UsageVideo[],
  field: StructureField,
  value: string,
): boolean {
  return videos.filter((v) => v[field].includes(value)).length > 1;
}

const STRUCTURE_LINES: Record<StructureField, { none: string; some: string }> = {
  hooks: {
    none: 'No hook repeats.',
    some: 'Repeated hooks: the Director warns on the previous video’s hook.',
  },
  sequences: {
    none: 'No main pattern sequence repeats.',
    some: 'Repeated sequences: with the same hook, a recent one blocks the beat sheet.',
  },
  endings: {
    none: 'No ending repeats.',
    some: 'Repeated endings: recorded only (the house ending is expected to repeat).',
  },
};

/** One line for a field's repeats over the videos shown. */
export function repeatLine(field: StructureField, repeats: readonly Repeat[]): string {
  return repeats.length ? STRUCTURE_LINES[field].some : STRUCTURE_LINES[field].none;
}

/** A video's title, or its run when it has none. */
export const videoTitle = (video: UsageVideo): string => video.title ?? `Run #${video.videoRunId}`;

// ---------------------------------------------------------------------------------------------
// Rules

export interface RulesByStatus {
  readonly proposed: MemoryRuleDto[];
  readonly active: MemoryRuleDto[];
  readonly inactive: MemoryRuleDto[];
  readonly rejected: MemoryRuleDto[];
}

/** Rules split by status, each newest first (the API lists oldest first). */
export function rulesByStatus(rules: readonly MemoryRuleDto[]): RulesByStatus {
  const newest = [...rules].reverse();
  return {
    proposed: newest.filter((r) => r.status === 'proposed'),
    active: newest.filter((r) => r.status === 'active'),
    inactive: newest.filter((r) => r.status === 'inactive'),
    rejected: newest.filter((r) => r.status === 'rejected'),
  };
}

/** Active rules per scope, in the scopes' order, only scopes that have some. */
export function activeByScope(
  active: readonly MemoryRuleDto[],
): { scope: MemoryRuleScope; rules: MemoryRuleDto[] }[] {
  return MEMORY_RULE_SCOPES.map((scope) => ({
    scope,
    rules: active.filter((r) => r.scope === scope),
  })).filter((group) => group.rules.length > 0);
}

export interface AgentLoad {
  readonly agent: RuleAgent;
  readonly rules: number;
  readonly max: number;
  readonly full: boolean;
}

/** How many active rules reach each agent (its scope, and `all` for a writer), against its cap. */
export function agentLoads(active: readonly MemoryRuleDto[]): AgentLoad[] {
  return RULE_AGENTS.map((agent) => {
    const scopes = scopesReaching(agent);
    const rules = active.filter((r) => scopes.includes(r.scope)).length;
    return { agent, rules, max: MAX_RULES_PER_AGENT, full: rules >= MAX_RULES_PER_AGENT };
  });
}

const GATE_NAMES: Record<GateId, string> = {
  research: 'G1',
  beat_sheet: 'G2',
  scenes: 'G3',
  draft: 'G4',
};

/** Where a rule came from: a gate note of a run, or the reviewer by hand. */
export function ruleSource(rule: Pick<MemoryRuleDto, 'sourceRunId' | 'sourceGate'>): string {
  if (rule.sourceRunId === null) return 'Added by hand';
  const gate = rule.sourceGate ? ` at ${GATE_NAMES[rule.sourceGate]}` : '';
  return `From run #${rule.sourceRunId}${gate}`;
}
