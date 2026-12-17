<script setup lang="ts">
import type { Gear } from '../types';
import GearCard from './GearCard.vue';

defineProps<{ items: Gear[] }>();
const emit = defineEmits<{ open: [id: string] }>();
</script>

<template>
  <ul class="grid" data-testid="results">
    <GearCard v-for="g in items" :key="g.id" :gear="g" @open="emit('open', $event)" />
  </ul>
</template>
