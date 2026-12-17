<script setup lang="ts">
const model = defineModel<boolean>({ required: true });
</script>

<template>
  <label class="toggle">
    <input v-model="model" type="checkbox" data-testid="available">
    <span>Available now</span>
  </label>
</template>
