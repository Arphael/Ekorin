// Route A film route (doc 01 §1.3): every step checks its expected state.
import { expect, test } from '@playwright/test';

test('route A: search, filter, detail, selection and save', async ({ page }) => {
  const count = page.getByTestId('result-count');

  // 1. Load /
  await page.goto('/');
  await expect(count).toHaveText('24 items');

  // 2. Type "zeiss" -> empty state
  await page.getByTestId('search').fill('zeiss');
  await expect(page.getByTestId('empty-state')).toContainText("No gear matches 'zeiss'");

  // 3. Clear and type "lens" -> 6 results
  await page.getByTestId('search').fill('lens');
  await expect(count).toHaveText('6 items');

  // 4. Lenses + Available now -> 4
  await page.getByTestId('category-lenses').click();
  await page.getByTestId('available').check();
  await expect(count).toHaveText('4 items');

  // 5. Max price 60/day -> 3
  await page.getByTestId('max-price').fill('60');
  await expect(page.getByTestId('max-price-value')).toHaveText('60 / day');
  await expect(count).toHaveText('3 items');

  // 6. Open Otterlens 35mm f/1.4
  await page.getByTestId('gear-g-007').click();
  await expect(page.getByTestId('detail-name')).toHaveText('Otterlens 35mm f/1.4');
  await expect(page.getByTestId('detail-price')).toHaveText('45 / day');

  // 7. Quantity 2 + add -> 1 line, total 90/day
  await page.getByTestId('qty-plus').click();
  await page.getByTestId('add-to-selection').click();
  await expect(page.getByTestId('selection-lines').locator('li')).toHaveCount(1);
  await expect(page.getByTestId('line-g-007')).toContainText('× 2');
  await expect(page.getByTestId('total')).toHaveText('90 / day');

  // 8. Clear filters, search "panel", add Brightwell Panel 60 ×3 -> total 174/day
  await page.getByTestId('clear-filters').click();
  await page.getByTestId('search').fill('panel');
  await expect(count).toHaveText('1 item');
  await page.getByTestId('gear-g-011').click();
  await page.getByTestId('qty-plus').click();
  await page.getByTestId('qty-plus').click();
  await page.getByTestId('add-to-selection').click();
  await expect(page.getByTestId('selection-lines').locator('li')).toHaveCount(2);
  await expect(page.getByTestId('total')).toHaveText('174 / day');

  // 9. Name and save -> POST, toast, /selections/sel-101
  await page.getByTestId('selection-name').fill('Studio shoot · day 1');
  const post = page.waitForResponse((r) => r.url().endsWith('/api/selections') && r.request().method() === 'POST');
  await page.getByTestId('save-selection').click();
  expect((await post).status()).toBe(201);
  await expect(page.getByTestId('toast')).toHaveText('Selection saved');
  await expect(page).toHaveURL(/\/selections\/sel-101$/);

  // 10. Saved view, same after reload
  for (let pass = 0; pass < 2; pass++) {
    await expect(page.getByTestId('saved-name')).toHaveText('Studio shoot · day 1');
    await expect(page.getByTestId('saved-line-g-007')).toContainText('× 2');
    await expect(page.getByTestId('saved-line-g-011')).toContainText('× 3');
    await expect(page.getByTestId('saved-total')).toHaveText('174 / day');
    if (pass === 0) await page.reload();
  }
});

test('designed states: load error with retry, save disabled when empty, name required', async ({ page }) => {
  let fail = true;
  await page.route('**/api/gear?*', (route) => (fail ? route.fulfill({ status: 500, body: '{}' }) : route.fallback()));
  await page.goto('/');
  await page.getByTestId('search').fill('tripod');
  await expect(page.getByTestId('load-error')).toContainText("Couldn't load gear.");
  fail = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('result-count')).toHaveText('1 item');

  await expect(page.getByTestId('save-selection')).toBeDisabled();
  await page.getByTestId('gear-g-021').click();
  await page.getByTestId('add-to-selection').click();
  await page.getByTestId('save-selection').click();
  await expect(page.locator('#name-error')).toHaveText('Give the selection a name.');
  await expect(page).toHaveURL(/\/$/);
});
