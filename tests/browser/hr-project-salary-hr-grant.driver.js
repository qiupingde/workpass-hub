import assert from 'node:assert/strict';

/** Exercises role editor and scoped HTTP access with isolated synthetic accounts. */
export async function verifySalaryHrGrant(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const make = async (cookie) => {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 1000 },
    });
    await context.addCookies([cookie]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    return { context, page };
  };
  const admin = await make(f.cookies.admin),
    hr = await make(f.cookies.hr);
  const query = async () =>
    hr.page.evaluate(async ({ companyId, payrollId }) => {
      const params = new URLSearchParams({ companyId, payrollId });
      const response = await fetch(
        '/api/hr/project-salary-allocation?' + params,
        { credentials: 'same-origin' }
      );
      return { status: response.status, body: await response.json() };
    }, f);
  try {
    await hr.page.goto(new URL('/zh/hr', f.origin).href, {
      waitUntil: 'networkidle',
    });
    assert.equal((await query()).status, 403);
    const setup = new URL('/zh/hr/setup', f.origin);
    setup.searchParams.set('companyId', f.companyId);
    await admin.page.goto(setup.href, {
      waitUntil: 'networkidle',
      timeout: 90000,
    });
    const role = admin.page
      .locator('details')
      .filter({ has: admin.page.getByText('人事', { exact: true }) })
      .first();
    await role.locator('summary').first().click();
    const grant = role.getByRole('checkbox', {
      name: '管理固定工资项目分配（可查看固定工资金额）',
    });
    assert.equal(await grant.isChecked(), false);
    await grant.check();
    await role
      .getByRole('button', { name: '保存角色权限', exact: true })
      .click();
    await role.getByRole('status').waitFor();
    await admin.page.screenshot({ path: f.screenshot, fullPage: true });
    const allowed = await query();
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.data.items[0].source.amountCents, 300000);
    const item = allowed.body.data.items[0];
    const outcome = await hr.page.evaluate(
      async ({ companyId, payrollId, item, projectId }) => {
        const data = {
          payrollId,
          lineId: item.source.lineId,
          expectedPayrollVersion: item.payrollVersion,
          expectedRevision: item.revision,
          allocations: [{ projectId, amountCents: 12345 }],
          idempotencyKey: crypto.randomUUID(),
        };
        const write = await fetch('/api/hr/project-salary-allocation', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ companyId, data }),
        });
        const params = new URLSearchParams({
          companyId,
          view: 'payroll',
          id: payrollId,
          scope: 'management',
        });
        const payroll = await fetch('/api/hr/payroll-settlement?' + params, {
          credentials: 'same-origin',
        });
        return { writeStatus: write.status, payrollStatus: payroll.status };
      },
      {
        companyId: f.companyId,
        payrollId: f.payrollId,
        item,
        projectId: f.projects[0],
      }
    );
    assert.equal(outcome.writeStatus, 200);
    assert.equal(outcome.payrollStatus, 403);
    await grant.uncheck();
    await role
      .getByRole('button', { name: '保存角色权限', exact: true })
      .click();
    await role.getByRole('status').waitFor();
    assert.equal((await query()).status, 403);
    return {
      beforeGrant: 403,
      grantedRead: allowed.status,
      ...outcome,
      afterRevocation: 403,
    };
  } finally {
    await admin.context.close();
    await hr.context.close();
  }
}
