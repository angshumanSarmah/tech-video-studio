<script setup lang="ts">
import { MAX_SOURCE_BYTES, UPLOAD_EXTENSIONS } from '@explainer-studio/shared';
import { ref } from 'vue';
import {
  fileProblem,
  fileSource,
  sourceLabel,
  sourceProblem,
  textSource,
  urlSource,
  type SourceDraft,
} from '#web/lib/new-run-sources.ts';

/**
 * The sources to add with the run: URLs, files (picked or dropped) and pasted text. Each shows
 * what is wrong with it before anything is sent, and after an attempt whether it was added or
 * why it failed. An added source is locked: it is the topic's now.
 */
const sources = defineModel<SourceDraft[]>({ required: true });
defineProps<{ showProblems: boolean }>();

const rejected = ref<string[]>([]);
const dragging = ref(false);
const ACCEPT = UPLOAD_EXTENSIONS.join(',');
const LIMIT_MB = MAX_SOURCE_BYTES / (1024 * 1024);

function addFiles(files: FileList | null): void {
  rejected.value = [];
  for (const file of Array.from(files ?? [])) {
    const problem = fileProblem(file.name, file.size);
    if (problem) rejected.value.push(problem);
    else sources.value.push(fileSource(file));
  }
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  addFiles(event.dataTransfer?.files ?? null);
}

/** An edited source that failed is a new one again: its old error no longer applies. */
function edited(source: SourceDraft): void {
  if (source.state.status === 'failed') source.state = { status: 'new' };
}

function remove(key: string): void {
  sources.value = sources.value.filter((s) => s.key !== key);
}

/** Bytes under a kilobyte, else KB or MB. */
function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STATE_CLASSES = { new: 'text-ink-faint', added: 'text-ok', failed: 'text-problem' } as const;
</script>

<template>
  <div class="space-y-3" data-testid="sources">
    <div
      v-for="source in sources"
      :key="source.key"
      class="rounded border border-line bg-canvas/40 p-3"
      :class="source.state.status === 'failed' ? 'border-problem/60' : ''"
      data-testid="source"
    >
      <div class="flex items-start gap-3">
        <span class="label-mono w-12 pt-2 text-ink-faint">{{ source.kind }}</span>
        <div class="min-w-0 flex-1 space-y-2">
          <input
            v-if="source.kind === 'url'"
            v-model="source.url"
            type="url"
            placeholder="https://"
            class="field w-full"
            :disabled="source.state.status === 'added'"
            data-testid="source-url"
            @input="edited(source)"
          />
          <p v-else-if="source.kind === 'file'" class="pt-1.5 font-mono text-sm text-ink">
            {{ source.file.name }}
            <span class="text-ink-faint">· {{ fileSize(source.file.size) }}</span>
          </p>
          <template v-else>
            <input
              v-model="source.title"
              placeholder="Title it is cited by"
              class="field w-full"
              :disabled="source.state.status === 'added'"
              data-testid="source-text-title"
              @input="edited(source)"
            />
            <textarea
              v-model="source.text"
              rows="4"
              placeholder="Paste the text"
              class="field w-full font-mono text-xs"
              :disabled="source.state.status === 'added'"
              data-testid="source-text"
              @input="edited(source)"
            />
          </template>
          <p
            v-if="source.state.status === 'failed'"
            class="text-xs text-problem"
            data-testid="source-error"
          >
            Not added: {{ source.state.error }}
          </p>
          <p
            v-else-if="showProblems && sourceProblem(source)"
            class="text-xs text-focus"
            data-testid="source-problem"
          >
            {{ sourceProblem(source) }}
          </p>
        </div>
        <span
          class="label-mono pt-2"
          :class="STATE_CLASSES[source.state.status]"
          data-testid="source-state"
        >
          {{
            source.state.status === 'added'
              ? 'added'
              : source.state.status === 'failed'
                ? 'failed'
                : ''
          }}
        </span>
        <button
          v-if="source.state.status !== 'added'"
          type="button"
          class="label-mono pt-2 text-ink-faint hover:text-problem"
          :aria-label="`Remove ${sourceLabel(source)}`"
          data-testid="source-remove"
          @click="remove(source.key)"
        >
          Remove
        </button>
      </div>
    </div>

    <div
      class="flex flex-wrap items-center gap-3 rounded border border-dashed p-3"
      :class="dragging ? 'border-concept bg-concept/10' : 'border-line-strong'"
      data-testid="source-drop"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <button
        type="button"
        class="label-mono text-concept hover:underline"
        data-testid="add-url"
        @click="sources.push(urlSource())"
      >
        + URL
      </button>
      <label class="label-mono cursor-pointer text-concept hover:underline">
        + File
        <input
          type="file"
          multiple
          :accept="ACCEPT"
          class="hidden"
          data-testid="add-file"
          @change="addFiles(($event.target as HTMLInputElement).files)"
        />
      </label>
      <button
        type="button"
        class="label-mono text-concept hover:underline"
        data-testid="add-text"
        @click="sources.push(textSource())"
      >
        + Pasted text
      </button>
      <span class="text-xs text-ink-faint">
        or drop files here ({{ UPLOAD_EXTENSIONS.join(' ') }}, up to {{ LIMIT_MB }} MB)
      </span>
    </div>
    <p
      v-for="problem in rejected"
      :key="problem"
      class="text-xs text-problem"
      data-testid="file-rejected"
    >
      {{ problem }}
    </p>
  </div>
</template>
