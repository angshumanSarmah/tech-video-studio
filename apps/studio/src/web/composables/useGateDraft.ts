import type { BeatEdits, GateId, ScriptEdits } from '@explainer-studio/shared';
import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { clearDraft, isEmptyDraft, loadDraft, saveDraft } from '#web/lib/gate-drafts.ts';

/**
 * What the reviewer types at a gate (notes, the propose-rule tick, the JSON edit, G2's card
 * edits, G3's script edits) and the subject they started typing on, kept in sessionStorage per run and gate
 * (`gate-drafts.ts`) as it changes. `restore()` reads it back once the gate has loaded;
 * `reset()` empties it after a decision went through.
 */
export function useGateDraft(
  runId: MaybeRefOrGetter<number>,
  gate: MaybeRefOrGetter<GateId | null>,
  shownSubjectId: MaybeRefOrGetter<number | null>,
) {
  const notes = ref('');
  const proposeRule = ref(false);
  const json = ref<string | null>(null);
  const beats = ref<BeatEdits>({});
  const script = ref<ScriptEdits>({});
  /** The subject the draft was written on (an edit names it, so a stale one is a 409). */
  const subjectId = ref<number | null>(null);
  let restored = false;

  function restore() {
    const which = toValue(gate);
    if (restored || !which) return;
    restored = true;
    const draft = loadDraft(toValue(runId), which);
    notes.value = draft.notes;
    proposeRule.value = draft.proposeRule;
    json.value = draft.json;
    beats.value = draft.beats;
    script.value = draft.script;
    subjectId.value = draft.subjectId;
  }

  function reset() {
    notes.value = '';
    proposeRule.value = false;
    json.value = null;
    beats.value = {};
    script.value = {};
    subjectId.value = null;
    const which = toValue(gate);
    if (which) clearDraft(toValue(runId), which);
  }

  /** A new run or gate: read its own draft on the next restore. */
  function forget() {
    restored = false;
  }

  /** Marks the draft as written on the subject shown now (opening an edit on it). */
  function startOn(id: number) {
    subjectId.value = id;
  }

  watch(
    [notes, proposeRule, json, beats, script],
    () => {
      const which = toValue(gate);
      if (!restored || !which) return;
      const draft = {
        subjectId: subjectId.value,
        notes: notes.value,
        proposeRule: proposeRule.value,
        json: json.value,
        beats: beats.value,
        script: script.value,
      };
      if (isEmptyDraft(draft)) subjectId.value = null;
      else subjectId.value ??= toValue(shownSubjectId);
      saveDraft(toValue(runId), which, { ...draft, subjectId: subjectId.value });
    },
    { deep: true },
  );

  return { notes, proposeRule, json, beats, script, subjectId, restore, reset, forget, startOn };
}
