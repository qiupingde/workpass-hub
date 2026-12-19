import assert from 'node:assert/strict';

/** Caller supplies a dedicated synthetic company, administrator session and approved allocations. */
export async function checkProjectTimePerson(page, fixture) {
  const origin = new URL(fixture.origin);
  assert.equal(origin.hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  assert.match(fixture.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(fixture.personName.startsWith('Synthetic '));
  if (fixture.simulateOldServer || fixture.simulateMalformed) {
    await page.route('**/api/hr/project-time-quantities?*', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const row of [...body.data.groups, ...body.data.staleSources]) {
        if (fixture.simulateMalformed) {
          row.personName = { invalid: true };
          row.personnelCode = { invalid: true };
        } else {
          delete row.personName;
          delete row.personnelCode;
        }
      }
      await route.fulfill({ response, json: body });
    });
  }
  const url = new URL('/zh/hr', origin);
  url.searchParams.set('companyId', fixture.companyId);
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page
    .getByTestId('hr-sidebar-nav')
    .getByRole('button', { name: '工时管理', exact: true })
    .click();
  const toggle = page.getByRole('button', {
    name: '项目工时汇总',
    exact: true,
  });
  await toggle.click();
  const panel = page.locator('section').filter({ has: toggle }).last();
  await panel.getByLabel('开始日期').fill(fixture.date);
  await panel.getByLabel('结束日期').fill(fixture.date);
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/project-time-quantities?') &&
        r.status() === 200
    ),
    panel.getByRole('button', { name: '查看汇总', exact: true }).click(),
  ]);
  const body = await response.json();
  assert.ok(body.data.groups.length > 0);
  if (fixture.simulateOldServer || fixture.simulateMalformed) {
    assert.ok(
      body.data.groups.every((g) =>
        fixture.simulateMalformed
          ? typeof g.personName === 'object' &&
            typeof g.personnelCode === 'object'
          : g.personName === undefined && g.personnelCode === undefined
      )
    );
    await panel
      .getByText(
        '当前服务未核实员工身份信息，显示的姓名可能不完整或已过期，请联系管理员。',
        { exact: true }
      )
      .waitFor();
    assert.equal(
      await panel
        .getByText('员工姓名与工号取自当前人员档案。', { exact: true })
        .count(),
      0
    );
    return;
  }
  assert.ok(
    body.data.groups.every(
      (g) =>
        g.personName === fixture.personName &&
        g.personnelCode === fixture.personnelCode
    )
  );
  await panel
    .getByText('员工姓名与工号取自当前人员档案。', { exact: true })
    .waitFor();
  const personButton = page.getByRole('button', {
    name: fixture.personName,
    exact: true,
  });
  await panel
    .getByRole('button', { name: fixture.personName, exact: true })
    .first()
    .waitFor();
  const employeeRow = panel.locator('tr').filter({ has: personButton }).first();
  assert.ok(
    (await employeeRow.innerText()).includes(`(${fixture.personnelCode})`)
  );
}
