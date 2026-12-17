<script setup lang="ts">
import type { Category, GearQuery } from '../types';
import CategoryChips from './CategoryChips.vue';
import PriceRange from './PriceRange.vue';
import AvailabilityToggle from './AvailabilityToggle.vue';

defineProps<{ categories: Category[] }>();
const query = defineModel<GearQuery>({ required: true });
const emit = defineEmits<{ clear: [] }>();
</script>

<template>
  <aside class="filters" aria-label="Filters">
    <CategoryChips v-model="query.categories" :categories="categories" />
    <PriceRange v-model="query.maxPrice" />
    <AvailabilityToggle v-model="query.available" />
    <button type="button" class="link" data-testid="clear-filters" @click="emit('clear')">Clear filters</button>
  </aside>
</template>
