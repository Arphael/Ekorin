import { describe, expect, it } from 'vitest';
import { createSelection, filterGear, loadState, SEED } from './store.mjs';

const seed = () => loadState(SEED);

describe('filterGear (doc 01 §1.3 film route counts)', () => {
  const { gear } = seed();
  it('returns all 24 items without filters', () => expect(filterGear(gear)).toHaveLength(24));
  it('returns nothing for a brand that does not exist', () => expect(filterGear(gear, { q: 'zeiss' })).toHaveLength(0));
  it('matches names case-insensitively', () => expect(filterGear(gear, { q: 'LENS' })).toHaveLength(6));
  it('combines category and availability', () =>
    expect(filterGear(gear, { q: 'lens', category: 'lenses', available: 'true' })).toHaveLength(4));
  it('applies the max price per day', () =>
    expect(filterGear(gear, { q: 'lens', category: 'lenses', available: 'true', maxPrice: '60' }).map((g) => g.id))
      .toEqual(['g-006', 'g-007', 'g-008']));
  it('accepts several categories', () => expect(filterGear(gear, { category: 'audio,support' })).toHaveLength(9));
});

describe('createSelection', () => {
  it('assigns sequential ids from sel-101', () => {
    const state = seed();
    const line = [{ gearId: 'g-007', quantity: 2 }];
    expect(createSelection(state, { name: 'A', lines: line })).toEqual({ id: 'sel-101' });
    expect(createSelection(state, { name: 'B', lines: line })).toEqual({ id: 'sel-102' });
  });
  it('rejects an empty name, empty lines, unknown gear and bad quantities', () => {
    const state = seed();
    expect(createSelection(state, { name: ' ', lines: [{ gearId: 'g-007', quantity: 1 }] }).error).toBeTruthy();
    expect(createSelection(state, { name: 'A', lines: [] }).error).toBeTruthy();
    expect(createSelection(state, { name: 'A', lines: [{ gearId: 'nope', quantity: 1 }] }).error).toBeTruthy();
    expect(createSelection(state, { name: 'A', lines: [{ gearId: 'g-007', quantity: 0 }] }).error).toBeTruthy();
    expect(state.selections).toHaveLength(0);
  });
});
