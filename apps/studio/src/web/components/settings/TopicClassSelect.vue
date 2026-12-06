<script setup lang="ts">
import { TOPIC_CLASS_OPTIONS } from '#web/lib/new-series.ts';

/**
 * A series' default topic class: the class reference retrieval expects for its topics when the
 * title names no class's example. '' is none.
 */
const model = defineModel<string>({ required: true });
defineProps<{ testid: string }>();
</script>

<template>
  <label
    class="flex items-center gap-2"
    title="The class reference retrieval expects for this series' topics"
  >
    <span class="text-ink-muted">Topic class</span>
    <select v-model="model" class="field w-36" :data-testid="testid">
      <option v-for="o in TOPIC_CLASS_OPTIONS" :key="o.value" :value="o.value" :title="o.title">
        {{ o.label }}
      </option>
    </select>
  </label>
</template>
