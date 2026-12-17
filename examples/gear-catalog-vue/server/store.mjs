// In-memory state loaded from seed/seed.json, persisted to server/.data/state.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SEED = join(ROOT, 'seed', 'seed.json');
export const DATA = join(ROOT, 'server', '.data', 'state.json');

export function loadState(file = DATA) {
  return JSON.parse(readFileSync(existsSync(file) ? file : SEED, 'utf8'));
}

export function saveState(state, file = DATA) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2));
}

// Server-side filtering (doc 01 §1.4): q matches the item name, case-insensitive.
export function filterGear(gear, { q = '', category = '', maxPrice = '', available = '' } = {}) {
  const needle = q.trim().toLowerCase();
  const max = maxPrice === '' ? Infinity : Number(maxPrice);
  const categories = category ? category.split(',') : [];
  return gear.filter((g) =>
    (!needle || g.name.toLowerCase().includes(needle)) &&
    (!categories.length || categories.includes(g.category)) &&
    g.pricePerDay <= max &&
    (available !== 'true' || g.available));
}

// Validates and stores a selection; ids are sequential from sel-101 so evidence is stable.
export function createSelection(state, body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const lines = Array.isArray(body?.lines) ? body.lines : [];
  if (!name) return { error: 'name is required' };
  if (!lines.length) return { error: 'at least one line is required' };
  for (const l of lines) {
    if (!state.gear.some((g) => g.id === l.gearId)) return { error: `unknown gear ${l.gearId}` };
    if (!Number.isInteger(l.quantity) || l.quantity < 1) return { error: 'quantity must be a positive integer' };
  }
  const id = `sel-${101 + state.selections.length}`;
  state.selections.push({ id, name, lines: lines.map(({ gearId, quantity }) => ({ gearId, quantity })) });
  return { id };
}
