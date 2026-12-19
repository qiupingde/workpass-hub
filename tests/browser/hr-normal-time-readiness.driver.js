import assert from 'node:assert/strict';

/** Uses only synthetic accounts and an isolated local service. */
export async function verifyNormalTimeReadiness(browser, f) {
  assert.equal(new URL(f.origin).hostname, '127.0.0.1');
  assert.equal(f.synthetic, true);
  const open = async (role) => {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 1000 },
    });
    await context.addCookies([f.cookies[role]]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    return { context, page };
  };
  const admin = await open('admin'),
    finance = await open('finance'),
    worker = await open('worker'),
    foreign = await open('foreign');
  try {
    const url = new URL('/zh/hr-payroll-settlement', f.origin);
    url.searchParams.set('companyId', f.companyId);
    url.searchParams.set('id', f.payrollId);
    await admin.page.goto(url.href, {
      waitUntil: 'domcontentloaded',
      timeout: 90000,
    });
    const toggle = admin.page.getByRole('button', {
      name: '正常工时项目归属核对',
      exact: true,
    });
    await toggle.click({ timeout: 90000 });
    const panel = admin.page.locator('section').filter({ has: toggle }).last();
    await panel
      .getByText('冻结工资行与已知分钟一致。', { exact: true })
      .waitFor();
    await panel.getByText('未分配', { exact: true }).waitFor();
    await panel.getByText(/未分配: 60 分钟/).waitFor();
    const save = async (expectedRevision, allocations) =>
      admin.page.evaluate(
        async ({
          companyId,
          timesheetId,
          timeVersion,
          expectedRevision,
          allocations,
        }) => {
          const response = await fetch('/api/hr/project-time-allocation', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              companyId,
              data: {
                timesheetId,
                timesheetVersion: timeVersion,
                expectedRevision,
                allocations,
                idempotencyKey: crypto.randomUUID(),
              },
            }),
          });
          return response.status;
        },
        { ...f, expectedRevision, allocations }
      );
    assert.equal(await save(0, []), 200);
    await admin.page.evaluate(() =>
      window.dispatchEvent(new Event('hr:project-time-recovery-changed'))
    );
    await panel.getByRole('button', { name: '重新核对', exact: true }).click();
    await panel.getByText('未分配', { exact: true }).waitFor();
    await panel.getByText(/未分配: 60 分钟/).waitFor();
    await admin.page.route(
      '**/api/hr/project-normal-time-readiness?*',
      async (route) => {
        const upstream = await route.fetch();
        const json = await upstream.json();
        json.data.lines[0].evidence.rows[0].state = 'partial';
        await route.fulfill({ response: upstream, json });
      }
    );
    await panel.getByRole('button', { name: '重新核对', exact: true }).click();
    await panel
      .getByRole('alert')
      .filter({ hasText: '无法核对，请刷新或联系管理员。' })
      .waitFor();
    assert.equal(await panel.getByText('部分分配', { exact: true }).count(), 0);
    await admin.page.unroute('**/api/hr/project-normal-time-readiness?*');
    await panel.getByRole('button', { name: '重新核对', exact: true }).click();
    await panel.getByText('未分配', { exact: true }).waitFor();
    let revision = 1;
    if (f.overtimeMinutes === 30) {
      assert.equal(
        await save(revision++, [
          { jobId: f.jobId, normalMinutes: 0, overtimeMinutes: 30 },
        ]),
        200
      );
      await admin.page.evaluate(() =>
        window.dispatchEvent(new Event('hr:project-time-recovery-changed'))
      );
      await panel
        .getByRole('button', { name: '重新核对', exact: true })
        .click();
      await panel.getByText('未分配', { exact: true }).waitFor();
      await panel.getByText(/未分配: 60 分钟/).waitFor();
    }
    assert.equal(
      await save(revision, [
        { jobId: f.jobId, normalMinutes: 60, overtimeMinutes: 0 },
      ]),
      200
    );
    await admin.page.evaluate(() =>
      window.dispatchEvent(new Event('hr:project-time-recovery-changed'))
    );
    await panel
      .getByText('项目工时可能已变化，请重新核对。', { exact: true })
      .waitFor();
    await panel.getByRole('button', { name: '重新核对', exact: true }).click();
    await panel.getByText('已全部分配', { exact: true }).waitFor();
    await panel.getByText('A · 60 分钟', { exact: true }).waitFor();
    const wageToggle = panel.getByRole('button', {
      name: '普通工时工资项目预览',
      exact: true,
    });
    await wageToggle.click();
    const wagePanel = wageToggle.locator('..');
    await wagePanel.getByText(/不是完整工资成本或关账结果/).waitFor();
    const project = wagePanel
      .locator('details')
      .filter({ hasText: 'Synthetic A' });
    await project.locator('summary').click();
    await project.getByText(/工作组.*G.*Synthetic group/).waitFor();
    await project.getByText(/工作.*J/).waitFor();
    await project.getByText(/2025年3月1日.*60 分钟.*SGD 20\.00/).waitFor();
    if (f.hierarchyScreenshot) {
      await project.scrollIntoViewIfNeeded();
      await admin.page.screenshot({ path: f.hierarchyScreenshot });
    }
    await admin.page.route(
      '**/api/hr/project-normal-time-readiness?*',
      async (route) => {
        const upstream = await route.fetch();
        const json = await upstream.json();
        json.data.lines[0].hierarchy[0].groups[0].jobs[0].dates[0].amountCents = 1999;
        await route.fulfill({ response: upstream, json });
      }
    );
    await wagePanel
      .getByRole('button', { name: '重新核对', exact: true })
      .click();
    await wagePanel.getByRole('alert').waitFor();
    assert.equal(await wagePanel.locator('details').count(), 0);
    await admin.page.unroute('**/api/hr/project-normal-time-readiness?*');
    await wagePanel
      .getByRole('button', { name: '重新核对', exact: true })
      .click();
    await wagePanel
      .locator('details')
      .filter({ hasText: 'Synthetic A' })
      .waitFor();
    assert.equal(await save(revision + 1, []), 200);
    await admin.page.evaluate(() =>
      window.dispatchEvent(new Event('hr:project-time-recovery-changed'))
    );
    await wagePanel
      .getByText('项目工时可能已变化，请重新核对。', { exact: true })
      .waitFor();
    await wagePanel
      .getByRole('button', { name: '重新核对', exact: true })
      .click();
    await wagePanel.getByText(/未分配: 60 分钟 · SGD 20.00/).waitFor();
    await panel
      .getByRole('button', { name: '重新核对', exact: true })
      .first()
      .click();
    await panel
      .getByText('冻结工资行与已知分钟一致。', { exact: true })
      .waitFor();
    if (f.overtimeMinutes === 30) {
      const overtimeToggle = panel.getByRole('button', {
        name: '标准加班工资项目预览',
        exact: true,
      });
      await overtimeToggle.click();
      const overtimePanel = overtimeToggle.locator('..');
      await overtimePanel.getByText(/未分配: 30 分钟 · SGD 10\.00/).waitFor();
    }
    await panel.scrollIntoViewIfNeeded();
    await admin.page.screenshot({ path: f.screenshot });
    await finance.page.goto(url.href, {
      waitUntil: 'networkidle',
      timeout: 90000,
    });
    assert.equal(
      await finance.page
        .getByRole('button', { name: '正常工时项目归属核对', exact: true })
        .count(),
      0
    );
    const routeStatus = async (page, representation = 'normal_wage_v1') =>
      page.evaluate(
        async ({ companyId, payrollId, representation }) => {
          const q = new URLSearchParams({
            companyId,
            payrollId,
            representation,
          });
          const response = await fetch(
            '/api/hr/project-normal-time-readiness?' + q,
            { credentials: 'same-origin' }
          );
          return response.status;
        },
        { ...f, representation }
      );
    assert.equal(await routeStatus(finance.page), 403);
    assert.equal(await routeStatus(finance.page, 'overtime_wage_v1'), 403);
    await worker.page.goto(new URL('/zh/hr', f.origin).href, {
      waitUntil: 'networkidle',
    });
    assert.equal(await routeStatus(worker.page), 403);
    assert.equal(await routeStatus(worker.page, 'overtime_wage_v1'), 403);
    await foreign.page.goto(new URL('/zh/hr', f.origin).href, {
      waitUntil: 'networkidle',
    });
    assert.equal(await routeStatus(foreign.page), 403);
    assert.equal(await routeStatus(foreign.page, 'overtime_wage_v1'), 403);
    return {
      unallocatedNormalMinutes: 60,
      assignedNormalMinutes: 60,
      verificationRefreshed: true,
      financeDenied: true,
      employeeDenied: true,
      foreignDenied: true,
      savedEmptyUnallocated: true,
      inconsistentResponseRejected: true,
      normalWageAssignedAndUnassignedVerified: true,
      wageHierarchyVerifiedAndInconsistencyRejected: true,
      ...(f.overtimeMinutes === 30
        ? { overtimeWageUnallocatedVerified: true }
        : {}),
      ...(f.overtimeMinutes === 30 ? { overtimeOnlyUnallocated: true } : {}),
    };
  } finally {
    await admin.context.close();
    await finance.context.close();
    await worker.context.close();
    await foreign.context.close();
  }
}
