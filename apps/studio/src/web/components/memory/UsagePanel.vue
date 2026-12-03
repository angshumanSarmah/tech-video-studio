<script setup lang="ts">
import { RECENT_VIDEOS, type UsageKind, type UsageSummary } from '@explainer-studio/shared';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import {
  barPercent,
  isRepeated,
  kindLabel,
  MAIN_USAGE_KINDS,
  moreKinds,
  repeatLine,
  repeatsOf,
  USAGE_VIDEO_OPTIONS,
  videoTitle,
  type StructureField,
} from '#web/lib/memory-page.ts';

/**
 * Usage over the last N exported videos (P1D.8): each video's hook, ending and main pattern
 * sequence (the newest `RECENT_VIDEOS` marked: the Director and the Curator compare with those),
 * repeats across the videos named, and per kind how many videos used each value, as plain bars.
 */
const props = defineProps<{ usage: UsageSummary; videos: number }>();
const emit = defineEmits<{ 'update:videos': [n: number] }>();

const shown = computed(() => props.usage.videos);
const FIELDS: { field: StructureField; label: string }[] = [
  { field: 'hooks', label: 'Hook' },
  { field: 'sequences', label: 'Main sequence' },
  { field: 'endings', label: 'Ending' },
];
const repeats = computed(() =>
  FIELDS.map(({ field, label }) => ({ field, label, list: repeatsOf(shown.value, field) })),
);
const more = computed(() => moreKinds(props.usage.counts));
const countsOf = (kind: UsageKind) => props.usage.counts[kind] ?? [];
</script>

<template>
  <section class="space-y-5" data-testid="usage-panel">
    <div class="flex flex-wrap items-center gap-3">
      <h2 class="label-mono text-ink-muted">Usage</h2>
      <label class="flex items-center gap-2 text-sm text-ink-muted">
        over the last
        <select
          :value="videos"
          class="rounded-sm border border-line-strong bg-canvas px-2 py-0.5 text-sm"
          data-testid="usage-videos"
          @change="emit('update:videos', Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="n in USAGE_VIDEO_OPTIONS" :key="n" :value="n">{{ n }}</option>
        </select>
        exported videos
      </label>
      <span class="label-mono text-ink-faint" data-testid="usage-count"
        >{{ shown.length }} found</span
      >
    </div>

    <p v-if="shown.length === 0" class="text-sm text-ink-faint" data-testid="usage-empty">
      No exported video yet: usage is recorded when a final render exports.
    </p>
    <template v-else>
      <table class="w-full text-left text-sm" data-testid="usage-videos-table">
        <thead class="label-mono text-ink-faint">
          <tr>
            <th class="py-1 pr-3 font-normal">Video</th>
            <th v-for="f in FIELDS" :key="f.field" class="py-1 pr-3 font-normal">{{ f.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(video, i) in shown"
            :key="video.videoRunId"
            class="border-t border-line/60 align-top"
            data-testid="usage-video"
            :data-run-id="video.videoRunId"
          >
            <td class="py-1.5 pr-3">
              <RouterLink :to="`/runs/${video.videoRunId}`" class="text-ink hover:underline">{{
                videoTitle(video)
              }}</RouterLink>
              <span
                v-if="i < RECENT_VIDEOS"
                class="label-mono ml-2 text-concept"
                title="The Director and the Curator compare a new video with these"
                data-testid="usage-recent"
                >recent</span
              >
              <p class="text-xs text-ink-faint">
                {{ new Date(video.exportedAt).toLocaleString() }}
              </p>
            </td>
            <td v-for="f in FIELDS" :key="f.field" class="py-1.5 pr-3 font-mono text-xs">
              <span v-if="video[f.field].length === 0" class="text-ink-faint">–</span>
              <span
                v-for="value in video[f.field]"
                :key="value"
                class="mr-2 inline-block"
                :class="isRepeated(shown, f.field, value) ? 'text-focus' : 'text-ink'"
                :data-testid="`usage-${f.field}`"
                >{{ value }}<template v-if="isRepeated(shown, f.field, value)"> ↻</template></span
              >
            </td>
          </tr>
        </tbody>
      </table>

      <ul class="space-y-1 text-sm" data-testid="usage-repeats">
        <li v-for="r in repeats" :key="r.field" :data-field="r.field" data-testid="usage-repeat">
          <span :class="r.list.length ? 'text-focus' : 'text-ok'">{{
            repeatLine(r.field, r.list)
          }}</span>
          <span
            v-for="rep in r.list"
            :key="rep.value"
            class="ml-2 font-mono text-xs text-ink-muted"
          >
            {{ rep.value }} ({{ rep.videos.length }} videos)
          </span>
        </li>
      </ul>

      <div class="grid gap-6 lg:grid-cols-3">
        <div
          v-for="kind in MAIN_USAGE_KINDS"
          :key="kind"
          class="space-y-1"
          :data-kind="kind"
          data-testid="usage-kind"
        >
          <h3 class="label-mono text-ink-muted">{{ kindLabel(kind) }}</h3>
          <p v-if="countsOf(kind).length === 0" class="text-xs text-ink-faint">None used.</p>
          <div v-for="c in countsOf(kind)" :key="c.value" class="text-xs" data-testid="usage-bar">
            <div class="flex justify-between gap-2">
              <span class="truncate font-mono text-ink">{{ c.value }}</span>
              <span class="label-mono shrink-0 text-ink-faint"
                >{{ c.videos }}/{{ shown.length }}</span
              >
            </div>
            <div class="h-1.5 rounded-sm bg-line/60">
              <div
                class="h-full rounded-sm bg-concept/70"
                :style="{ width: `${barPercent(c, shown.length)}%` }"
              />
            </div>
          </div>
        </div>
      </div>

      <details class="rounded border border-line px-3 py-2" data-testid="usage-more">
        <summary class="label-mono cursor-pointer text-ink-muted">More kinds</summary>
        <div class="mt-3 grid gap-6 lg:grid-cols-3">
          <div
            v-for="kind in more"
            :key="kind"
            class="space-y-1"
            :data-kind="kind"
            data-testid="usage-kind"
          >
            <h3 class="label-mono text-ink-muted">{{ kindLabel(kind) }}</h3>
            <p v-if="countsOf(kind).length === 0" class="text-xs text-ink-faint">None used.</p>
            <div v-for="c in countsOf(kind)" :key="c.value" class="text-xs" data-testid="usage-bar">
              <div class="flex justify-between gap-2">
                <span class="truncate font-mono text-ink">{{ c.value }}</span>
                <span class="label-mono shrink-0 text-ink-faint"
                  >{{ c.videos }}/{{ shown.length }}</span
                >
              </div>
              <div class="h-1.5 rounded-sm bg-line/60">
                <div
                  class="h-full rounded-sm bg-concept/70"
                  :style="{ width: `${barPercent(c, shown.length)}%` }"
                />
              </div>
            </div>
          </div>
        </div>
      </details>
    </template>
  </section>
</template>
