import { FIELD_OWNERS, type FixField } from './review.ts';

/**
 * Who a gate's beat regenerate calls (pure; the CLI's line and the G3 page's say the same): the
 * agents owning the named fields, in order (only the Generator for a board-only fix), then the
 * Curator's review of the beat.
 */

const AGENT_LABELS = { scriptwriter: 'the Scriptwriter', generator: 'the Generator' } as const;

export function regenerateAgents(fields: readonly FixField[]): string[] {
  const owners = (['scriptwriter', 'generator'] as const).filter((owner) =>
    fields.some((f) => FIELD_OWNERS[f] === owner),
  );
  return [...owners.map((o) => AGENT_LABELS[o]), 'a Curator review of the beat'];
}

/** "Regenerating b2 (board): runs the Generator, then a Curator review of the beat." */
export function regenerateRunsLine(beatId: string, fields: readonly FixField[]): string {
  const [first, ...rest] = regenerateAgents(fields);
  const then = rest.length > 0 ? `, then ${rest.join(', then ')}` : '';
  return `Regenerating ${beatId} (${fields.join(', ')}): runs ${first}${then}.`;
}
