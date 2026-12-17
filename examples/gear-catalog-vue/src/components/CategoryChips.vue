<script setup lang="ts">
import type { Category } from '../types';

defineProps<{ categories: Category[] }>();
const model = defineModel<string[]>({ required: true });

function toggle(id: string) {
  model.value = model.value.includes(id) ? model.value.filter((c) => c !== id) : [...model.value, id];
}
</script>

<template>
  <fieldset class="chips">
    <legend>Category</legend>
    <button v-for="c in categories" :key="c.id" type="button" class="chip" :aria-pressed="model.includes(c.id)"
      :data-testid="`category-${c.id}`" @click="toggle(c.id)">{{ c.name }}</button>
  </fieldset>
</template>
