// Route A film route (doc 01 §2.4): every step checks its expected state.
import { expect, test } from '@playwright/test';

test('route A: choose groups, resolve the clash, student, review and save', async ({ page }) => {
  const counter = page.getByTestId('credit-counter');
  const next = page.getByTestId('next');
  const banner = page.getByTestId('conflict-banner');

  // 1. Load /build: empty grid
  await page.goto('/build');
  await expect(counter).toHaveText('0 subjects · 0 credits');
  await expect(page.getByTestId('week-grid').locator('.block')).toHaveCount(0);

  // 2. MAT-101 group A -> Tue/Thu 9:00-10:30
  await page.getByTestId('group-MAT-101-A').check();
  await expect(page.getByTestId('block-MAT-101-A-tue')).toContainText('09:00-10:30');
  await expect(page.getByTestId('block-MAT-101-A-thu')).toContainText('09:00-10:30');

  // 3. PHY-110 group B -> clash on Tue 9:00, banner, Next disabled
  await page.getByTestId('group-PHY-110-B').check();
  await expect(banner).toContainText('MAT-101-A overlaps PHY-110-B on Tue 9:00-10:30');
  await expect(page.getByTestId('block-MAT-101-A-tue')).toHaveAttribute('data-clash', 'true');
  await expect(page.getByTestId('block-PHY-110-B-tue')).toHaveAttribute('data-clash', 'true');
  await expect(next).toBeDisabled();
  await expect(page.getByTestId('next-reason')).toHaveText('Resolve the clash to continue.');

  // 4. Switch PHY-110 to group C -> clash resolved
  await page.getByTestId('group-PHY-110-C').check();
  await expect(banner).toHaveCount(0);
  await expect(page.getByTestId('block-PHY-110-C-mon')).toBeVisible();

  // 5. HIS-205 group A -> 3 subjects · 18 credits, Next enabled
  await page.getByTestId('group-HIS-205-A').check();
  await expect(counter).toHaveText('3 subjects · 18 credits');
  await expect(next).toBeEnabled();

  // 6. Student form
  await next.click();
  await expect(page).toHaveURL(/\/student$/);
  await page.getByTestId('student-name').fill('Theo Kasai');
  await page.getByTestId('student-id').fill('A01-2391');
  await page.getByTestId('student-program').selectOption('Industrial Design');
  await page.getByTestId('student-email').fill('theo.kasai@valcourt.example');
  await page.getByTestId('next').click();

  // 7. Review: 3 groups
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByTestId('summary-student')).toHaveText('Theo Kasai · A01-2391 · Industrial Design');
  for (const g of ['MAT-101-A', 'PHY-110-C', 'HIS-205-A']) await expect(page.getByTestId(`summary-${g}`)).toBeVisible();

  // 8. Save -> PUT, toast, /schedules/s-2391
  const put = page.waitForResponse((r) => r.url().endsWith('/api/schedules/s-2391') && r.request().method() === 'PUT');
  await page.getByTestId('save-schedule').click();
  expect((await put).status()).toBe(200);
  await expect(page.getByTestId('toast')).toHaveText('Schedule saved');
  await expect(page).toHaveURL(/\/schedules\/s-2391$/);

  // 9. Reload: same groups (GET)
  for (let pass = 0; pass < 2; pass++) {
    for (const g of ['MAT-101-A', 'PHY-110-C', 'HIS-205-A']) await expect(page.getByTestId(`summary-${g}`)).toBeVisible();
    await expect(page.getByTestId('summary-student')).toContainText('Theo Kasai');
    if (pass === 0) await page.reload();
  }
});

test('designed states: fewer than 3 subjects, inline validation, known student prefill', async ({ page }) => {
  await page.goto('/build');
  await page.getByTestId('group-STA-140-B').check();
  await expect(page.getByTestId('next')).toBeDisabled();
  await expect(page.getByTestId('next-reason')).toHaveText('Choose at least 3 subjects to continue.');
  await page.getByTestId('group-ENG-101-A').check();
  await page.getByTestId('group-SUS-230-A').check();
  await page.getByTestId('next').click();

  await page.getByTestId('student-email').fill('nope');
  await page.getByTestId('next').click();
  await expect(page.locator('#e-email')).toHaveText('Enter a valid email.');
  await expect(page.locator('#e-id')).toHaveText('Use the format A01-2391.');

  await page.getByTestId('student-id').fill('A01-1187');
  await page.getByTestId('student-id').blur();
  await expect(page.getByTestId('student-name')).toHaveValue('Mara Velde');
});

test('API rejects clashing groups with 409', async ({ request }) => {
  await request.put('/api/students/A01-5555', { data: { id: 'A01-5555', name: 'Test', program: 'Architecture', email: 't@valcourt.example' } });
  const r = await request.put('/api/schedules/s-5555', {
    data: { studentId: 'A01-5555', choices: [{ subject: 'MAT-101', group: 'A' }, { subject: 'PHY-110', group: 'B' }, { subject: 'HIS-205', group: 'A' }] },
  });
  expect(r.status()).toBe(409);
});
