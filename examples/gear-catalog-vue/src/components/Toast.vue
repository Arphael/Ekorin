<script setup lang="ts">
import { toastMessage } from '../toast';
</script>

<template>
  <div class="toast-region" role="status" aria-live="polite">
    <div v-if="toastMessage" class="toast" data-testid="toast">{{ toastMessage }}</div>
  </div>
</template>
