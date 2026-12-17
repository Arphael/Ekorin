<script setup lang="ts">
import { ref } from 'vue';
import type { Gear } from '../types';
import QuantityStepper from './QuantityStepper.vue';

defineProps<{ gear: Gear }>();
const emit = defineEmits<{ close: []; add: [quantity: number] }>();
const quantity = ref(1);
</script>

<template>
  <div class="drawer-backdrop" @click.self="emit('close')">
    <aside class="drawer" role="dialog" aria-modal="true" :aria-label="gear.name" data-testid="detail">
      <button type="button" class="drawer-close" aria-label="Close" @click="emit('close')">×</button>
      <img :src="gear.image" alt="" width="240" height="240">
      <h2 data-testid="detail-name">{{ gear.name }}</h2>
      <p class="detail-price" data-testid="detail-price">{{ gear.pricePerDay }} / day</p>
      <dl class="specs">
        <template v-for="(v, k) in gear.specs" :key="k"><dt>{{ k }}</dt><dd>{{ v }}</dd></template>
      </dl>
      <p v-if="!gear.available" class="note">Booked right now. You can still add it to plan ahead.</p>
      <div class="drawer-actions">
        <QuantityStepper v-model="quantity" />
        <button type="button" class="primary" data-testid="add-to-selection" @click="emit('add', quantity)">Add to selection</button>
      </div>
    </aside>
  </div>
</template>
