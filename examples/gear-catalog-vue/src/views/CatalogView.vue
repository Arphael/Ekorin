<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { getCategories, getGear, searchGear } from '../api';
import { addToSelection } from '../selection';
import type { Category, Gear, GearQuery } from '../types';
import SearchBar from '../components/SearchBar.vue';
import FilterPanel from '../components/FilterPanel.vue';
import ResultGrid from '../components/ResultGrid.vue';
import EmptyState from '../components/EmptyState.vue';
import GearDetailDrawer from '../components/GearDetailDrawer.vue';
import SelectionPanel from '../components/SelectionPanel.vue';

const query = reactive<GearQuery>({ q: '', categories: [], maxPrice: null, available: false });
const categories = ref<Category[]>([]);
const results = ref<Gear[]>([]);
const loading = ref(true);
const failed = ref(false);
const detail = ref<Gear | null>(null);

let requestId = 0;
async function load() {
  const id = ++requestId;
  loading.value = true;
  failed.value = false;
  try {
    const items = await searchGear(query);
    if (id === requestId) results.value = items;
  } catch {
    if (id === requestId) failed.value = true;
  } finally {
    if (id === requestId) loading.value = false;
  }
}

// Typing is debounced; filters apply at once.
let debounce: ReturnType<typeof setTimeout> | undefined;
watch(() => query.q, () => { clearTimeout(debounce); debounce = setTimeout(load, 200); });
watch(() => [query.categories, query.maxPrice, query.available], load, { deep: true });

function clearFilters() {
  Object.assign(query, { q: '', categories: [], maxPrice: null, available: false });
}

async function open(id: string) {
  detail.value = await getGear(id);
}

function add(quantity: number) {
  if (detail.value) addToSelection(detail.value, quantity);
  detail.value = null;
}

onMounted(async () => {
  load();
  categories.value = await getCategories();
});
</script>

<template>
  <main class="catalog">
    <FilterPanel :model-value="query" :categories="categories" @clear="clearFilters" />
    <section class="results" aria-label="Results">
      <SearchBar v-model="query.q" />
      <p class="count" aria-live="polite" data-testid="result-count">
        {{ results.length }} {{ results.length === 1 ? 'item' : 'items' }}
      </p>
      <div v-if="failed" class="error-state" role="alert" data-testid="load-error">
        <p>Couldn't load gear.</p>
        <button type="button" class="secondary" @click="load">Retry</button>
      </div>
      <EmptyState v-else-if="!loading && !results.length" :query="query.q.trim()" />
      <ResultGrid v-else :items="results" :aria-busy="loading" @open="open" />
    </section>
    <SelectionPanel />
    <GearDetailDrawer v-if="detail" :key="detail.id" :gear="detail" @close="detail = null" @add="add" />
  </main>
</template>
