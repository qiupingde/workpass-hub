import assert from 'node:assert/strict';

/** Exercises a real version-conflict response and refresh against a synthetic tenant. */
export async function runLeaveApprovalRefresh(page, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const target = new URL('/hr-leave', f.origin);
  target.searchParams.set('companyId', f.companyId);
  await page.goto(target.href, {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  const card = page
    .locator('article')
    .filter({ hasText: 'Synthetic approval availability' });
  await card.waitFor({ timeout: 90000 });
  await card.getByText('Need help with approval?', { exact: true }).click();
  let modified = false;
  await page.route('**/api/hr/mobile/leave?**', async (route) => {
    const url = new URL(route.request().url());
    if (!modified && url.searchParams.get('view') === 'approval-availability') {
      modified = true;
      url.searchParams.set('version', '999');
      return route.continue({ url: url.href });
    }
    return route.continue();
  });
  const [conflict] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('view=approval-availability') && r.status() === 409
    ),
    card
      .getByRole('button', { name: 'Check approval status', exact: true })
      .click(),
  ]);
  assert.equal(conflict.status(), 409);
  assert.equal(modified, true);
  await card
    .getByText(
      'The request or approval may have changed. Refresh the leave list and try again.',
      { exact: true }
    )
    .waitFor();
  const [refreshed] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/mobile/leave?') &&
        !r.url().includes('view=approval-availability') &&
        r.status() === 200
    ),
    card.getByRole('button', { name: 'Refresh', exact: true }).click(),
  ]);
  assert.equal(refreshed.status(), 200);
  const [again] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('view=approval-availability') && r.status() === 200
    ),
    card
      .getByRole('button', { name: 'Check approval status', exact: true })
      .click(),
  ]);
  assert.equal((await again.json()).data.status, 'not_detected');
  await card
    .getByText(
      'No eligibility problem was detected at the time of this check. Approval is not guaranteed.',
      { exact: true }
    )
    .waitFor();
  return {
    syntheticVersionMismatch: true,
    realConflict409: true,
    listRefreshed: true,
    recheckSucceeded: true,
  };
}
