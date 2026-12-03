<script setup lang="ts">
import type { SvgCheckResponse } from '@explainer-studio/shared';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useSvgUrl } from '#web/composables/useSvgUrl.ts';
import { checkSvg } from '#web/http/assets.ts';
import { errorMessage } from '#web/http/client.ts';
import AssetPreview from './AssetPreview.vue';

/**
 * SVG text with a live preview of what the library would store: each change is checked by the
 * server's sanitizer (debounced, nothing saved), and the preview shows its house SVG, or the
 * problems that refuse it and what it would fix. A picked file's text replaces the box.
 */
const model = defineModel<string>({ required: true });
const props = defineProps<{ label: string; testid?: string }>();
const emit = defineEmits<{ checked: [result: SvgCheckResponse | null] }>();

const CHECK_DEBOUNCE_MS = 300;
const result = ref<SvgCheckResponse | null>(null);
const error = ref<string | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let asked = 0;

async function check(svg: string) {
  const mine = ++asked;
  try {
    const checked = await checkSvg(svg);
    if (mine !== asked) return;
    result.value = checked;
    error.value = null;
  } catch (e) {
    if (mine !== asked) return;
    result.value = null;
    error.value = errorMessage(e);
  }
  emit('checked', result.value);
}

watch(
  model,
  (svg) => {
    clearTimeout(timer);
    asked++;
    result.value = null;
    error.value = null;
    emit('checked', null);
    if (svg.trim()) timer = setTimeout(() => void check(svg), CHECK_DEBOUNCE_MS);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearTimeout(timer));

const previewUrl = useSvgUrl(() => result.value?.svg ?? null);
const checking = computed(() => model.value.trim() !== '' && !result.value && !error.value);

async function pick(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) model.value = await file.text();
}
</script>

<template>
  <div class="space-y-2" :data-testid="props.testid ?? 'svg-field'">
    <div class="flex items-center justify-between gap-2">
      <span class="label-mono text-ink-muted">{{ label }}</span>
      <label class="label-mono cursor-pointer text-concept hover:underline">
        Pick an .svg file
        <input
          type="file"
          accept=".svg,image/svg+xml"
          class="sr-only"
          data-testid="svg-file"
          @change="pick"
        />
      </label>
    </div>
    <textarea
      v-model="model"
      rows="6"
      spellcheck="false"
      class="w-full rounded-sm border border-line-strong bg-canvas px-2 py-1 font-mono text-xs text-ink"
      data-testid="svg-text"
    />
    <div class="flex flex-wrap items-start gap-4">
      <AssetPreview :src="previewUrl" :label="label" />
      <div class="min-w-0 flex-1 space-y-1 text-xs">
        <p v-if="checking" class="text-ink-faint">Checking…</p>
        <p v-else-if="error" class="font-mono text-problem">{{ error }}</p>
        <template v-else-if="result">
          <p v-if="result.ok" class="text-ok" data-testid="svg-ok">Passes the house style.</p>
          <ul v-else class="space-y-0.5 font-mono text-problem" data-testid="svg-problems">
            <li v-for="problem in result.problems" :key="problem">{{ problem }}</li>
          </ul>
          <ul v-if="result.fixes.length" class="space-y-0.5 text-ink-faint" data-testid="svg-fixes">
            <li v-for="fix in result.fixes" :key="fix">Fixed: {{ fix }}</li>
          </ul>
        </template>
      </div>
    </div>
  </div>
</template>
