// Route A against the simulated API (doc 04 §10.2): only Vite runs; every /api call is answered
// by the simulator from contracts/route-a. A write followed by a reload must show what was written.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createSimulator } from '../../../src/simulator/simulator.ts';
import { attachSimulator } from '../../../src/simulator/playwright.ts';

const dir = new URL('../contracts/route-a/v1.0/', import.meta.url);
const contract = JSON.parse(readFileSync(new URL('api-contract.json', dir), 'utf8'));
const seed = JSON.parse(readFileSync(new URL('seed.json', dir), 'utf8'));

test('route A runs on the simulated API with no failures', async ({ page }) => {
  const sim = createSimulator(contract, seed);
  await attachSimulator(page, sim);
  const count = page.getByTestId('result-count');

  await page.goto('/');
  await expect(count).toHaveText('24 items');
  await page.getByTestId('search').fill('lens');
  await expect(count).toHaveText('6 items');
  await page.getByTestId('category-lenses').click();
  await page.getByTestId('available').check();
  await expect(count).toHaveText('4 items');
  await page.getByTestId('max-price').fill('60');
  await expect(count).toHaveText('3 items');

  await page.getByTestId('gear-g-007').click();
  await expect(page.getByTestId('detail-name')).toHaveText('Otterlens 35mm f/1.4');
  await page.getByTestId('qty-plus').click();
  await page.getByTestId('add-to-selection').click();
  await expect(page.getByTestId('total')).toHaveText('90 / day');

  await page.getByTestId('selection-name').fill('Studio shoot · day 1');
  await page.getByTestId('save-selection').click();
  await expect(page).toHaveURL(/\/selections\/sel-101$/);
  for (let pass = 0; pass < 2; pass++) {
    await expect(page.getByTestId('saved-name')).toHaveText('Studio shoot · day 1');
    await expect(page.getByTestId('saved-line-g-007')).toContainText('× 2');
    if (pass === 0) await page.reload();
  }

  expect(sim.failures).toEqual([]);
});

test('a body the contract does not describe fails the request', async ({ page }) => {
  const sim = createSimulator(contract, seed);
  await attachSimulator(page, sim);
  await page.goto('/');
  const status = await page.evaluate(async () =>
    (await fetch('/api/selections', { method: 'POST', body: JSON.stringify({ name: 'x', lines: [], days: 3 }) })).status);
  expect(status).toBe(500);
  expect(sim.failures.map((f) => f.kind)).toEqual(['request-shape']);
});
