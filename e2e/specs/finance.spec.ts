// 工资与预支 (legacy manual payroll ledger in the HR workspace): advances,
// disbursement, payroll drafts, many-to-many advance allocation,
// maker-checker approval, payments and reversals, void, and role visibility.
import type { Locator, Page } from '@playwright/test';

import { financeSeed, gotoReady } from '../support/finance-helpers';
import {
  expect,
  hrPath,
  test,
  trackPageErrors,
  type Suite,
} from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

type FinanceTab = 'payrolls' | 'advances' | 'allocations' | 'payments';

let worker = '';
let advanceA = '';
let advanceB = '';

async function finance(page: Page, suite: Suite, financeTab: FinanceTab) {
  await gotoReady(
    page,
    hrPath(suite, '/hr', { tab: 'finance', financeTab }),
    (p) => p.getByRole('main').getByRole('button', { name: '全部' })
  );
  const main = page.getByRole('main');
  // Let the workspace query settle so an open dialog is not re-initialised.
  await page.waitForLoadState('networkidle');
  return main;
}

function row(main: Locator, ...texts: string[]) {
  let r = main.getByRole('row');
  for (const text of texts) r = r.filter({ hasText: text });
  return r;
}

async function pickPerson(dialog: Locator, name: string) {
  const box = dialog.getByRole('combobox', { name: '人员' });
  await box.click();
  await box.fill(name);
  await dialog.getByRole('option', { name: new RegExp(name) }).click();
}

async function save(page: Page) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();
}

async function newAdvance(
  page: Page,
  suite: Suite,
  amount: string,
  reason: string
) {
  const main = await finance(page, suite, 'advances');
  await main.getByRole('button', { name: '登记预支' }).click();
  const dialog = page.getByRole('dialog', { name: '登记预支' });
  await pickPerson(dialog, worker);
  await dialog.getByLabel('金额（S$）').fill(amount);
  await dialog.getByLabel('原因 / 说明').fill(reason);
  await save(page);
  await expect(row(main, reason)).toContainText('草稿');
}

async function newPayroll(
  page: Page,
  suite: Suite,
  period: string,
  gross: string
) {
  const main = await finance(page, suite, 'payrolls');
  await main.getByRole('button', { name: '新增工资结算' }).click();
  const dialog = page.getByRole('dialog', { name: '新增工资结算' });
  await pickPerson(dialog, worker);
  await dialog.getByLabel('工资所属月份').fill(period);
  await dialog.getByLabel('金额（S$）').fill(gross);
  await save(page);
  await expect(row(main, worker, period)).toContainText('草稿');
}

async function allocate(
  page: Page,
  suite: Suite,
  period: string,
  advanceReason: string,
  amount: string
) {
  const main = await finance(page, suite, 'payrolls');
  await row(main, worker, period)
    .getByRole('button', { name: '关联预支抵扣' })
    .click();
  const dialog = page.getByRole('dialog', { name: '关联预支抵扣' });
  await dialog.getByRole('radio', { name: new RegExp(advanceReason) }).click();
  await dialog.getByLabel('金额（S$）').fill(amount);
  await dialog.getByRole('button', { name: '保存记录' }).click();
  return dialog;
}

test.beforeAll(async ({ suite }) => {
  worker = `Fin Worker ${suite.runId}`;
  advanceA = `Advance A ${suite.runId}`;
  advanceB = `Advance B ${suite.runId}`;
  financeSeed(suite, {
    people: [
      {
        fullName: worker,
        personnelCode: `FIN-${suite.runId}`,
        passportNumber: `E${suite.runId}P`.toUpperCase(),
        fin: 'G1234567X',
      },
    ],
  });
});

test('admin records advances; finance approves; maker cannot approve own', async ({
  as,
  suite,
}) => {
  const admin = await as('admin');
  const errors = trackPageErrors(admin);
  await newAdvance(admin, suite, '300', advanceA);
  await newAdvance(admin, suite, '200', advanceB);
  let main = await finance(admin, suite, 'advances');
  // Admin holds payroll.approve but is the maker: no approve action.
  await expect(
    row(main, advanceA).getByRole('button', { name: '审核通过' })
  ).toHaveCount(0);

  const fin = await as('finance');
  const finMain = await finance(fin, suite, 'advances');
  for (const reason of [advanceA, advanceB]) {
    await row(finMain, reason)
      .getByRole('button', { name: '审核通过' })
      .click();
    const dialog = fin.getByRole('dialog', { name: '审批预支' });
    await dialog.getByLabel('原因 / 说明').fill('Checked by finance');
    await save(fin);
    await expect(row(finMain, reason)).toContainText('已审核');
  }

  // Disburse both (records the cash payment that funds allocations).
  main = await finance(admin, suite, 'advances');
  for (const reason of [advanceA, advanceB]) {
    await row(main, reason).getByRole('button', { name: '登记付款' }).click();
    const dialog = admin.getByRole('dialog', { name: '登记预支付款' });
    await dialog.getByLabel('付款参考号').fill(`DISB-${reason}`);
    await save(admin);
    await expect(row(main, reason)).toContainText('已付预支');
  }
  await expect(row(main, advanceA)).toContainText('S$300.00');

  const payments = await finance(admin, suite, 'payments');
  await expect(row(payments, `DISB-${advanceA}`)).toContainText('预支付款');
  await expect(row(payments, `DISB-${advanceA}`)).toContainText('已入账');
  expect(errors).toEqual([]);
});

test('payroll drafts take allocations from several advances (many-to-many)', async ({
  as,
  suite,
}) => {
  const admin = await as('admin');
  await newPayroll(admin, suite, '2026-09', '1000');
  await newPayroll(admin, suite, '2026-10', '800');

  // One advance split over two payrolls, and one payroll funded by two advances.
  await allocate(admin, suite, '2026-09', advanceA, '100');
  await expect(admin.getByRole('dialog')).toBeHidden();
  await allocate(admin, suite, '2026-10', advanceA, '150');
  await expect(admin.getByRole('dialog')).toBeHidden();
  await allocate(admin, suite, '2026-09', advanceB, '50');
  await expect(admin.getByRole('dialog')).toBeHidden();

  const allocations = await finance(admin, suite, 'allocations');
  await expect(row(allocations, advanceA)).toHaveCount(2);
  await expect(row(allocations, advanceB)).toHaveCount(1);
  await expect(row(allocations, advanceA, '2026-09')).toContainText('S$100.00');
  await expect(row(allocations, advanceA, '2026-10')).toContainText('S$150.00');
  await expect(row(allocations, advanceA, '2026-09')).toContainText('已预留');

  // Reserved (draft) allocations already count against the advance balance.
  const advances = await finance(admin, suite, 'advances');
  const a = row(advances, advanceA);
  await expect(a.getByRole('cell').nth(2)).toHaveText('S$250.00'); // reserved
  await expect(a.getByRole('cell').nth(5)).toHaveText('S$50.00'); // remaining

  const payrolls = await finance(admin, suite, 'payrolls');
  // 1000 gross − (100 + 50) allocated = 850 net.
  await expect(row(payrolls, worker, '2026-09')).toContainText('S$850.00');
});

test('over-allocating an advance is rejected and changes nothing', async ({
  as,
  suite,
}) => {
  const admin = await as('admin');
  const dialog = await allocate(admin, suite, '2026-10', advanceA, '100');
  // Only S$50.00 remains on advance A.
  const toast = admin
    .getByRole('region', { name: /Notifications/ })
    .locator('li')
    .first();
  await expect(toast).toBeVisible();
  await expect(toast).not.toContainText('已保存');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();

  const advances = await finance(admin, suite, 'advances');
  await expect(row(advances, advanceA).getByRole('cell').nth(5)).toHaveText(
    'S$50.00'
  );
  const allocations = await finance(admin, suite, 'allocations');
  await expect(row(allocations, advanceA)).toHaveCount(2);
});

test('maker cannot approve own payroll; a second authorised user can', async ({
  as,
  suite,
}) => {
  const admin = await as('admin');
  const main = await finance(admin, suite, 'payrolls');
  await expect(row(main, worker, '2026-09')).toBeVisible();
  await expect(
    row(main, worker, '2026-09').getByRole('button', { name: '审核通过' })
  ).toHaveCount(0);

  const fin = await as('finance');
  const finMain = await finance(fin, suite, 'payrolls');
  await row(finMain, worker, '2026-09')
    .getByRole('button', { name: '审核通过' })
    .click();
  const dialog = fin.getByRole('dialog', { name: '审核工资结算' });
  await dialog
    .getByLabel('工资及扣款规则审核记录')
    .fill('Lines and deductions reviewed');
  await save(fin);
  await expect(row(finMain, worker, '2026-09')).toContainText('已审核');
  // Approval settles the reserved allocations of that payroll only.
  const allocations = await finance(fin, suite, 'allocations');
  await expect(row(allocations, advanceA, '2026-09')).toContainText('已结算');
  await expect(row(allocations, advanceB, '2026-09')).toContainText('已结算');
  await expect(row(allocations, advanceA, '2026-10')).toContainText('已预留');
});

test('finance records two payments and reverses one', async ({ as, suite }) => {
  const fin = await as('finance');
  const ref1 = `PAY1-${suite.runId}`;
  const ref2 = `PAY2-${suite.runId}`;
  for (const [amount, ref] of [
    ['500', ref1],
    ['350', ref2],
  ]) {
    const main = await finance(fin, suite, 'payrolls');
    await row(main, worker, '2026-09')
      .getByRole('button', { name: '登记付款' })
      .click();
    const dialog = fin.getByRole('dialog', { name: '登记工资付款' });
    await dialog.getByLabel('金额（S$）').fill(amount);
    await dialog.getByLabel('付款参考号').fill(ref);
    await save(fin);
  }
  let main = await finance(fin, suite, 'payrolls');
  const paid = row(main, worker, '2026-09');
  await expect(paid.getByRole('cell').nth(5)).toHaveText('S$850.00');
  // Fully paid: no further payment action.
  await expect(paid.getByRole('button', { name: '登记付款' })).toHaveCount(0);

  let payments = await finance(fin, suite, 'payments');
  await expect(row(payments, ref1)).toContainText('S$500.00');
  await row(payments, ref2).getByRole('button', { name: '冲正' }).click();
  const dialog = fin.getByRole('dialog', { name: '冲正记录' });
  await dialog.getByLabel('原因 / 说明').fill('Wrong amount keyed');
  await save(fin);

  payments = await finance(fin, suite, 'payments');
  // The original stays, marked reversed; a separate reversal row is added.
  await expect(row(payments, ref2).filter({ hasText: '已冲正' })).toHaveCount(
    1
  );
  await expect(row(payments, '工资付款冲正')).toHaveCount(1);
  await expect(row(payments, ref1)).toContainText('已入账');

  main = await finance(fin, suite, 'payrolls');
  await expect(
    row(main, worker, '2026-09').getByRole('cell').nth(5)
  ).toHaveText('S$500.00');
  await expect(
    row(main, worker, '2026-09').getByRole('button', { name: '登记付款' })
  ).toBeVisible();
});

test('voiding a draft payroll keeps the record and releases its allocation', async ({
  as,
  suite,
}) => {
  const admin = await as('admin');
  const main = await finance(admin, suite, 'payrolls');
  await row(main, worker, '2026-10')
    .getByRole('button', { name: '作废' })
    .click();
  const dialog = admin.getByRole('dialog', { name: '作废工资结算' });
  await dialog.getByLabel('原因 / 说明').fill('Duplicate draft');
  await save(admin);
  await expect(row(main, worker, '2026-10')).toContainText('已作废');

  await main.getByRole('button', { name: '已作废' }).click();
  await expect(row(main, worker, '2026-10')).toHaveCount(1);

  const allocations = await finance(admin, suite, 'allocations');
  await expect(row(allocations, advanceA, '2026-10')).toHaveCount(1);
  await expect(row(allocations, advanceA, '2026-10')).not.toContainText(
    '已预留'
  );
  const advances = await finance(admin, suite, 'advances');
  // 300 − 100 settled; the voided payroll's 150 is free again.
  await expect(row(advances, advanceA).getByRole('cell').nth(5)).toHaveText(
    'S$200.00'
  );
});

test('finance sees payroll data but not restricted identity fields', async ({
  as,
  suite,
}) => {
  const passport = `E${suite.runId}P`.toUpperCase();
  const admin = await as('admin');
  await gotoReady(admin, hrPath(suite, '/hr', { tab: 'people' }), (p) =>
    row(p.getByRole('main'), worker)
  );
  await expect(row(admin.getByRole('main'), worker)).toContainText(passport);
  await expect(row(admin.getByRole('main'), worker)).toContainText('G1234567X');

  const fin = await as('finance');
  await gotoReady(fin, hrPath(suite, '/hr', { tab: 'people' }), (p) =>
    row(p.getByRole('main'), worker)
  );
  const finRow = row(fin.getByRole('main'), worker);
  await expect(finRow).toBeVisible();
  await expect(finRow).not.toContainText(passport);
  await expect(finRow).not.toContainText('G1234567X');
  const main = await finance(fin, suite, 'payrolls');
  await expect(row(main, worker, '2026-09')).toBeVisible();
});

for (const role of ['caseworker', 'foreman'] as const)
  test(`${role} cannot see finance`, async ({ as, suite }) => {
    const page = await as(role);
    await gotoReady(page, hrPath(suite, '/hr'), (p) =>
      p.getByRole('main').getByRole('heading', { level: 1 })
    );
    await expect(
      page
        .getByRole('complementary')
        .getByRole('button', { name: '工资与预支' })
    ).toHaveCount(0);
    await gotoReady(
      page,
      hrPath(suite, '/hr', { tab: 'finance', financeTab: 'payrolls' }),
      (p) => p.getByRole('main').getByRole('heading', { level: 1 })
    );
    await expect(page.getByRole('main').getByText(worker)).toHaveCount(0);
    await expect(
      page.getByRole('main').getByRole('button', { name: '新增工资结算' })
    ).toHaveCount(0);
    const res = await page.request.get(
      `/api/hr/workspace?companyId=${suite.companyId}`
    );
    const body = await res.text();
    expect(body).not.toContain(advanceA);
  });
