import assert from 'node:assert/strict';

/** Dedicated local synthetic company with a saved label and a later rename. */
export async function verifyProjectTimeLabels(browser, fixture) {
  const origin = new URL(fixture.origin);
  assert.equal(origin.hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  try {
    await context.addCookies([fixture.cookies.admin]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(
      `${fixture.origin}/zh/hr?companyId=${encodeURIComponent(fixture.companyId)}`,
      { waitUntil: 'domcontentloaded', timeout: 90000 }
    );
    await page
      .getByRole('button', { name: '工时管理', exact: true })
      .click({ timeout: 90000 });
    for (const [title, screenshot] of [
      ['按月查看项目工时工资', fixture.timeScreenshot],
      ['项目工资联合预览', fixture.combinedScreenshot],
    ]) {
      const toggle = page.getByRole('button', { name: title, exact: true });
      await toggle.click();
      const panel = page.locator('section').filter({ has: toggle }).last();
      await panel.locator('input[type=month]').fill(fixture.period);
      await panel
        .getByRole('button', { name: '查看汇总', exact: true })
        .click();
      const table = panel.getByRole('table');
      await table.waitFor();
      const text = await table.innerText();
      assert.ok(
        text.includes(fixture.savedLabel),
        title + ': missing saved label'
      );
      assert.ok(
        !text.includes(fixture.currentLabel),
        title + ': substituted current label'
      );
      assert.ok(
        text.includes(fixture.assignedAmount),
        title + ': missing wage'
      );
      if (screenshot) await panel.screenshot({ path: screenshot });
      await toggle.click();
    }
    return {
      timeAndCombinedSavedLabel: true,
      currentLabelNotSubstituted: true,
      assignedAmountChecked: true,
    };
  } finally {
    await context.close();
  }
}
