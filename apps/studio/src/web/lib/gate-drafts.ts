import {
  BeatEditsSchema,
  ScriptEditsSchema,
  type BeatEdits,
  type GateId,
  type ScriptEdits,
} from '@explainer-studio/shared';

/**
 * What a reviewer typed at a gate (notes, the propose-rule tick, a JSON edit, G2's unsaved card
 * edits, G3's unsaved script edits), kept in
 * sessionStorage per run and gate (Phase 1D U4), so a reload, a 409 or a subject that moved on
 * never loses it. It records the subject it was written on: when the gate now reviews another
 * one, the page says so and keeps the text. Cleared once a decision is accepted. Storage can be
 * missing or throw (private windows, blocked site data): the page then simply keeps nothing.
 */

export interface GateDraft {
  /** The subject the reviewer was looking at when they started typing. */
  readonly subjectId: number | null;
  readonly notes: string;
  readonly proposeRule: boolean;
  /** The JSON edit box's text, or null when it is closed. */
  readonly json: string | null;
  /** G2's inline card edits not saved yet, by beat id. */
  readonly beats: BeatEdits;
  /** G3's inline narration, headline and tag edits not saved yet, by beat id. */
  readonly script: ScriptEdits;
}

export const EMPTY_DRAFT: GateDraft = {
  subjectId: null,
  notes: '',
  proposeRule: false,
  json: null,
  beats: {},
  script: {},
};

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const key = (runId: number, gate: GateId) => `gate-draft:${runId}:${gate}`;

function session(): Store | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Nothing typed: no notes, no JSON edit open, no card or script edited. */
export function isEmptyDraft(draft: GateDraft): boolean {
  return (
    draft.notes.trim() === '' &&
    draft.json === null &&
    Object.keys(draft.beats).length === 0 &&
    Object.keys(draft.script).length === 0
  );
}

export function loadDraft(runId: number, gate: GateId, store = session()): GateDraft {
  try {
    const raw = store?.getItem(key(runId, gate));
    return raw ? parseDraft(JSON.parse(raw)) : EMPTY_DRAFT;
  } catch {
    return EMPTY_DRAFT;
  }
}

export function saveDraft(runId: number, gate: GateId, draft: GateDraft, store = session()): void {
  try {
    if (isEmptyDraft(draft)) store?.removeItem(key(runId, gate));
    else store?.setItem(key(runId, gate), JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the draft lives only in the page.
  }
}

export function clearDraft(runId: number, gate: GateId, store = session()): void {
  try {
    store?.removeItem(key(runId, gate));
  } catch {
    // nothing kept
  }
}

function parseDraft(value: unknown): GateDraft {
  const v = (value ?? {}) as Record<string, unknown>;
  return {
    subjectId: typeof v['subjectId'] === 'number' ? v['subjectId'] : null,
    notes: typeof v['notes'] === 'string' ? v['notes'] : '',
    proposeRule: v['proposeRule'] === true,
    json: typeof v['json'] === 'string' ? v['json'] : null,
    beats: BeatEditsSchema.safeParse(v['beats']).data ?? {},
    script: ScriptEditsSchema.safeParse(v['script']).data ?? {},
  };
}
