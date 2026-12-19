import assert from 'node:assert/strict';

/** Synthetic CSV and an isolated local test server only. */
export async function verifyBankComparison(browser, fixture) {
  assert.equal(new URL(fixture.entry).hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const before = await fixture.readSnapshot();
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(fixture.entry, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: '批次历史与银行结果' }).click();
    const panel = page
      .getByRole('heading', { name: '仅供内部核对' })
      .locator('..');
    await panel
      .getByText('这不是银行格式或付款证明', { exact: false })
      .waitFor();
    if (fixture.injectReference) {
      const pattern = '**/api/hr/bank-exports';
      const intercept = async (route) => {
        if (route.request().postData()?.includes('receipt.references')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              code: 0,
              data: {
                rows: [
                  {
                    reference: 'SYNTHETIC',
                    employeeName: 'Synthetic',
                    accountMasked: fixture.syntheticAccount,
                    amountCents: 90000,
                  },
                ],
              },
            }),
          });
        } else await route.continue();
      };
      await page.route(pattern, intercept);
      await panel.getByRole('button', { name: '显示内部指令号' }).click();
      await panel
        .getByRole('alert')
        .getByText('无法核对，请检查文件、批次和访问权限。')
        .waitFor();
      assert.ok(!(await panel.innerText()).includes(fixture.syntheticAccount));
      await page.unroute(pattern, intercept);
      await panel.getByRole('button', { name: '显示内部指令号' }).click();
      await panel.getByText('****3210', { exact: false }).first().waitFor();
      await panel.getByRole('button', { name: '隐藏内部指令号' }).click();
    }
    const input = panel.locator('input[type=file]');
    const upload = async (path) => {
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/hr/bank-exports') &&
            r.request().postData()?.includes('receipt.preview')
        ),
        input.setInputFiles(path),
      ]);
      assert.equal(response.status(), 200);
    };
    await upload(fixture.match);
    await panel.getByText('匹配 1 / 1；缺失或未匹配 0。').waitFor();
    await panel.getByText('第 2 行: 与冻结指令匹配').waitFor();
    assert.ok(!(await panel.innerText()).includes(fixture.syntheticAccount));
    await upload(fixture.duplicate);
    await panel.getByText('匹配 0 / 1；缺失或未匹配 1。').waitFor();
    await panel.getByText('第 2 行: 指令重复').waitFor();
    await panel.getByText('第 3 行: 指令重复').waitFor();
    if (fixture.screenshot)
      await panel.screenshot({ path: fixture.screenshot });
    await upload(fixture.mismatch);
    await panel.getByText('第 2 行: 不匹配').waitFor();
    assert.ok(!(await panel.innerText()).includes(fixture.syntheticAccount));
    if (fixture.injectCorrupt) {
      const pattern = '**/api/hr/bank-exports';
      const intercept = async (route) => {
        if (route.request().postData()?.includes('receipt.preview')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              code: 0,
              data: {
                rows: [{ line: 2, result: 'matched' }],
                matchedCount: 1,
                expectedCount: 1,
                missingCount: 1,
              },
            }),
          });
        } else await route.continue();
      };
      await page.route(pattern, intercept);
      await upload(fixture.match);
      await panel
        .getByRole('alert')
        .getByText('无法核对，请检查文件、批次和访问权限。')
        .waitFor();
      assert.equal(await panel.getByText('第 2 行: 不匹配').count(), 0);
      assert.equal(await panel.getByText('第 2 行: 与冻结指令匹配').count(), 0);
      await page.unroute(pattern, intercept);
      await upload(fixture.match);
      await panel.getByText('匹配 1 / 1；缺失或未匹配 0。').waitFor();
    }
    assert.deepEqual(await fixture.readSnapshot(), before);
    return {
      matched: true,
      duplicate: true,
      mismatch: true,
      accountHidden: true,
      recordsUnchanged: true,
      ...(fixture.injectCorrupt ? { invalidResponseRejected: true } : {}),
      ...(fixture.injectReference ? { unmaskedReferenceRejected: true } : {}),
    };
  } finally {
    await context.close();
  }
}
