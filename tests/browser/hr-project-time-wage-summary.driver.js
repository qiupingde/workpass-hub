import assert from 'node:assert/strict';

/** Uses a separate SQLite copy and synthetic users only. */
export async function verifyProjectTimeWageSummary(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([f.cookies.admin]);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const result = {};
  try {
    await page.goto(
      `${f.origin}/zh/hr?companyId=${encodeURIComponent(f.companyId)}`,
      { waitUntil: 'domcontentloaded', timeout: 90000 }
    );
    await page
      .getByRole('button', { name: '工时管理', exact: true })
      .click({ timeout: 90000 });
    const saved = await page.evaluate(
      async ({ companyId, timesheetId, timeVersion, jobId }) => {
        const response = await fetch('/api/hr/project-time-allocation', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            companyId,
            data: {
              timesheetId,
              timesheetVersion: timeVersion,
              expectedRevision: 4,
              allocations: [{ jobId, normalMinutes: 60, overtimeMinutes: 30 }],
              idempotencyKey: crypto.randomUUID(),
            },
          }),
        });
        return response.status;
      },
      {
        companyId: f.companyId,
        timesheetId: f.timesheetId,
        timeVersion: f.timeVersion,
        jobId: f.jobId,
      }
    );
    assert.equal(saved, 200);
    result.assignmentViaHttp = true;
    const toggle = page.getByRole('button', {
      name: '按月查看项目工时工资',
      exact: true,
    });
    await toggle.click();
    const panel = page.locator('section').filter({ has: toggle }).last();
    await panel.locator('input[type=month]').fill('2025-03');
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByText(/查询时的快照/).waitFor();
    await panel.getByText('未分配', { exact: true }).waitFor();
    assert.ok((await panel.locator('tbody tr').count()) >= 2);
    const body = await panel.innerText();
    assert.match(body, /普通|正常/);
    assert.match(body, /加班/);
    assert.match(body, /不是完整成本/);
    await panel.screenshot({ path: f.screenshot });
    result.adminDisplay = true;
    await page.evaluate(() =>
      window.dispatchEvent(new Event('hr:project-time-recovery-changed'))
    );
    await panel
      .getByText('项目工时可能已变化，请重新核对。', { exact: true })
      .waitFor();
    assert.equal(await panel.getByRole('table').count(), 0);
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('table').waitFor();
    result.localChangeRequiresRefresh = true;
    await page.route('**/api/hr/project-salary-allocation?*', async (route) => {
      if (!route.request().url().includes('view=time-wage-summary'))
        return route.continue();
      const upstream = await route.fetch();
      const json = await upstream.json();
      json.data.normalCents++;
      await route.fulfill({ response: upstream, json });
    });
    await panel.getByRole('button', { name: '查看汇总', exact: true }).click();
    await panel.getByRole('alert').waitFor();
    assert.equal(await panel.getByRole('table').count(), 0);
    result.tamperedTotalRejected = true;
    for (const role of ['worker', 'foreign']) {
      const other = await browser.newContext();
      try {
        await other.addCookies([f.cookies[role]]);
        const url = `${f.origin}/api/hr/project-salary-allocation?companyId=${encodeURIComponent(f.companyId)}&view=time-wage-summary&period=2025-03`;
        assert.equal((await other.request.get(url)).status(), 403);
        result[`${role}Denied`] = true;
      } finally {
        await other.close();
      }
    }
    return result;
  } finally {
    await context.close();
  }
}
