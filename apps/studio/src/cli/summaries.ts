import { join } from 'node:path';
import {
  externalStageAt,
  NEXT_EXTERNAL_STAGE,
  outcomeLine,
  type ExternalStage,
  type GateId,
  type PipelineStepId,
  type MissingAssetDto,
  type VideoSpec,
} from '@explainer-studio/shared';
import type { GateView } from '#core/services/gates.ts';

/**
 * Gate summaries for the terminal (P1C.9b), pure: what the gate reviews in a few lines, what
 * blocks it, and the run's cost. G1: notes counts, each source's length and chunks, failures and
 * disagreements; G2: a beat table; G3: each beat's narration and badges, and the stills; G4: the
 * draft and the stills. Paths are absolute (`dataDir`).
 */

const WIDTH = 96;

const GATE_TITLES: Readonly<Record<GateId, string>> = {
  research: 'research notes',
  beat_sheet: 'beat sheet',
  scenes: 'scenes',
  draft: 'draft',
};

const GATE_NUMBERS: Readonly<Record<GateId, number>> = {
  research: 1,
  beat_sheet: 2,
  scenes: 3,
  draft: 4,
};

export const gateNumber = (gate: GateId): number => GATE_NUMBERS[gate];

export function gateSummary(
  view: GateView,
  dataDir: string,
  missing: readonly MissingAssetDto[] = [],
): string[] {
  const lines = [
    `── Gate ${gateNumber(view.gate)}: ${GATE_TITLES[view.gate]} · run ${view.runId} ──`,
    ...regeneratedLines(view),
  ];
  // Advisory notes first (gate 1: disagreements that do not block, many sources; gate 2: the
  // previous video's hook, topics close to earlier ones).
  lines.push(...view.warnings.map((w) => `  ! ${clip(w.message, WIDTH)}`));
  lines.push(...contentLines(view, dataDir));
  if (missing.length > 0) {
    lines.push('Missing assets (drawn as placeholders; the final render refuses them):');
    for (const item of missing) lines.push(...missingItemLines(dataDir, view.runId, item));
  }
  if (view.blocking.length > 0) {
    lines.push('Blocking (it does not approve itself):');
    lines.push(...view.blocking.map((b) => `  ✗ ${clip(b, WIDTH)}`));
  }
  lines.push(costLine(view));
  return lines;
}

/**
 * What the last beat regenerate did, first and never clipped: an unchanged request must not
 * pass for a fix, and its reason is what to act on.
 */
function regeneratedLines(view: GateView): string[] {
  const requests = view.regenerated?.requests ?? [];
  return requests.map((r) => `${r.outcome === 'changed' ? '↻' : '✗'} ${outcomeLine(r)}`);
}

function contentLines(view: GateView, dataDir: string): string[] {
  const content = view.content;
  if (!content) return ['(nothing to review yet)'];
  switch (content.gate) {
    case 'research':
      return [...researchLines(content.notes, content.sources), ...checkLines(view)];
    case 'beat_sheet':
      return [...planLines(content.plan), ...checkLines(view)];
    case 'scenes':
      return [...beatLines(content.spec, view), ...stillLines(view, dataDir)];
    case 'draft':
      return [
        `Draft: ${view.draftPath ? join(dataDir, view.draftPath) : '(not rendered yet)'}`,
        ...stillLines(view, dataDir),
        ...badgeLines(view, null),
      ];
  }
}

type ResearchContent = Extract<NonNullable<GateView['content']>, { gate: 'research' }>;
type PlanContent = Extract<NonNullable<GateView['content']>, { gate: 'beat_sheet' }>;

function researchLines(
  notes: ResearchContent['notes'],
  sources: ResearchContent['sources'],
): string[] {
  const disputed = notes.openQuestions.filter((q) => q.reason === 'disagreement').length;
  return [
    `${notes.facts.length} facts · ${notes.numbers.length} numbers · ${notes.glossary.length} terms · ` +
      `${notes.openQuestions.length} open questions (${disputed} ${disputed === 1 ? 'disagreement' : 'disagreements'})`,
    'Sources:',
    ...sources.map((s) => {
      const head = `  #${s.sourceId} ${s.kind.padEnd(4)} ${clip(s.origin, 52).padEnd(52)}`;
      if (!s.read) return `${head} FAILED: ${clip(s.error ?? '', 60)}`;
      const chars = s.read.chars.toLocaleString('en-US').padStart(8);
      const thin = s.read.thin.length > 0 ? `  THIN (${s.read.substantiveChars} of content)` : '';
      const line = `${head} ${chars} chars ${s.read.sentChunks}/${s.read.chunks} chunks${thin}`;
      return s.titleDerived ? `${line}\n${derivedTitleLine(s.title)}` : line;
    }),
  ];
}

/** A derived title (the source had none worth using), and where to change it. */
function derivedTitleLine(title: string | null): string {
  return `      derived title "${title ?? ''}" (rename the source on the gate page)`;
}

function planLines(plan: PlanContent['plan']): string[] {
  const length = plan.meta.targetLengthSec ? `${plan.meta.targetLengthSec} s` : 'per part';
  return [
    `"${plan.meta.title}" · ${plan.meta.topicClass} · ${plan.meta.format ?? 'full'} · ${length}`,
    ...(plan.parts ?? []).map(
      (p) => `  part ${p.part}: ${p.title} (${p.beatIds.join(', ')}, ${p.targetLengthSec} s)`,
    ),
    'Beats:',
    ...plan.story.beats.map(
      (b) =>
        `  ${b.id.padEnd(8)} ${(b.device ?? '-').padEnd(20)} ${(b.layoutMode ?? '-').padEnd(16)} ` +
        `${String(b.targetSec).padStart(3)} s  ${clip(b.intent, 44)}`,
    ),
    ...plan.story.missingPrimitiveRequests.map(
      (r) => `  missing primitive: ${r.name} (fallback ${r.fallbackUsed})`,
    ),
  ];
}

function beatLines(spec: VideoSpec, view: GateView): string[] {
  const lines = [`"${spec.meta.title}" · ${spec.story.beats.length} beats`];
  for (const beat of spec.script ?? []) {
    const timed = spec.timing?.beats.find((b) => b.beatId === beat.beatId);
    const length = timed ? ` (${(timed.endSec - timed.startSec).toFixed(1)} s)` : '';
    lines.push(`  ${beat.beatId}${length}: ${clip(beat.narration, WIDTH - 12)}`);
    lines.push(...badgeLines(view, beat.beatId));
  }
  lines.push(...badgeLines(view, null));
  return lines;
}

function badgeLines(view: GateView, beatId: string | null): string[] {
  return view.badges
    .filter((b) => b.beatId === beatId)
    .map(
      (b) =>
        `    ${b.severity === 'blocking' ? '✗' : '·'} ${b.code}: ${clip(b.message, WIDTH - 10)}`,
    );
}

function stillLines(view: GateView, dataDir: string): string[] {
  const first = view.stills[0];
  if (!first) return [];
  return [`Stills (${view.stills.length}): ${join(dataDir, first.path, '..')}`];
}

function checkLines(view: GateView): string[] {
  if (view.checks.length === 0) return [];
  return [
    'Checks:',
    ...view.checks.map((c) => `  · ${c.code} at ${c.path}: ${clip(c.message, 70)}`),
  ];
}

function costLine(view: GateView): string {
  const roles = view.cost.byRole.map((r) => `${r.role} $${r.costUsd.toFixed(4)}`).join(' · ');
  return `Cost so far: $${view.cost.totalUsd.toFixed(4)}${roles ? ` (${roles})` : ''}`;
}

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

/**
 * The exact commands that continue from a gate (no terminal, or the user quit). `canFix`: a
 * repair could touch what blocks it, so "Fix automatically" is worth offering.
 */
export function gateCommands(
  runId: number,
  gate: GateId,
  editFile: string,
  canFix = false,
): string[] {
  const studio = `pnpm studio gate ${runId}`;
  const change = '--feedback "<what to change>"';
  // Gates 1 and 2: the next stage, or the rerun, can be answered in an external chat model.
  const next = NEXT_EXTERNAL_STAGE[gate] === null ? '' : ' [--external-next]';
  const regenerate =
    gate === 'research'
      ? [`${studio} regenerate --target researcher ${change} [--external]`]
      : gate === 'beat_sheet'
        ? [`${studio} regenerate --target director ${change} [--external]`]
        : [
            `${studio} regenerate --beat <beat id> [--fields narration,board] ${change}`,
            `${studio} regenerate --target scriptwriter|generator [${change}]`,
          ];
  return [
    `Waiting at gate ${gateNumber(gate)} (${GATE_TITLES[gate]}). Continue with one of:`,
    `  ${studio} approve${next}`,
    ...(canFix ? [`  ${studio} fix`] : []),
    ...regenerate.map((c) => `  ${c}`),
    `  ${studio} edit ${editFile}`,
    `  ${studio} reject [--notes "<why>"]`,
  ];
}

const STAGE_AGENTS: Readonly<Record<ExternalStage, string>> = {
  research: 'Researcher',
  direct: 'Director',
  script: 'Scriptwriter',
};

/**
 * A run waiting for an external answer (P1C.14): the commands that export the stage's prompt
 * pack for the chat model and import its answer. `label` names the run as the follow lines do.
 */
export function inputCommands(runId: number, label: string, step: PipelineStepId): string[] {
  const stage = externalStageAt(step);
  const external = `pnpm studio external ${runId}`;
  return [
    `${label} waits at ${step} for ${stage ? `the ${STAGE_AGENTS[stage]}'s` : 'its'} answer ` +
      'from an external chat model. Continue with:',
    `  ${external} export --out <file>          (the prompt pack to give the chat model)`,
    `  ${external} import <file|-> [--label <chat>]   (its answer, checked; then the run goes on)`,
  ];
}

/** One missing asset (P1C.12 A5): its uses, request, draft, suggestions and the commands for it. */
export function missingItemLines(dataDir: string, runId: number, item: MissingAssetDto): string[] {
  const lines = [`  ${item.id} on ${item.beatIds.join(', ')}`];
  if (item.request) {
    lines.push(`    asked for: ${item.request.description} (closest ${item.request.closest})`);
  }
  if (item.draft) {
    const ok = item.draft.approvable;
    lines.push(
      `    draft: ${item.draft.state}${ok.length > 0 ? `, variants ${ok.join(', ')}` : ''}`,
    );
    if (item.draft.sheetPath) {
      lines.push(`    sheet: ${join(dataDir, item.draft.sheetPath)}`);
    }
  }
  const suggested = item.suggestions.map((s) => `${s.id} (${s.score.toFixed(1)})`).join(', ');
  if (suggested) lines.push(`    suggestions: ${suggested}`);
  const swapTo = item.request?.closest ?? item.suggestions[0]?.id;
  const options = [
    ...(item.draft?.approvable.length
      ? [`assets resolve ${runId} ${item.id} approve --variant ${item.draft.approvable[0]}`]
      : []),
    ...(swapTo ? [`assets resolve ${runId} ${item.id} swap ${swapTo}`] : []),
    `assets resolve ${runId} ${item.id} skip`,
  ];
  lines.push(...options.map((o) => `    pnpm studio ${o}`));
  return lines;
}
