<script setup lang="ts">
import type { FixField, GateContent, GateDto } from '@explainer-studio/shared';
import { computed, nextTick, ref, watch } from 'vue';
import { fileUrl } from '#web/http/files.ts';
import {
  beatAtSec,
  draftMarkers,
  draftVersion,
  finalBlockers,
  formatClock,
} from '#web/lib/draft-gate.ts';
import { outcomeLines, sceneBeats, videoBadges, type SceneBeat } from '#web/lib/scenes-gate.ts';
import CuratorBadge from './CuratorBadge.vue';
import RegenerateBeat from './RegenerateBeat.vue';
import StillOverlay from './StillOverlay.vue';

/**
 * G4's body (Phase 1D U6): the joined draft in a player with its chapters and beats marked
 * under it (clicking one seeks there), the stills strip (a still seeks to its beat), what keeps
 * the final from rendering (each linked to its beat), and the beat on screen with its badges
 * and "Regenerate this beat" (the G3 component). The player's URL is versioned by the subject,
 * so the draft rendered after a regenerate (only the changed clips are rendered again) reloads.
 */
const props = defineProps<{
  content: Extract<GateContent, { gate: 'draft' }>;
  gate: GateDto;
  feedback: string;
  canAct: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ regenerate: [beatId: string, fields: FixField[]] }>();

const spec = computed(() => props.content.spec);
const markers = computed(() => draftMarkers(spec.value));
const beats = computed(() => sceneBeats(spec.value, props.gate));
const whole = computed(() => videoBadges(props.gate.badges));
const blockers = computed(() => finalBlockers(spec.value, props.gate.blocking));
const outcomes = computed(() => outcomeLines(props.gate.regenerated));
const src = computed(() =>
  props.gate.draftPath
    ? fileUrl(props.gate.draftPath, { version: draftVersion(props.gate) ?? '' })
    : null,
);

const player = ref<HTMLVideoElement | null>(null);
const currentSec = ref(0);
/** The beat shown: the one played or picked; at first the one a regenerate was about. */
const selectedId = ref<string | null>(null);
watch(
  () => props.gate.regenerated?.decisionEventId,
  () => {
    const beatId = props.gate.regenerated?.requests[0]?.beatId;
    if (beatId) selectedId.value = beatId;
  },
  { immediate: true },
);
const selected = computed<SceneBeat | null>(
  () => beats.value.find((b) => b.beatId === selectedId.value) ?? beats.value[0] ?? null,
);
const selectedMarker = computed(() =>
  markers.value.beats.find((b) => b.beatId === selected.value?.beatId),
);
const playheadPct = computed(
  () => (Math.min(currentSec.value, markers.value.durationSec) / markers.value.durationSec) * 100,
);

function onTime() {
  const sec = player.value?.currentTime ?? 0;
  currentSec.value = sec;
  const beatId = beatAtSec(markers.value, sec);
  if (beatId && !player.value?.paused) selectedId.value = beatId;
}

/** Shows a beat and puts the player at its start. */
function seek(beatId: string) {
  selectedId.value = beatId;
  const marker = markers.value.beats.find((b) => b.beatId === beatId);
  if (!marker) return;
  currentSec.value = marker.startSec;
  if (player.value) player.value.currentTime = marker.startSec;
  void nextTick(() =>
    document
      .getElementById(`beat-${beatId}`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }),
  );
}

function stillUrl(beat: SceneBeat): string | null {
  const subject = props.gate.subject;
  if (!beat.stillPath || !subject) return null;
  return fileUrl(beat.stillPath, { version: beat.stillVersion ?? subject.id });
}

const zoomed = ref<{ src: string; label: string } | null>(null);
function zoom(beat: SceneBeat) {
  const url = stillUrl(beat);
  if (url) zoomed.value = { src: url, label: `Still of ${beat.beatId}` };
}
</script>

<template>
  <div class="space-y-4" data-testid="draft-gate">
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

    <section
      v-if="blockers.length"
      class="space-y-1.5 rounded border border-problem/50 bg-problem/5 px-4 py-3"
      data-testid="final-blockers"
    >
      <p class="label-mono text-problem">The final render would be refused</p>
      <ul class="space-y-1">
        <li
          v-for="(blocker, i) in blockers"
          :key="i"
          class="flex flex-wrap items-start gap-2 text-sm"
          data-testid="final-blocker"
        >
          <span v-if="blocker.code" class="label-mono shrink-0 pt-0.5 text-problem">{{
            blocker.code
          }}</span>
          <span class="min-w-0 flex-1 text-ink" :title="blocker.path ?? undefined">{{
            blocker.message
          }}</span>
          <button
            v-for="beatId in blocker.beatIds"
            :key="beatId"
            type="button"
            class="label-mono shrink-0 text-ink-faint hover:text-ink"
            data-testid="blocker-beat"
            :data-beat-id="beatId"
            @click="seek(beatId)"
          >
            Beat {{ beatId }} ↓
          </button>
        </li>
      </ul>
    </section>

    <section v-if="whole.length" class="space-y-1.5" data-testid="video-badges">
      <p class="label-mono text-ink-muted">On the whole video</p>
      <ul class="space-y-1.5">
        <CuratorBadge v-for="(badge, i) in whole" :key="i" :badge="badge" />
      </ul>
    </section>

    <div class="grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div class="space-y-2">
        <video
          v-if="src"
          :key="src"
          ref="player"
          :src="src"
          controls
          preload="metadata"
          class="aspect-[9/16] w-full rounded-sm border border-line bg-media"
          data-testid="draft-player"
          @timeupdate="onTime"
          @seeked="onTime"
        />
        <p
          v-else
          class="flex aspect-[9/16] w-full items-center justify-center rounded-sm border border-dashed border-line px-4 text-center text-xs text-ink-faint"
          data-testid="draft-missing"
        >
          No draft of this version yet: it renders before the gate waits here.
        </p>

        <div class="space-y-1" data-testid="draft-markers">
          <div class="relative h-5">
            <span
              v-for="chapter in markers.chapters"
              :key="chapter.chapterId"
              class="label-mono absolute top-0 truncate border-l border-focus/60 pl-1 text-[10px] text-focus"
              :style="{ left: `${chapter.leftPct}%`, width: `${chapter.widthPct}%` }"
              :title="`${chapter.title} · ${formatClock(chapter.startSec)}`"
              data-testid="chapter-marker"
              >{{ chapter.title }}</span
            >
          </div>
          <div class="relative h-7 rounded-sm bg-panel">
            <button
              v-for="beat in markers.beats"
              :key="beat.beatId"
              type="button"
              class="label-mono absolute top-0 h-full truncate border-r border-canvas px-1 text-[10px] hover:bg-concept/10"
              :class="
                beat.beatId === selected?.beatId ? 'bg-concept/25 text-ink' : 'text-ink-muted'
              "
              :style="{ left: `${beat.leftPct}%`, width: `${beat.widthPct}%` }"
              :title="`${beat.beatId} · ${formatClock(beat.startSec)}`"
              data-testid="beat-marker"
              :data-beat-id="beat.beatId"
              @click="seek(beat.beatId)"
            >
              {{ beat.beatId }}
            </button>
            <span
              class="pointer-events-none absolute top-0 h-full w-px bg-focus"
              :style="{ left: `${playheadPct}%` }"
              data-testid="playhead"
            />
          </div>
          <p class="label-mono text-right text-ink-faint">
            {{ formatClock(currentSec) }} / {{ formatClock(markers.durationSec) }}
          </p>
        </div>
      </div>

      <article
        v-if="selected"
        class="min-w-0 space-y-3"
        data-testid="draft-beat-detail"
        :data-beat-id="selected.beatId"
      >
        <header class="flex flex-wrap items-baseline gap-2">
          <h3 class="label-mono text-ink">{{ selected.beatId }}</h3>
          <span v-if="selected.chapterTitle" class="label-mono text-focus">{{
            selected.chapterTitle
          }}</span>
          <span v-if="selectedMarker" class="label-mono text-ink-faint"
            >{{ formatClock(selectedMarker.startSec) }}–{{
              formatClock(selectedMarker.endSec)
            }}</span
          >
        </header>
        <p class="text-xs text-ink-muted">{{ selected.intent }}</p>
        <p
          v-if="selected.script?.headline"
          class="text-sm font-semibold text-ink"
          data-testid="draft-beat-headline"
        >
          {{ selected.script.headline.text }}
        </p>
        <p class="text-sm text-ink" data-testid="draft-beat-narration">
          {{ selected.script?.narration }}
        </p>
        <ul v-if="selected.badges.length" class="space-y-1.5" data-testid="draft-beat-badges">
          <CuratorBadge v-for="(badge, i) in selected.badges" :key="i" :badge="badge" />
        </ul>
        <RegenerateBeat
          :beat-id="selected.beatId"
          :feedback="feedback"
          :can-act="canAct"
          :busy="busy"
          @regenerate="(fields) => emit('regenerate', selected!.beatId, fields)"
        />
      </article>
    </div>

    <section class="space-y-1.5">
      <p class="label-mono text-ink-muted">Stills · click one to play its beat</p>
      <ol class="flex gap-2 overflow-x-auto pb-2" data-testid="draft-stills">
        <li
          v-for="beat in beats"
          :id="`beat-${beat.beatId}`"
          :key="beat.beatId"
          class="w-24 shrink-0 space-y-0.5"
        >
          <button
            type="button"
            class="block w-full rounded-sm border p-0.5"
            :class="beat.beatId === selected?.beatId ? 'border-focus' : 'border-line-strong'"
            :title="`Play ${beat.beatId}`"
            data-testid="draft-still"
            :data-beat-id="beat.beatId"
            @click="seek(beat.beatId)"
            @dblclick="zoom(beat)"
          >
            <img
              v-if="stillUrl(beat)"
              :src="stillUrl(beat)!"
              :alt="`Still of ${beat.beatId}`"
              class="aspect-[9/16] w-full rounded-sm bg-media object-contain"
            />
            <span
              v-else
              class="block aspect-[9/16] w-full rounded-sm border border-dashed border-line"
            />
          </button>
          <p class="label-mono flex justify-between gap-1 text-[10px] text-ink-muted">
            <span class="min-w-0 truncate" :title="beat.beatId">{{ beat.beatId }}</span>
            <span v-if="beat.counts.blocking" class="text-problem"
              >{{ beat.counts.blocking }}!</span
            >
          </p>
        </li>
      </ol>
    </section>
    <StillOverlay v-if="zoomed" :src="zoomed.src" :label="zoomed.label" @close="zoomed = null" />
  </div>
</template>
