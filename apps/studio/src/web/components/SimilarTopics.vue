<script setup lang="ts">
import type { TopicMatch } from '@explainer-studio/shared';

/** Earlier topics close to this one: a warning, never a refusal (the topic may be revisited). */
defineProps<{ matches: readonly TopicMatch[] }>();
</script>

<template>
  <div
    v-if="matches.length"
    class="rounded border border-focus/50 bg-focus/10 px-4 py-3"
    data-testid="similar-topics"
  >
    <p class="label-mono mb-1 text-focus">Close to earlier topics</p>
    <ul class="space-y-1 text-sm">
      <li v-for="match in matches" :key="match.topicId" data-testid="similar-topic">
        <RouterLink
          :to="{ name: 'run', params: { id: match.runId } }"
          class="text-ink hover:underline"
        >
          {{ match.title }}
        </RouterLink>
        <span class="text-ink-muted">
          ·
          {{
            match.exportedAt
              ? `exported ${new Date(match.exportedAt).toLocaleDateString()}`
              : 'in progress'
          }}
          · {{ Math.round(match.score * 100) }}% alike
        </span>
        <span v-if="match.angle" class="block text-xs text-ink-faint"
          >Angle: {{ match.angle }}</span
        >
      </li>
    </ul>
  </div>
</template>
