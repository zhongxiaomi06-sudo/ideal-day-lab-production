import { expect, test } from '@playwright/test';

test('shared device isolates accounts and requires explicit migration', async ({ page }) => {
  const writes: string[] = [];
  await page.route('**/api/user/profile', route => {
    const { id } = JSON.parse(route.request().headers()['x-eazo-session']!);
    return route.fulfill({ json: { id, name: 'Account ' + id } });
  });
  await page.route('**/api/plans**', route => {
    const req = route.request();
    const { id } = JSON.parse(req.headers()['x-eazo-session']!);
    if (req.method() !== 'GET') writes.push(id + ':' + req.postDataJSON().title);
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { samplePlan } = await load('/src/domain.ts');
    const { savePlan } = await load('/src/repository.ts');
    const base = samplePlan();
    for (const owner of [null, 'A', 'B']) {
      const result = await savePlan({ owner, cloud: false, signal: new AbortController().signal },
        { ...base, title: 'Private-' + (owner ?? 'guest') });
      if (!result.ok) throw new Error(result.code);
    }
  });
  for (const id of ['A', 'B', 'A']) {
    await page.evaluate(id => localStorage.setItem('eazo.session', JSON.stringify({ id })), id);
    await page.reload();
    await page.locator('.account-btn').click();
    await expect(page.locator('.scope')).toContainText('Account ' + id);
    await page.locator('.nav-pill button').last().click();
    await expect(page.locator('.plan-grid article')).toHaveCount(1);
    await expect(page.locator('.plan-grid')).toContainText('Private-' + id);
    await page.locator('.scope button').click();
    await page.locator('.nav-pill button').last().click();
    await page.getByRole('button', { name: 'Choose a guest day to copy' }).click();
    await page.getByRole('button', { name: 'Private-guest' }).click();
    await page.locator('.migration').getByRole('button', { name: 'Cancel' }).click();
    expect(writes).toEqual([]);
  }
  await page.getByRole('button', { name: 'Choose a guest day to copy' }).click();
  await page.getByRole('button', { name: 'Private-guest' }).click();
  await page.getByRole('button', { name: 'Confirm upload' }).click();
  await expect(page.locator('.plan-grid')).toContainText('Private-guest');
  expect(writes).toEqual(['A:Private-guest']);
});
