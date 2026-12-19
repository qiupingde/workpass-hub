import assert from 'node:assert/strict';

import { verifyProjectSalaryJourney } from './hr-project-salary-allocation.driver.js';

/** Use only isolated synthetic tenants and cookies supplied by the test harness. */
export async function verifyProjectSalaryRoles(browser, fixture) {
  const origin = new URL(fixture.origin);
  assert.equal(origin.hostname, '127.0.0.1');
  assert.equal(fixture.synthetic, true);
  const open = async (role) => {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 1000 },
    });
    await context.addCookies([fixture.cookies[role]]);
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    return { context, page };
  };
  const finance = await open('finance');
  let requestKey, saveData;
  finance.page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/hr/project-salary-allocation'
    ) {
      saveData = request.postDataJSON().data;
      requestKey = saveData.idempotencyKey;
    }
  });
  let journey;
  try {
    journey = await verifyProjectSalaryJourney(finance.page, fixture);
    assert.ok(requestKey);
    await finance.page.screenshot({ path: fixture.screenshot, fullPage: true });
  } finally {
    await finance.context.close();
  }

  const observations = {};
  for (const role of ['admin', 'hr', 'worker', 'foreign']) {
    const { context, page } = await open(role);
    try {
      const target = new URL('/zh/hr-payroll-settlement', origin);
      target.searchParams.set('companyId', fixture.companyId);
      target.searchParams.set('id', fixture.payrollId);
      await page.goto(target.href, {
        waitUntil: 'networkidle',
        timeout: 90000,
      });
      if (role !== 'admin')
        assert.equal(
          await page
            .getByRole('button', { name: '项目工资分配', exact: true })
            .count(),
          0
        );
      const observed = await page.evaluate(
        async ({ companyId, payrollId, requestKey, saveData, role }) => {
          const query = new URLSearchParams({ companyId, payrollId });
          const read = await fetch(
            '/api/hr/project-salary-allocation?' + query,
            { credentials: 'same-origin' }
          );
          const check = await fetch('/api/hr/project-salary-receipt', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ companyId, requestKey }),
          });
          const write =
            role === 'admin'
              ? null
              : await fetch('/api/hr/project-salary-allocation', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ companyId, data: saveData }),
                });
          return {
            readStatus: read.status,
            readBody: await read.text(),
            receiptStatus: check.status,
            receiptBody: await check.text(),
            writeStatus: write?.status ?? null,
          };
        },
        {
          companyId: fixture.companyId,
          payrollId: fixture.payrollId,
          requestKey,
          saveData,
          role,
        }
      );
      if (role === 'admin') {
        assert.equal(observed.readStatus, 200);
        assert.equal(observed.receiptStatus, 200);
        assert.equal(
          JSON.parse(observed.receiptBody).data.outcome,
          'unresolved'
        );
      } else {
        assert.ok(
          [403, 404].includes(observed.readStatus),
          `${role} read: ${observed.readStatus}`
        );
        assert.ok(
          [403, 404].includes(observed.receiptStatus),
          `${role} receipt: ${observed.receiptStatus}`
        );
        assert.ok(
          [403, 404].includes(observed.writeStatus),
          `${role} write: ${observed.writeStatus}`
        );
        assert.doesNotMatch(observed.readBody, /300000|130000/);
        assert.doesNotMatch(observed.receiptBody, /confirmed/);
      }
      observations[role] = {
        readStatus: observed.readStatus,
        receiptStatus: observed.receiptStatus,
        writeStatus: observed.writeStatus,
      };
    } finally {
      await context.close();
    }
  }
  return { journey, observations };
}
