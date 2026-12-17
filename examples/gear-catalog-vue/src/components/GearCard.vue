<script setup lang="ts">
import type { Gear } from '../types';

defineProps<{ gear: Gear }>();
const emit = defineEmits<{ open: [id: string] }>();
</script>

<template>
  <li class="card">
    <button type="button" class="card-button" :data-testid="`gear-${gear.id}`" @click="emit('open', gear.id)">
      <img :src="gear.image" alt="" width="240" height="240">
      <span class="card-name">{{ gear.name }}</span>
      <span class="card-meta">
        <span class="price">{{ gear.pricePerDay }} / day</span>
        <span class="badge" :class="gear.available ? 'ok' : 'off'">{{ gear.available ? 'Available' : 'Booked' }}</span>
      </span>
    </button>
  </li>
</template>
