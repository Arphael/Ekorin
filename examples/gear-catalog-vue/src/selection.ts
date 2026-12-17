// Current selection (client state until saved).
import { computed, reactive } from 'vue';
import type { Gear } from './types';

export interface Line { gear: Gear; quantity: number }

export const selection = reactive({ lines: [] as Line[] });

export function addToSelection(gear: Gear, quantity: number) {
  const line = selection.lines.find((l) => l.gear.id === gear.id);
  if (line) line.quantity += quantity;
  else selection.lines.push({ gear, quantity });
}

export function removeFromSelection(gearId: string) {
  selection.lines = selection.lines.filter((l) => l.gear.id !== gearId);
}

export function clearSelection() {
  selection.lines = [];
}

export const totalPerDay = computed(() => selection.lines.reduce((sum, l) => sum + l.gear.pricePerDay * l.quantity, 0));
