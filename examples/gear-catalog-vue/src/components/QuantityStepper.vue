<script setup lang="ts">
const model = defineModel<number>({ required: true });
</script>

<template>
  <div class="stepper" role="group" aria-label="Quantity">
    <button type="button" aria-label="Decrease quantity" :disabled="model <= 1" data-testid="qty-minus" @click="model--">−</button>
    <output data-testid="qty">{{ model }}</output>
    <button type="button" aria-label="Increase quantity" :disabled="model >= 9" data-testid="qty-plus" @click="model++">+</button>
  </div>
</template>
