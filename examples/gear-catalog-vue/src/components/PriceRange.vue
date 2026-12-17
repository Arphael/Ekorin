<script setup lang="ts">
import { computed } from 'vue';

const MAX = 350;
// null = no limit (slider at the right end).
const model = defineModel<number | null>({ required: true });
const value = computed({
  get: () => model.value ?? MAX,
  set: (v: number) => { model.value = Number(v) >= MAX ? null : Number(v); },
});
</script>

<template>
  <div class="price-range">
    <label for="max-price">Max price per day</label>
    <input id="max-price" v-model.number="value" type="range" min="5" :max="MAX" step="5" data-testid="max-price">
    <output for="max-price" data-testid="max-price-value">{{ model === null ? 'Any' : `${model} / day` }}</output>
  </div>
</template>
