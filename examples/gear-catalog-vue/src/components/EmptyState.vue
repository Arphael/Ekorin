<script setup lang="ts">
defineProps<{ query: string }>();
</script>

<template>
  <div class="empty" data-testid="empty-state">
    <p class="empty-title">{{ query ? `No gear matches '${query}'` : 'No gear matches these filters' }}</p>
    <p class="empty-hint">Try another name or clear the filters.</p>
  </div>
</template>
