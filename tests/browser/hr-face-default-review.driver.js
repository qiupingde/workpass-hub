import assert from 'node:assert/strict';

/** Exercises an unconfigured, synthetic tenant; no real biometric or attendance data. */
export async function verifyFaceDefaultReview(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookie]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  try {
    const url = new URL('/zh/hr-attendance', f.origin);
    url.searchParams.set('companyId', f.companyId);
    await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    await page
      .getByRole('button', { name: '允许打卡地点', exact: true })
      .click();
    const section = page.locator('section').filter({
      has: page.getByRole('heading', { name: '人脸打卡复核', exact: true }),
    });
    await section
      .getByText('尚未保存策略，人脸打卡目前默认需要人工复核。', {
        exact: true,
      })
      .waitFor();
    const select = section.getByLabel('处理方式');
    assert.equal(await select.inputValue(), 'review');
    await page.screenshot({ path: f.screenshot, fullPage: true });
    await select.selectOption('automatic');
    await section.getByText(/单帧人脸检测不能证明真人在场/).waitFor();
    const save = section.getByRole('button', { name: '保存', exact: true });
    assert.equal(await save.isDisabled(), true);
    await section.getByLabel('启用自动处理的原因').fill('合成测试');
    assert.equal(await save.isDisabled(), true);
    await section.getByLabel('我了解上述限制，并接受自动处理的风险。').check();
    assert.equal(await save.isEnabled(), true);
    await select.selectOption('review');
    assert.equal(await save.isEnabled(), true);
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/attendance') &&
        r.request().method() === 'POST' &&
        r.request().postData()?.includes('face-policy.save')
    );
    await save.click();
    assert.equal((await response).status(), 200);
    await section
      .getByText('尚未保存策略，人脸打卡目前默认需要人工复核。', {
        exact: true,
      })
      .waitFor({ state: 'hidden' });
    assert.equal(await select.inputValue(), 'review');
    return {
      unconfiguredReviewShown: true,
      automaticRequiresReasonAndConfirmation: true,
      reviewSaved: true,
    };
  } finally {
    await context.close();
  }
}
