<script setup lang="ts">
import type { ReferenceDetailDto } from '@explainer-studio/shared';
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import JsonEditBox from '#web/components/gate/JsonEditBox.vue';
import StatusBadge from '#web/components/StatusBadge.vue';
import { ApiRequestError, errorMessage } from '#web/http/client.ts';
import { fileUrl } from '#web/http/files.ts';
import { reanalyzeReference, saveReferenceRecord } from '#web/http/references.ts';
import { requestIssues } from '#web/lib/api-errors.ts';
import { beatRows, referenceStateLine } from '#web/lib/references-page.ts';

/**
 * One reference (P1D.7): its state, the record the analyst made (hook, arc, beats with their
 * devices, patterns, primitives and layout, chapters, pacing, what it could not map and the
 * names to avoid), the missing primitives it put in the Backlog, its screenshots and breakdown;
 * analyse it again, or edit the record as JSON (checked like the analyst's answer).
 */
const props = defineProps<{ detail: ReferenceDetailDto }>();
const emit = defineEmits<{ changed: [] }>();

const editing = ref(false);
const text = ref('');
const issues = ref<{ path: string; message: string }[]>([]);
const busy = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.detail.id,
  () => {
    editing.value = false;
    issues.value = [];
    error.value = null;
  },
);

const record = computed(() => props.detail.record);
const rows = computed(() => (record.value ? beatRows(record.value) : []));
const pending = computed(() => props.detail.status === 'pending');

function startEdit() {
  text.value = `${JSON.stringify(props.detail.record, null, 2)}\n`;
  issues.value = [];
  editing.value = true;
}

async function save(value: unknown) {
  busy.value = true;
  issues.value = [];
  error.value = null;
  try {
    await saveReferenceRecord(props.detail.id, value);
    editing.value = false;
    emit('changed');
  } catch (e) {
    issues.value = requestIssues(e);
    if (issues.value.length === 0) error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}

async function reanalyze() {
  busy.value = true;
  error.value = null;
  try {
    await reanalyzeReference(props.detail.id);
    emit('changed');
  } catch (e) {
    error.value =
      e instanceof ApiRequestError && e.status === 409
        ? 'It is being analysed already: wait for it to finish.'
        : errorMessage(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <article
    class="space-y-5"
    data-testid="reference-detail"
    :data-ref-id="detail.id"
    :data-status="detail.status"
  >
    <header class="space-y-1">
      <div class="flex flex-wrap items-center gap-3">
        <h2 class="text-lg font-semibold text-ink" data-testid="ref-detail-title">
          {{ record?.title ?? detail.title }}
        </h2>
        <span class="label-mono text-ink-faint">{{ detail.origin }} · {{ detail.slug }}</span>
      </div>
      <p
        class="text-sm"
        :class="detail.status === 'failed' ? 'text-problem' : 'text-ink-muted'"
        data-testid="ref-state"
      >
        {{ referenceStateLine(detail) }}
      </p>
      <div class="flex gap-2 pt-1">
        <button
          type="button"
          class="label-mono rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:text-ink disabled:opacity-40"
          :disabled="busy || pending"
          data-testid="ref-reanalyze"
          @click="reanalyze"
        >
          Analyse again
        </button>
        <button
          v-if="record && !editing"
          type="button"
          class="label-mono rounded-sm border border-line-strong px-2 py-0.5 text-ink-muted hover:text-ink disabled:opacity-40"
          :disabled="busy || pending"
          data-testid="ref-edit"
          @click="startEdit"
        >
          Edit record (JSON)
        </button>
      </div>
      <p v-if="error" class="font-mono text-xs text-problem" data-testid="ref-error">{{ error }}</p>
    </header>

    <JsonEditBox
      v-if="editing"
      v-model="text"
      :issues="issues"
      :busy="busy"
      :can-save="!busy"
      @save="save"
      @cancel="editing = false"
    />

    <template v-if="record && !editing">
      <dl class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
        <dt class="label-mono text-ink-faint">Class</dt>
        <dd>
          {{ record.topicClass
          }}<template v-if="record.secondaryTopicClass">
            + {{ record.secondaryTopicClass }}</template
          >
          · {{ record.series.join(', ') }} · {{ record.format
          }}<template v-if="record.lengthSec"> · {{ record.lengthSec }} s</template>
        </dd>
        <dt class="label-mono text-ink-faint">Hook</dt>
        <dd data-testid="ref-hook">
          <span class="font-mono text-xs text-concept"
            >{{ record.hook.kind }}/{{ record.hook.device }}</span
          >
          {{ record.hook.shape }}
        </dd>
        <dt class="label-mono text-ink-faint">Arc</dt>
        <dd>{{ record.arc }}</dd>
        <template v-if="record.videoDevices.length">
          <dt class="label-mono text-ink-faint">Whole video</dt>
          <dd class="font-mono text-xs">{{ record.videoDevices.join(', ') }}</dd>
        </template>
        <template v-if="record.metaphorWorld">
          <dt class="label-mono text-ink-faint">Metaphor world</dt>
          <dd class="font-mono text-xs">{{ record.metaphorWorld }}</dd>
        </template>
        <template v-if="record.pacing.length">
          <dt class="label-mono text-ink-faint">Pacing</dt>
          <dd>{{ record.pacing.join(' · ') }}</dd>
        </template>
      </dl>

      <table class="w-full text-left text-sm" data-testid="ref-beats">
        <thead class="label-mono text-ink-faint">
          <tr>
            <th class="py-1 pr-2 font-normal">#</th>
            <th class="py-1 pr-2 font-normal">Role</th>
            <th class="py-1 pr-2 font-normal">What happens</th>
            <th class="py-1 pr-2 font-normal">Devices · patterns · primitives</th>
            <th class="py-1 font-normal">Layout</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.index"
            class="border-t border-line/60 align-top"
            data-testid="ref-beat"
          >
            <td class="py-1.5 pr-2 font-mono text-xs text-ink-faint">
              {{ row.index + 1 }}<span v-if="row.chapter" class="block">ch {{ row.chapter }}</span>
            </td>
            <td class="py-1.5 pr-2 font-mono text-xs">{{ row.beat.role }}</td>
            <td class="py-1.5 pr-2">
              {{ row.beat.summary }}
              <span v-if="row.beat.continuesPrevious" class="label-mono ml-1 text-ink-faint"
                >continues</span
              >
            </td>
            <td class="py-1.5 pr-2 font-mono text-xs text-ink-muted">
              {{
                [...row.beat.devices, ...row.beat.patterns, ...row.beat.primitives].join(', ') ||
                '–'
              }}
            </td>
            <td class="py-1.5 font-mono text-xs text-ink-muted">
              {{ row.beat.layoutMode ?? '–' }}
            </td>
          </tr>
        </tbody>
      </table>

      <section v-if="record.unmapped.length" class="space-y-1" data-testid="ref-unmapped">
        <h3 class="label-mono text-ink-muted">Not in our catalogue</h3>
        <ul class="space-y-1 text-sm">
          <li v-for="item in record.unmapped" :key="item.name">
            <span class="font-mono text-xs text-ink">{{ item.name }}</span>
            <span
              class="label-mono ml-2"
              :class="item.buildable === 'no' ? 'text-ink-faint' : 'text-focus'"
              >{{
                item.buildable === 'yes'
                  ? 'buildable'
                  : item.buildable === 'phase_2'
                    ? 'phase 2'
                    : 'not ours to build'
              }}</span
            >
            <span class="ml-2 text-ink-muted">{{ item.description }}</span>
            <span v-if="item.closest" class="ml-1 text-xs text-ink-faint"
              >(closest: {{ item.closest }})</span
            >
          </li>
        </ul>
      </section>

      <section v-if="record.namesToAvoid.length" class="space-y-1" data-testid="ref-names-list">
        <h3 class="label-mono text-ink-muted">Names to avoid (read only by code)</h3>
        <p class="text-sm text-ink-muted">
          <span v-for="(n, i) in record.namesToAvoid" :key="n.text"
            >{{ i ? ' · ' : '' }}{{ n.text }}
            <span class="label-mono text-ink-faint">{{ n.kind }}</span></span
          >
        </p>
      </section>
    </template>

    <section class="space-y-1" data-testid="ref-backlog">
      <h3 class="label-mono text-ink-muted">
        In the Backlog ({{ detail.backlog.length }})
        <RouterLink to="/backlog" class="ml-2 text-concept hover:underline"
          >open Backlog</RouterLink
        >
      </h3>
      <p v-if="detail.backlog.length === 0" class="text-sm text-ink-faint">
        Nothing buildable it asks for.
      </p>
      <ul v-else class="space-y-0.5 text-sm">
        <li
          v-for="row in detail.backlog"
          :key="row.id"
          class="flex items-center gap-2"
          data-testid="ref-backlog-row"
        >
          <span class="font-mono text-xs text-ink" data-testid="ref-backlog-name">{{
            row.name
          }}</span>
          <StatusBadge :status="row.status" />
        </li>
      </ul>
    </section>

    <section v-if="detail.attachmentFiles.length" class="space-y-2" data-testid="ref-attachments">
      <h3 class="label-mono text-ink-muted">Screenshots</h3>
      <div class="flex flex-wrap gap-2">
        <a
          v-for="a in detail.attachmentFiles"
          :key="a.path"
          :href="fileUrl(a.path)"
          target="_blank"
          rel="noopener"
        >
          <img
            :src="fileUrl(a.path)"
            :alt="a.name"
            class="h-40 rounded-sm border border-line object-contain bg-media"
          />
        </a>
      </div>
    </section>

    <details class="rounded border border-line px-3 py-2">
      <summary class="label-mono cursor-pointer text-ink-muted">Breakdown</summary>
      <pre
        class="mt-2 max-h-96 overflow-auto whitespace-pre-wrap text-xs text-ink-muted"
        data-testid="ref-breakdown-text"
        >{{ detail.breakdown }}</pre>
    </details>
  </article>
</template>
