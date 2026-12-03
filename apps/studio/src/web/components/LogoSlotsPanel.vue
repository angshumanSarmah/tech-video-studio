<script setup lang="ts">
import type { LogoSlotDto, RunLogosResponse } from '@explainer-studio/shared';
import { ref, watch } from 'vue';
import { getRunLogos, removeLogo, uploadLogo } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import { fileUrl } from '#web/http/files.ts';
import { refusalLines } from '#web/lib/api-errors.ts';

/**
 * A run's logo slots (P1D.6): the `logo_…` slots its video declares, each filled with your own
 * SVG or PNG (at most 300 KB and 1024 px; never fetched, never drawn by an agent) or still a
 * placeholder, which the final render refuses. A run waiting at gate 3 or 4 renders the beats
 * drawing the slot again. Shown only when the video declares slots. `refreshKey` reloads it as
 * the run moves on (its spec may declare slots later).
 */
const props = defineProps<{ runId: number; refreshKey: string }>();
const emit = defineEmits<{ changed: [] }>();

const logos = ref<RunLogosResponse | null>(null);
const error = ref<string | null>(null);
const busy = ref<string | null>(null);
const lines = ref<Record<string, string>>({});
/** Bumped per slot changed here, so its image reloads. */
const versions = ref<Record<string, number>>({});

async function load() {
  try {
    logos.value = await getRunLogos(props.runId);
    error.value = null;
  } catch (e) {
    error.value = errorMessage(e);
  }
}
watch(() => [props.runId, props.refreshKey], load, { immediate: true });

async function change(slot: LogoSlotDto, run: () => Promise<{ refreshed: boolean }>, done: string) {
  busy.value = slot.id;
  lines.value = { ...lines.value, [slot.id]: '' };
  try {
    const { refreshed } = await run();
    versions.value = { ...versions.value, [slot.id]: (versions.value[slot.id] ?? 0) + 1 };
    lines.value = {
      ...lines.value,
      [slot.id]: refreshed ? `${done} The beats drawing it render again.` : done,
    };
    await load();
    emit('changed');
  } catch (e) {
    lines.value = { ...lines.value, [slot.id]: refusalLines(e, errorMessage).join(' ') };
  } finally {
    busy.value = null;
  }
}

function pick(slot: LogoSlotDto, event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void change(slot, () => uploadLogo(props.runId, slot.id, file), 'Your file is in.');
}

/** What fills the slot, and the beats drawing it. */
function slotState(slot: LogoSlotDto): string {
  const state = slot.path ? 'your file (user-supplied)' : 'placeholder: the final refuses it';
  return slot.beatIds.length ? `${state} · ${slot.beatIds.join(', ')}` : state;
}

const remove = (slot: LogoSlotDto) =>
  void change(slot, () => removeLogo(props.runId, slot.id), 'Removed: a placeholder again.');
</script>

<template>
  <section
    v-if="logos && logos.slots.length"
    class="space-y-2 rounded border border-line bg-panel/60 px-4 py-3"
    data-testid="logo-slots"
  >
    <h3 class="label-mono text-ink-muted">Logo slots</h3>
    <p class="text-xs text-ink-faint">Per video, supplied by you: SVG or PNG, at most 300 KB.</p>
    <ul class="space-y-3">
      <li
        v-for="slot in logos.slots"
        :key="slot.id"
        class="space-y-1"
        data-testid="logo-slot"
        :data-slot-id="slot.id"
      >
        <div class="flex items-center gap-2">
          <span
            class="inline-flex size-12 shrink-0 items-center justify-center rounded-sm border border-line bg-tile p-1"
          >
            <img
              v-if="slot.path"
              :src="fileUrl(slot.path, { version: versions[slot.id] ?? 0 })"
              :alt="slot.label"
              class="size-full object-contain"
              data-testid="logo-image"
            />
            <span v-else class="label-mono text-tile-ink">?</span>
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm text-ink">{{ slot.label }}</p>
            <p class="truncate font-mono text-xs text-ink-faint">{{ slot.id }}</p>
            <p
              class="text-xs"
              :class="slot.path ? 'text-ok' : 'text-focus'"
              data-testid="logo-state"
            >
              {{ slotState(slot) }}
            </p>
          </div>
        </div>
        <p v-if="slot.problem" class="font-mono text-xs text-problem">{{ slot.problem }}</p>
        <div v-if="logos.editable" class="flex items-center gap-2">
          <label
            class="label-mono cursor-pointer rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:text-ink"
          >
            {{ slot.path ? 'Replace' : 'Upload' }}
            <input
              type="file"
              accept=".svg,.png,image/svg+xml,image/png"
              class="sr-only"
              :disabled="busy !== null"
              data-testid="logo-file"
              @change="pick(slot, $event)"
            />
          </label>
          <button
            v-if="slot.path"
            type="button"
            class="label-mono text-ink-faint hover:text-problem disabled:opacity-40"
            :disabled="busy !== null"
            data-testid="logo-remove"
            @click="remove(slot)"
          >
            Remove
          </button>
        </div>
        <p v-if="lines[slot.id]" class="text-xs text-ink-muted" data-testid="logo-line">
          {{ lines[slot.id] }}
        </p>
      </li>
    </ul>
    <p v-if="error" class="font-mono text-xs text-problem">{{ error }}</p>
  </section>
</template>
