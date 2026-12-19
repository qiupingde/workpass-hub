import assert from 'node:assert/strict';

/** Caller supplies an isolated synthetic company, employee session and reviewer mutation. */
export async function runApprovalAvailabilityJourney(page, fixture) {
  const base = new URL(fixture.origin);
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  assert.equal(typeof fixture.disableReviewer, 'function');
  const url = new URL('/hr-leave', base);
  url.searchParams.set('companyId', fixture.companyId);
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const card = page.locator('article').filter({ hasText: fixture.reason });
  await card.waitFor({ timeout: 90000 });
  await card.getByText('Need help with approval?', { exact: true }).click();
  const check = async (expected, message) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (result) =>
          result.url().includes('view=approval-availability') &&
          result.request().method() === 'GET'
      ),
      card.getByRole('button', { name: 'Check approval status' }).click(),
    ]);
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).data.status, expected);
    await card.getByText(message, { exact: true }).waitFor();
  };
  await check(
    'not_detected',
    'No eligibility problem was detected at the time of this check. Approval is not guaranteed.'
  );
  await fixture.disableReviewer();
  await check(
    'needs_attention',
    'A required approval may not be possible. Contact HR.'
  );
  return {
    initial: 'not_detected',
    afterReviewerDeactivated: 'needs_attention',
  };
}
