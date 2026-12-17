<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { saveSelection } from '../api';
import { clearSelection, removeFromSelection, selection, totalPerDay } from '../selection';
import { showToast } from '../toast';

const router = useRouter();
const name = ref('');
const touched = ref(false);
const saving = ref(false);
const error = ref('');

const nameError = computed(() => (touched.value && !name.value.trim() ? 'Give the selection a name.' : ''));
const canSave = computed(() => selection.lines.length > 0 && !saving.value);

async function save() {
  touched.value = true;
  if (!name.value.trim() || !selection.lines.length) return;
  saving.value = true;
  error.value = '';
  try {
    const { id } = await saveSelection(name.value.trim(), selection.lines.map((l) => ({ gearId: l.gear.id, quantity: l.quantity })));
    clearSelection();
    name.value = '';
    touched.value = false;
    showToast('Selection saved');
    await router.push(`/selections/${id}`);
  } catch {
    error.value = "Couldn't save the selection. Try again.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <aside class="panel" aria-label="Selection" data-testid="selection-panel">
    <h2>Selection</h2>
    <p v-if="!selection.lines.length" class="muted">Add gear from the catalog to start a selection.</p>
    <ul v-else class="lines" data-testid="selection-lines">
      <li v-for="l in selection.lines" :key="l.gear.id" :data-testid="`line-${l.gear.id}`">
        <span class="line-name">{{ l.gear.name }}</span>
        <span class="line-qty">× {{ l.quantity }}</span>
        <span class="line-sub">{{ l.gear.pricePerDay * l.quantity }}</span>
        <button type="button" class="link" :aria-label="`Remove ${l.gear.name}`" @click="removeFromSelection(l.gear.id)">Remove</button>
      </li>
    </ul>
    <p class="total">Total <strong data-testid="total">{{ totalPerDay }} / day</strong></p>
    <form class="save" novalidate @submit.prevent="save">
      <label for="selection-name">Selection name</label>
      <input id="selection-name" v-model="name" type="text" :aria-invalid="!!nameError" aria-describedby="name-error"
        data-testid="selection-name" @blur="touched = true">
      <p id="name-error" class="field-error">{{ nameError }}</p>
      <button type="submit" class="primary" :disabled="!canSave" data-testid="save-selection">Save selection</button>
      <p v-if="!selection.lines.length" class="muted small">Add at least one item to save.</p>
      <p v-if="error" class="field-error" role="alert">{{ error }}</p>
    </form>
  </aside>
</template>
