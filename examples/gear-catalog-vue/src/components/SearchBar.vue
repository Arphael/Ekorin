<script setup lang="ts">
const model = defineModel<string>({ required: true });
</script>

<template>
  <div class="search">
    <label for="search" class="sr-only">Search gear</label>
    <input id="search" v-model="model" type="search" placeholder="Search gear by name" autocomplete="off" data-testid="search">
  </div>
</template>
