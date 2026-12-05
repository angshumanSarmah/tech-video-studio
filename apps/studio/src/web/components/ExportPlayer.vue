<script setup lang="ts">
import type { ExportDto } from '@explainer-studio/shared';
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { errorMessage } from '#web/http/client.ts';
import { fileUrl, readFileText } from '#web/http/files.ts';
import { exportFacts, srtToVtt, uploadTitle } from '#web/lib/exports.ts';

/**
 * A finished video over the page: its MP4 from the file route (range requests, so it seeks)
 * with its SRT as a subtitles track. A `<track>` reads only WebVTT, so the SRT is fetched and
 * converted (`srtToVtt`) into a blob URL; without it the video still plays. The video burns its
 * captions in, so the track loads hidden (cues read, nothing drawn) and the player's CC button
 * turns it on. Esc or a click outside the video closes it.
 */
const props = defineProps<{ item: ExportDto }>();
const emit = defineEmits<{ close: [] }>();

const track = ref<HTMLTrackElement | null>(null);
const subtitlesUrl = ref<string | null>(null);
const subtitlesError = ref<string | null>(null);

async function loadSubtitles() {
  try {
    const vtt = srtToVtt(await readFileText(props.item.srtPath));
    subtitlesUrl.value = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    await nextTick();
    // Hidden, not disabled: its cues load, so CC shows them at once; not showing, since the
    // video already burns the same captions in.
    const loaded = track.value?.track;
    if (loaded) loaded.mode = 'hidden';
  } catch (e) {
    subtitlesError.value = `No subtitles: ${errorMessage(e)}`;
  }
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  void loadSubtitles();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  if (subtitlesUrl.value) URL.revokeObjectURL(subtitlesUrl.value);
});
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-canvas/90 p-4"
      role="dialog"
      aria-modal="true"
      :aria-label="uploadTitle(item)"
      data-testid="export-player"
      :data-export-id="item.id"
      @click.self="emit('close')"
    >
      <div class="flex w-full max-w-3xl items-baseline gap-3" @click.self="emit('close')">
        <h2 class="min-w-0 flex-1 truncate text-ink" data-testid="export-player-title">
          {{ uploadTitle(item) }}
        </h2>
        <span class="label-mono shrink-0 text-ink-muted">{{ exportFacts(item) }}</span>
        <button
          type="button"
          class="label-mono shrink-0 text-ink-muted hover:text-ink"
          data-testid="export-player-close"
          @click="emit('close')"
        >
          Close · Esc
        </button>
      </div>
      <video
        :src="fileUrl(item.mp4Path, { version: item.createdAt })"
        :poster="
          item.thumbnailPath ? fileUrl(item.thumbnailPath, { version: item.createdAt }) : undefined
        "
        controls
        autoplay
        preload="metadata"
        class="max-h-[calc(100%-4rem)] max-w-full rounded-sm border border-line bg-media"
        data-testid="export-video"
      >
        <track
          v-if="subtitlesUrl"
          ref="track"
          kind="subtitles"
          srclang="en"
          label="Subtitles"
          :src="subtitlesUrl"
          data-testid="export-subtitles"
        />
      </video>
      <p
        v-if="subtitlesError"
        class="font-mono text-xs text-problem"
        data-testid="export-player-error"
      >
        {{ subtitlesError }}
      </p>
    </div>
  </Teleport>
</template>
