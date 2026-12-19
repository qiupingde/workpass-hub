// 工资结算 (/hr-payroll-settlement): pay policy create + publish, a source
// payroll for an explicit pay window (preview → draft), maker-checker approval,
// publication to the employee, the published payslip, the company pay-window
// pre-check (batch candidates), the XLSX import preview, and access denial.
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

let worker = '';
let noPolicy = '';
let noEmployment = '';
let payrollUrl = '';

async function open(page: Page, suite: Suite) {
  await gotoReady(page, hrPath(suite, '/hr-payroll-settlement'), (p) =>
    p
      .getByRole('main')
      .getByRole('navigation', { name: '工资结算' })
      .getByRole('button', { name: '工资记录' })
  );
  const main = page.getByRole('main');
  const nav = main.getByRole('navigation', { name: '工资结算' });
  return { main, nav };
}

async function pickPerson(main: Locator, label: string) {
  await main.getByRole('textbox', { name: '搜索员工' }).fill(label);
  await main.getByRole('button', { name: new RegExp(label) }).click();
}

async function fillOctoberWindow(main: Locator) {
  await main
    .getByRole('combobox', { name: '日期模板' })
    .selectOption({ label: '自定义起止' });
  await main
    .getByRole('textbox', { name: '实际结算开始日' })
    .fill('2026-10-01');
  await main
    .getByRole('textbox', { name: '实际结算结束日' })
    .fill('2026-10-31');
  await main.getByRole('textbox', { name: '工资归属月份' }).fill('2026-10');
  await main.getByRole('textbox', { name: '计划支付日期' }).fill('2026-11-07');
  await main.getByRole('checkbox', { name: /固定月津贴/ }).check();
}

async function confirmAction(main: Locator, button: string, reason?: string) {
  await main.getByRole('button', { name: button, exact: true }).click();
  if (reason) await main.getByRole('textbox', { name: '原因' }).fill(reason);
  await main
    .getByRole('checkbox', { name: '我已核对此单据并确认继续。' })
    .check();
  await main.getByRole('button', { name: '确认', exact: true }).click();
}

test.beforeAll(async ({ suite }) => {
  worker = `Settle Worker ${suite.runId}`;
  noPolicy = `Settle NoPolicy ${suite.runId}`;
  noEmployment = `Settle NoJob ${suite.runId}`;
  const october = { startOn: '2026-10-01', endOn: '2026-10-31' };
  financeSeed(suite, {
    people: [
      // 00123 matches the employee number in payroll-import-synthetic.xlsx.
      { fullName: worker, personnelCode: '00123', employment: october },
      {
        fullName: noPolicy,
        personnelCode: `SNP-${suite.runId}`,
        employment: october,
      },
      { fullName: noEmployment, personnelCode: `SNJ-${suite.runId}` },
    ],
  });
});

test('admin creates and publishes a monthly pay policy', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const errors = trackPageErrors(page);
  const { main, nav } = await open(page, suite);
  await nav.getByRole('button', { name: '计薪政策' }).click();
  await pickPerson(main, worker);
  await expect(main.getByText(/该员工暂无计薪政策/)).toBeVisible();
  await main.getByRole('button', { name: '新建计薪政策' }).click();
  const form = main
    .getByRole('group')
    .filter({ has: page.getByRole('heading', { name: '新建计薪政策' }) });
  await form.getByRole('textbox', { name: '政策名称' }).fill('E2E monthly');
  await form.getByRole('textbox', { name: '生效日期' }).fill('2026-10-01');
  await form.getByRole('textbox', { name: '适用依据' }).fill('E2E synthetic');
  // Saving is blocked until the structure is checked.
  await expect(form.getByRole('button', { name: '保存草稿' })).toBeDisabled();
  await form.getByRole('textbox', { name: /月薪金额/ }).fill('3100');
  await form
    .getByRole('checkbox', {
      name: '我已复核单位、费率、日期分配顺序和适用依据。',
    })
    .check();
  await form.getByRole('button', { name: '校验政策结构' }).click();
  await expect(main.getByText(/政策结构有效/)).toBeVisible();
  await form.getByRole('button', { name: '保存草稿' }).click();

  const heading = main.getByRole('heading', {
    name: `${worker} · E2E monthly · v1 · 草稿`,
  });
  await expect(heading).toBeVisible();
  await expect(
    main.getByRole('button', { name: '发布计薪政策' })
  ).toBeDisabled();
  await main
    .getByRole('checkbox', { name: '我确认该政策适用于选定生效日期。' })
    .check();
  await main.getByRole('button', { name: '发布计薪政策' }).click();
  await expect(
    main.getByRole('heading', { name: `${worker} · E2E monthly · v1 · 已发布` })
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('preview without a published policy cannot become a draft', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const { main, nav } = await open(page, suite);
  await nav.getByRole('button', { name: '建立来源工资' }).click();
  await pickPerson(main, noPolicy);
  await fillOctoberWindow(main);
  await main.getByRole('button', { name: '预览来源与金额' }).click();
  await expect(
    main.getByRole('heading', { name: '需处理后继续', level: 3 })
  ).toBeVisible();
  await expect(
    main.getByRole('heading', { name: '可建立草稿', level: 3 })
  ).toHaveCount(0);
  await expect(main.getByRole('listitem').first()).toBeVisible();
  await expect(main.getByRole('button', { name: '保存草稿' })).toBeDisabled();
});

// Regression (fixed 2026-11-23): zero pay items (no employment in the window)
// used to report payroll_component_capacity, "too many pay items".
test('preview for a worker without employment explains the real blocker', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const { main, nav } = await open(page, suite);
  await nav.getByRole('button', { name: '建立来源工资' }).click();
  await pickPerson(main, noEmployment);
  await fillOctoberWindow(main);
  await main.getByRole('button', { name: '预览来源与金额' }).click();
  await expect(
    main.getByRole('heading', { name: '需处理后继续', level: 3 })
  ).toBeVisible();
  await expect(main.getByRole('button', { name: '保存草稿' })).toBeDisabled();
  await expect(
    main.getByText(
      '本次计算没有任何工资项目。请检查该员工在所选期间是否有雇佣记录和工资政策。'
    )
  ).toBeVisible();
  await expect(main.getByText('本次计算的工资项目数量超过上限。')).toHaveCount(
    0
  );
});

test('admin previews the October window and saves a source draft', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const { main, nav } = await open(page, suite);
  await nav.getByRole('button', { name: '建立来源工资' }).click();
  await pickPerson(main, worker);
  await fillOctoberWindow(main);
  await main.getByRole('button', { name: '预览来源与金额' }).click();
  await expect(
    main.getByRole('heading', { name: '可建立草稿', level: 3 })
  ).toBeVisible();
  await expect(main.getByText('工资归属月份: 2026年10月')).toBeVisible();
  const net = main.getByRole('definition').filter({ hasText: '$3,100.00' });
  await expect(net.first()).toBeVisible();
  await expect(
    main.getByRole('heading', { name: '来源记录 · 31', level: 3 })
  ).toBeVisible();
  await main.getByRole('button', { name: '保存草稿' }).click();

  await expect(page).toHaveURL(/[?&]id=/);
  payrollUrl = page.url();
  await expect(main.getByText('工资期间: 1/10/2026至31/10/2026')).toBeVisible();
  await expect(main.getByText(/草稿 · 尚未发布/)).toBeVisible();
  // The maker cannot approve their own draft.
  await expect(main.getByRole('button', { name: '批准工资' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: '重算草稿' })).toBeVisible();
});

test('finance approves the draft as the independent checker', async ({
  as,
}) => {
  const page = await as('finance');
  await gotoReady(page, payrollUrl, (p) =>
    p.getByRole('main').getByText(/草稿 · 尚未发布/)
  );
  const main = page.getByRole('main');
  await confirmAction(main, '批准工资', 'Window and policy checked');
  await expect(
    main.getByText('常规日期范围 · 已批准 · 尚未发布')
  ).toBeVisible();
  await expect(main.getByRole('button', { name: '批准工资' })).toHaveCount(0);
});

test('admin publishes the payroll to the employee; payslip is available', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  await gotoReady(page, payrollUrl, (p) =>
    p.getByRole('main').getByText('常规日期范围 · 已批准 · 尚未发布')
  );
  const main = page.getByRole('main');
  await confirmAction(main, '发布给员工');
  await expect(main.getByText('常规日期范围 · 已批准 · 已发布')).toBeVisible();
  await expect(
    main.getByText(/发布时间: .* · 已发布 · 发布版本 1/)
  ).toBeVisible();
  await expect(main.getByRole('button', { name: '撤回公开' })).toBeVisible();

  const payslip = main.getByRole('button', { name: '查看 / 打印工资单' });
  await expect(payslip).toBeVisible();
  await payslip.click();
  await expect(page.locator(`iframe[title="查看 / 打印工资单"]`)).toBeVisible();
  const id = new URL(payrollUrl).searchParams.get('id')!;
  const res = await page.request.get(
    `/api/hr/payslip?companyId=${suite.companyId}&id=${id}&scope=published-management`
  );
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/html');
  const html = await res.text();
  expect(html).toContain(worker);
  expect(html).toContain('3,100.00');

  // The list shows the approved, published source payroll.
  const { main: list } = await open(page, suite);
  await expect(
    list.getByRole('article').filter({ hasText: worker })
  ).toContainText('$3,100.00');
});

test('company pre-check lists batch candidates for the pay window', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const { main, nav } = await open(page, suite);
  await nav.getByRole('button', { name: '公司算薪预检查' }).click();
  await expect(main.getByRole('button', { name: '创建批次' })).toBeDisabled();
  await main.getByRole('textbox', { name: '开始日期' }).fill('2026-10-01');
  await main.getByRole('textbox', { name: '结束日期' }).fill('2026-10-31');
  await main.getByRole('button', { name: '查看人员' }).click();
  const card = main.getByRole('article').filter({ hasText: worker });
  await expect(card).toBeVisible();
  // The October payroll created above is flagged as a possible overlap.
  await expect(
    card.getByRole('definition').nth(2),
    '可能重叠的工资'
  ).toHaveText('1');
  const other = main.getByRole('article').filter({ hasText: noPolicy });
  await expect(other.getByRole('definition').nth(2)).toHaveText('0');
  await other.getByRole('checkbox', { name: /选择预览/ }).check();
  await expect(
    main.getByRole('button', { name: '加载我的批次' })
  ).toBeVisible();
});

test('XLSX import preview matches rows without creating payroll', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const { main, nav } = await open(page, suite);
  await nav.getByRole('button', { name: '工资表预览' }).click();
  const region = main.getByRole('region', { name: '工资表预览' });
  await expect(
    region.getByRole('button', { name: '读取工作簿' })
  ).toBeDisabled();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    region.getByRole('button', { name: /XLSX 文件/ }).click(),
  ]);
  await chooser.setFiles('tests/fixtures/payroll-import-synthetic.xlsx');
  await region.getByRole('button', { name: '读取工作簿' }).click();
  await region
    .getByRole('combobox', { name: '工作表' })
    .selectOption({ label: 'Payroll' });
  await region.getByRole('spinbutton', { name: '表头行' }).fill('1');
  for (const [field, column] of [
    ['工号', '1 · Employee No'],
    ['工资月份', '2 · Period'],
    ['应发工资', '3 · Gross'],
    ['扣款', '4 · Deductions'],
  ])
    await region
      .getByRole('combobox', { name: field, exact: true })
      .selectOption({ label: column });
  await region.getByRole('button', { name: '核对各行' }).click();
  await expect(region.getByRole('heading', { name: '核对结果' })).toBeVisible();
  const rows = region.getByRole('row');
  await expect(rows.filter({ hasText: '00123' })).toContainText('已匹配员工');
  await expect(rows.filter({ hasText: '00124' })).toContainText(
    /未找到员工|公式需核对/
  );

  // Review only: nothing was created for 2030-01.
  const list = await open(page, suite);
  await list.main
    .getByRole('textbox', { name: '工资归属月份' })
    .fill('2030-01');
  await expect(list.main.getByRole('article')).toHaveCount(0);
});

for (const role of ['caseworker', 'foreman'] as const)
  test(`${role} cannot manage payroll settlement`, async ({ as, suite }) => {
    const page = await as(role);
    await gotoReady(page, hrPath(suite, '/hr-payroll-settlement'), (p) =>
      p.getByRole('main').getByText('当前账号无权查看此页面。')
    );
    const main = page.getByRole('main');
    await expect(
      main.getByRole('navigation', { name: '工资结算' }).getByRole('button', {
        name: '建立来源工资',
      })
    ).toHaveCount(0);
    await expect(main.getByText(worker)).toHaveCount(0);
    if (payrollUrl) {
      const id = new URL(payrollUrl).searchParams.get('id')!;
      const res = await page.request.get(
        `/api/hr/payslip?companyId=${suite.companyId}&id=${id}&scope=published-management`
      );
      expect(res.status()).toBeGreaterThanOrEqual(400);
    }
  });
