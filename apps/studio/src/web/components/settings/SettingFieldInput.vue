<script setup lang="ts">
import type { SettingField } from '#web/lib/settings-view.ts';

/** One settings field as its kind draws it; the parent reads and writes the value. */
const props = defineProps<{ field: SettingField; value: unknown; saved: unknown }>();
const emit = defineEmits<{ change: [value: unknown] }>();

const id = `setting-${props.field.path.join('-')}`;
const fromNumber = (raw: string) => (raw.trim() === '' ? raw : Number(raw));
</script>

<template>
  <label class="flex flex-wrap items-center gap-3 text-sm" :for="id" :data-testid="id">
    <span class="w-48 text-ink-muted">
      {{ field.label }}
      <span v-if="!Object.is(value, saved)" class="text-focus" title="Changed, not saved">•</span>
    </span>
    <select
      v-if="field.kind === 'select'"
      :id="id"
      class="field"
      :value="value"
      @change="emit('change', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="o in field.options" :key="o.value" :value="o.value">{{ o.label }}</option>
    </select>
    <input
      v-else-if="field.kind === 'checkbox'"
      :id="id"
      type="checkbox"
      :checked="value === true"
      @change="emit('change', ($event.target as HTMLInputElement).checked)"
    />
    <input
      v-else-if="field.kind === 'number'"
      :id="id"
      type="number"
      class="field w-28"
      :value="value"
      :step="field.step"
      :min="field.min"
      :max="field.max"
      @input="emit('change', fromNumber(($event.target as HTMLInputElement).value))"
    />
    <input
      v-else
      :id="id"
      type="text"
      class="field w-80"
      :value="value"
      @input="emit('change', ($event.target as HTMLInputElement).value)"
    />
    <span v-if="field.unit" class="text-ink-faint">{{ field.unit }}</span>
    <span v-if="field.machine" class="label-mono text-ink-faint" title="Read when the app starts">
      restart
    </span>
    <span v-if="field.hint" class="text-xs text-ink-faint">{{ field.hint }}</span>
  </label>
</template>
