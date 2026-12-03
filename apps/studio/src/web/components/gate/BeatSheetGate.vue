<script setup lang="ts">
import {
  applyBeatEdits,
  changedBeatEdits,
  type BeatEdit,
  type BeatEdits,
  type GateContent,
  type GateIssue,
  type RunDetailDto,
} from '@explainer-studio/shared';
import { computed } from 'vue';
import {
  beatRoles,
  beatValues,
  issuesByBeat,
  lengthRule,
  lengthState,
  planVideos,
  requestsByBeat,
} from '#web/lib/beat-sheet.ts';
import BeatCard from './BeatCard.vue';

/**
 * G2's body (Phase 1D U4): the plan at a glance (format, hook, devices, hero metric, running
 * example, planted question and its payoff, rejected alternative, ending), then each video (the
 * whole plan, or each part) with its length against target and the run's rule, its chapters and
 * their beats as cards. A finding whose path names a beat shows on its card too. Intent and
 * seconds are edited on the cards and saved together as one gate edit (`applyBeatEdits`).
 */
const props = defineProps<{
  content: Extract<GateContent, { gate: 'beat_sheet' }>;
  run: RunDetailDto | null;
  blocking: readonly GateIssue[];
  warnings: readonly GateIssue[];
  canAct: boolean;
  busy: boolean;
}>();
const edits = defineModel<BeatEdits>('edits', { required: true });
const emit = defineEmits<{ save: [plan: typeof props.content.plan] }>();

const plan = computed(() => props.content.plan);
const story = computed(() => plan.value.story);
const changed = computed(() => changedBeatEdits(plan.value, edits.value));
const changedCount = computed(() => Object.keys(changed.value).length);
const videos = computed(() =>
  planVideos(plan.value, (beat) => beatValues(beat, edits.value[beat.id]).targetSec),
);
const requests = computed(() => requestsByBeat(plan.value));
const beatIssues = computed(() =>
  issuesByBeat([
    ...props.blocking.map((i) => ({ ...i, severity: 'blocking' as const })),
    ...props.warnings.map((i) => ({ ...i, severity: 'warning' as const })),
  ]),
);
const rule = computed(() => (props.run ? lengthRule(props.run) : null));

const LENGTH_CLASSES = {
  ok: 'text-ok',
  over: 'text-problem',
  under: 'text-focus',
  unknown: 'text-ink-muted',
} as const;

function setEdit(beatId: string, edit: BeatEdit) {
  edits.value = { ...edits.value, [beatId]: edit };
}

function save() {
  emit('save', applyBeatEdits(plan.value, edits.value));
}
</script>

<template>
  <div class="space-y-6" data-testid="beat-sheet-gate">
    <div
      v-if="changedCount > 0"
      class="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded border border-focus/60 bg-canvas/95 px-4 py-2"
      data-testid="inline-edit-bar"
    >
      <p class="flex-1 text-sm text-ink">
        {{ changedCount }} {{ changedCount === 1 ? 'beat' : 'beats' }} changed, not saved. Saving
        sends the whole plan as your edit; a video's target follows its beats' seconds.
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

    <section
      id="item-meta"
      class="space-y-2 rounded border border-line bg-panel/60 px-4 py-3 text-sm"
      data-testid="plan-summary"
    >
      <h2 class="text-base font-semibold text-ink">{{ plan.meta.title }}</h2>
      <p class="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-ink-muted">
        <span>{{ plan.meta.topicClass }}</span>
        <span>format {{ plan.meta.format }}</span>
        <span>hook {{ story.hook.kind }}</span>
        <span v-if="story.metaphorWorld">world {{ story.metaphorWorld.replaceAll('_', ' ') }}</span>
        <span v-if="rule" data-testid="length-rule">run length {{ rule }}</span>
      </p>
      <p v-if="story.devices.length" class="text-xs" data-testid="plan-devices">
        <span class="label-mono mr-2 text-ink-faint">devices</span>
        <span class="text-concept">{{
          story.devices.map((d) => d.replaceAll('_', ' ')).join(' · ')
        }}</span>
      </p>
      <p v-if="story.heroMetric" class="text-xs">
        <span class="label-mono mr-2 text-ink-faint">hero metric</span>
        <span class="text-ink">{{ story.heroMetric.label }}: {{ story.heroMetric.value }}</span>
      </p>
      <p v-if="story.runningExample" class="text-xs">
        <span class="label-mono mr-2 text-ink-faint">running example</span>
        <span class="text-ink-muted">{{ story.runningExample }}</span>
      </p>
      <p v-if="plan.lengthReason" id="item-lengthReason" class="text-xs">
        <span class="label-mono mr-2 text-ink-faint">why this long</span>
        <span class="text-ink-muted">{{ plan.lengthReason }}</span>
      </p>
      <div
        v-if="story.plantedQuestion"
        id="item-plantedQuestion"
        class="rounded-sm border border-concept/50 bg-concept/5 px-3 py-2"
        data-testid="planted-question"
      >
        <p class="label-mono text-concept">Planted question</p>
        <p class="text-ink">“{{ story.plantedQuestion.text }}”</p>
        <p class="font-mono text-xs text-ink-muted">
          asked in {{ story.plantedQuestion.beatId }} · answered in
          {{ story.plantedQuestion.payoffBeatId }}
        </p>
      </div>
      <p v-if="story.rejectedAlternative" id="item-rejectedAlternative" class="text-xs">
        <span class="label-mono mr-2 text-ink-faint">rejected alternative</span>
        <span class="text-ink-muted">{{ story.rejectedAlternative.summary }}</span>
        <span class="ml-1 font-mono text-ink-faint">
          ({{ story.rejectedAlternative.beatId
          }}<template v-if="story.rejectedAlternative.chosenBeatId">
            → {{ story.rejectedAlternative.chosenBeatId }}</template
          >)
        </span>
      </p>
    </section>

    <section
      v-for="video in videos"
      :id="video.part ? `item-parts-${video.part - 1}` : 'item-beats'"
      :key="video.part ?? 'video'"
      class="scroll-mt-24 space-y-3"
      data-testid="plan-video"
    >
      <header class="flex flex-wrap items-baseline gap-3">
        <h3 v-if="video.part" class="text-sm font-semibold text-ink" data-testid="part-title">
          Part {{ video.part }}: {{ video.title }}
        </h3>
        <h3 v-else class="label-mono text-ink-muted">Beats</h3>
        <span v-if="video.mainIdea" class="text-xs text-ink-muted">{{ video.mainIdea }}</span>
        <span
          class="ml-auto font-mono text-sm"
          :class="LENGTH_CLASSES[lengthState(video.plannedSec, video.targetSec)]"
          :data-state="lengthState(video.plannedSec, video.targetSec)"
          data-testid="video-length"
        >
          {{ video.plannedSec }} s planned<template v-if="video.targetSec !== null">
            · target {{ video.targetSec }} s</template
          >
        </span>
      </header>
      <div
        v-for="group in video.chapters"
        :key="group.chapter.id"
        class="space-y-2 rounded border border-line/70 bg-panel/30 px-3 py-3"
        data-testid="plan-chapter"
      >
        <h4 class="flex flex-wrap items-baseline gap-2">
          <span class="label-mono text-focus">{{ group.chapter.title }}</span>
          <span v-if="group.chapter.question" class="text-xs text-ink-muted">{{
            group.chapter.question
          }}</span>
        </h4>
        <ol class="grid gap-2 lg:grid-cols-2">
          <BeatCard
            v-for="{ beat, index } in group.beats"
            :key="beat.id"
            :beat="beat"
            :index="index"
            :roles="beatRoles(plan, beat)"
            :requests="requests.byBeat.get(beat.id) ?? []"
            :issues="beatIssues.get(index) ?? []"
            :edit="edits[beat.id]"
            :editable="canAct"
            @edit="(edit) => setEdit(beat.id, edit)"
          />
        </ol>
      </div>
    </section>

    <section
      id="item-ending"
      class="space-y-1 rounded border border-line bg-panel/60 px-4 py-3 text-sm"
      data-testid="plan-ending"
    >
      <p class="label-mono text-ink-muted">Ending · {{ story.ending.kind.replaceAll('_', ' ') }}</p>
      <ol v-if="story.ending.specCard" class="list-decimal pl-5 font-mono text-xs text-ink">
        <li v-for="line in story.ending.specCard.lines" :key="line">{{ line }}</li>
      </ol>
      <p v-if="story.ending.cta" class="text-xs text-ink-muted">CTA: {{ story.ending.cta }}</p>
    </section>

    <section
      v-if="requests.unplaced.length"
      class="space-y-1 rounded border border-dashed border-concept/50 px-4 py-3 text-xs"
      data-testid="unplaced-requests"
    >
      <p class="label-mono text-concept">Backlog requests for the video</p>
      <p v-for="r in requests.unplaced" :key="r.name" class="text-ink-muted">
        <span class="text-ink">{{ r.name }}</span>: {{ r.description }} (drawn with
        {{ r.fallbackUsed }})
      </p>
    </section>
  </div>
</template>
