<script setup lang="ts">
import {
  applyScriptEdits,
  changedScriptEdits,
  type FixField,
  type GateContent,
  type GateDto,
  type MissingAssetDto,
  type ScriptEdit,
  type ScriptEdits,
} from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { fileUrl } from '#web/http/files.ts';
import {
  issuesByBeat,
  outcomeLines,
  sceneBeats,
  videoBadges,
  type SceneBeat,
  type ShownIssue,
} from '#web/lib/scenes-gate.ts';
import { subjectBeatIds } from '#web/lib/gate-view.ts';
import CuratorBadge from './CuratorBadge.vue';
import MissingAssetsPanel from './MissingAssetsPanel.vue';
import SceneBeatDetail from './SceneBeatDetail.vue';
import StillOverlay from './StillOverlay.vue';

/**
 * G3's body (Phase 1D U5): the last beat regenerate's outcome lines, the badges on the whole
 * video, then the beat list (stills and badge counts) beside one beat's detail. Narration,
 * headline and tag edits are kept per beat and saved together as one gate edit of the whole
 * spec (`applyScriptEdits`): the run re-times, curates and renders the stills again, then waits
 * here on the new version. A beat regenerate goes back with the note box's text as feedback.
 * The missing-assets panel resolves each id the library lacks; stills are versioned by what they
 * were drawn from, so the ones it redraws (and only those) refresh in place.
 */
type SpecSubject = Extract<GateContent, { gate: 'scenes' | 'draft' }>['spec'];

const props = defineProps<{
  content: Extract<GateContent, { gate: 'scenes' }>;
  gate: GateDto;
  /** The last decision's findings (an edit's warnings), by path into the saved spec. */
  issues: readonly ShownIssue[];
  feedback: string;
  canAct: boolean;
  busy: boolean;
  runId: number;
  /** The run's missing assets, read with the gate. */
  missing: readonly MissingAssetDto[];
  missingError: string | null;
}>();
const edits = defineModel<ScriptEdits>('edits', { required: true });
const emit = defineEmits<{
  save: [spec: SpecSubject];
  regenerate: [beatId: string, fields: FixField[]];
  /** A missing asset was resolved: reload the gate and its missing assets. */
  assetsChanged: [];
}>();

const spec = computed(() => props.content.spec);
const beats = computed(() => sceneBeats(spec.value, props.gate));
const whole = computed(() => videoBadges(props.gate.badges));
const outcomes = computed(() => outcomeLines(props.gate.regenerated));
const changed = computed(() => changedScriptEdits(spec.value.script, edits.value));
const changedCount = computed(() => Object.keys(changed.value).length);
const issues = computed(() => issuesByBeat(spec.value, props.issues));
const beatIndex = computed(() => subjectBeatIds(props.content));

/** The still shown full size (the detail's or a list thumbnail), if any. */
const zoomed = ref<{ src: string; label: string } | null>(null);

function zoom(beat: SceneBeat) {
  const src = stillUrl(beat);
  if (src) zoomed.value = { src, label: `Still of ${beat.beatId}` };
}

/** The beat shown: the one a regenerate was about, else the first. */
const selectedId = ref<string | null>(null);
watch(
  () => props.gate.regenerated?.decisionEventId,
  () => {
    const beatId = props.gate.regenerated?.requests[0]?.beatId;
    if (beatId) selectedId.value = beatId;
  },
  { immediate: true },
);
const selected = computed(
  () => beats.value.find((b) => b.beatId === selectedId.value) ?? beats.value[0] ?? null,
);

/**
 * A still's URL, versioned by what it was drawn from: a still drawn again on the same subject
 * (an asset approved) gets a new URL, the others keep theirs (and the browser's copy).
 */
function stillUrl(beat: SceneBeat): string | null {
  const subject = props.gate.subject;
  if (!beat.stillPath || !subject) return null;
  return fileUrl(beat.stillPath, { version: beat.stillVersion ?? subject.id });
}

function setEdit(beatId: string, edit: ScriptEdit) {
  edits.value = { ...edits.value, [beatId]: edit };
}

function save() {
  emit('save', applyScriptEdits(spec.value, edits.value));
}
</script>

<template>
  <div class="space-y-4" data-testid="scenes-gate">
    <ul
      v-if="outcomes.length"
      class="space-y-0.5 rounded border border-line bg-panel/60 px-4 py-2 font-mono text-sm"
      data-testid="regenerate-outcome"
    >
      <li
        v-for="(line, i) in outcomes"
        :key="i"
        :class="line.changed ? 'text-ok' : 'text-problem'"
        data-testid="outcome-line"
        :data-changed="line.changed"
      >
        {{ line.text }}
      </li>
    </ul>

    <div
      v-if="changedCount > 0"
      class="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded border border-focus/60 bg-canvas/95 px-4 py-2"
      data-testid="inline-edit-bar"
    >
      <p class="flex-1 text-sm text-ink">
        {{ changedCount }} {{ changedCount === 1 ? 'beat' : 'beats' }} changed, not saved. Saving
        sends the whole spec as your edit: a changed narration is timed again, its board moved onto
        the new words, then curated and its still rendered again.
      </p>
      <button
        type="button"
        class="label-mono rounded-sm border border-concept/80 px-3 py-1 text-concept hover:bg-concept/10 disabled:opacity-40"
        :disabled="!canAct || busy"
        data-testid="inline-save"
        @click="save"
      >
        Save as an edit
      </button>
      <button
        type="button"
        class="label-mono text-ink-muted hover:text-ink"
        data-testid="inline-discard"
        @click="edits = {}"
      >
        Discard
      </button>
    </div>

    <section v-if="whole.length" class="space-y-1.5" data-testid="video-badges">
      <p class="label-mono text-ink-muted">On the whole video</p>
      <ul class="space-y-1.5">
        <CuratorBadge v-for="(badge, i) in whole" :key="i" :badge="badge" />
      </ul>
    </section>

    <MissingAssetsPanel
      :run-id="runId"
      :items="missing"
      :spec="spec"
      :gate="gate"
      :can-act="canAct && !busy"
      :load-error="missingError"
      @changed="emit('assetsChanged')"
      @select-beat="(beatId) => (selectedId = beatId)"
    />

    <div class="grid gap-4 md:grid-cols-[12rem_minmax(0,1fr)]">
      <ol class="space-y-1.5" data-testid="scene-beats">
        <li v-for="beat in beats" :key="beat.beatId">
          <button
            type="button"
            class="flex w-full items-start gap-2 rounded-sm border px-2 py-1.5 text-left hover:bg-panel"
            :class="
              beat.beatId === selected?.beatId ? 'border-focus/80 bg-panel' : 'border-line-strong'
            "
            data-testid="scene-beat"
            :data-beat-id="beat.beatId"
            :data-selected="beat.beatId === selected?.beatId"
            @click="selectedId = beat.beatId"
          >
            <img
              v-if="stillUrl(beat)"
              :src="stillUrl(beat)!"
              alt=""
              title="Open full size"
              class="aspect-[9/16] w-12 shrink-0 cursor-zoom-in rounded-sm border border-line bg-media object-contain"
              data-testid="scene-beat-still"
              @click="zoom(beat)"
            />
            <span
              v-else
              class="aspect-[9/16] w-12 shrink-0 rounded-sm border border-dashed border-line"
            />
            <span class="min-w-0 flex-1 space-y-0.5">
              <span class="flex flex-wrap items-center gap-x-1.5">
                <span class="label-mono min-w-0 break-all text-ink">{{ beat.beatId }}</span>
                <span v-if="changed[beat.beatId]" class="label-mono text-focus">edited</span>
              </span>
              <span class="line-clamp-2 block text-xs text-ink-muted">
                {{ beat.script?.headline?.text ?? beat.script?.narration ?? beat.intent }}
              </span>
              <span class="flex gap-1.5 font-mono text-xs" data-testid="badge-counts">
                <span v-if="beat.counts.blocking" class="text-problem" data-testid="count-blocking"
                  >{{ beat.counts.blocking }} blocking</span
                >
                <span v-if="beat.counts.advisory" class="text-focus" data-testid="count-advisory"
                  >{{ beat.counts.advisory }} advisory</span
                >
                <span v-if="beat.badges.length === 0" class="text-ok">clean</span>
              </span>
            </span>
          </button>
        </li>
      </ol>

      <SceneBeatDetail
        v-if="selected"
        :key="selected.beatId"
        :beat="selected"
        :still-url="stillUrl(selected)"
        :edit="edits[selected.beatId]"
        :editable="canAct"
        :issues="issues.get(selected.beatId) ?? []"
        :beat-index="beatIndex"
        :feedback="feedback"
        :can-act="canAct"
        :busy="busy"
        @edit="(edit) => setEdit(selected!.beatId, edit)"
        @regenerate="(fields) => emit('regenerate', selected!.beatId, fields)"
        @zoom="zoom(selected!)"
      />
    </div>
    <StillOverlay v-if="zoomed" :src="zoomed.src" :label="zoomed.label" @close="zoomed = null" />
  </div>
</template>
