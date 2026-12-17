<script setup lang="ts">
import Toast from './components/Toast.vue';
</script>

<template>
  <header class="topbar">
    <RouterLink to="/" class="brand">Gear Catalog</RouterLink>
    <span class="tagline">Production gear for your next shoot</span>
  </header>
  <RouterView />
  <Toast />
</template>
