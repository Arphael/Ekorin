<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';
import { getGear, getSelection } from '../api';
import type { Gear, Selection } from '../types';

const props = defineProps<{ id: string }>();
const sel = ref<Selection | null>(null);
const gear = ref<Record<string, Gear>>({});
const notFound = ref(false);

watchEffect(async () => {
  notFound.value = false;
  try {
    const s = await getSelection(props.id);
    const items = await Promise.all(s.lines.map((l) => getGear(l.gearId)));
    gear.value = Object.fromEntries(items.map((g) => [g.id, g]));
    sel.value = s;
  } catch {
    notFound.value = true;
  }
});

const total = computed(() => sel.value?.lines.reduce((sum, l) => sum + (gear.value[l.gearId]?.pricePerDay ?? 0) * l.quantity, 0) ?? 0);
</script>

<template>
  <main class="saved" data-testid="saved-selection">
    <RouterLink to="/" class="link">← Back to catalog</RouterLink>
    <p v-if="notFound" role="alert">This selection does not exist.</p>
    <template v-else-if="sel">
      <h1 data-testid="saved-name">{{ sel.name }}</h1>
      <p class="muted">Selection {{ sel.id }}</p>
      <ul class="lines">
        <li v-for="l in sel.lines" :key="l.gearId" :data-testid="`saved-line-${l.gearId}`">
          <img :src="gear[l.gearId]?.image" alt="" width="48" height="48">
          <span class="line-name">{{ gear[l.gearId]?.name }}</span>
          <span class="line-qty">× {{ l.quantity }}</span>
          <span class="line-sub">{{ (gear[l.gearId]?.pricePerDay ?? 0) * l.quantity }}</span>
        </li>
      </ul>
      <p class="total">Total <strong data-testid="saved-total">{{ total }} / day</strong></p>
    </template>
  </main>
</template>
