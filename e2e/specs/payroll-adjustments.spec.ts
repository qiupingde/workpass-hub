// 工资更正 (/hr-payroll-adjustments): an effective-dated rate correction on an
// approved source payroll, maker-checker approval, and the frozen correction
// impact shown separately from the chain's current settlement. The original is
// built through the settlement UI in the setup test.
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
let originalUrl = '';
let adjustmentUrl = '';

async function settlement(page: Page, suite: Suite) {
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
async function confirmAction(main: Locator, button: string, reason?: string) {
  await main.getByRole('button', { name: button, exact: true }).click();
  if (reason) await main.getByRole('textbox', { name: '原因' }).fill(reason);
  await main
    .getByRole('checkbox', { name: '我已核对此单据并确认继续。' })
    .check();
  await main.getByRole('button', { name: '确认', exact: true }).click();
}

test.beforeAll(async ({ suite }) => {
  worker = `Adjust Worker ${suite.runId}`;
  financeSeed(suite, {
    people: [
      {
        fullName: worker,
        personnelCode: `ADJ-${suite.runId}`,
        employment: { startOn: '2026-09-01', endOn: '2026-09-30' },
      },
    ],
  });
});

test('setup: approved source payroll for September (as the original)', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const { main, nav } = await settlement(page, suite);
  await nav.getByRole('button', { name: '计薪政策' }).click();
  await pickPerson(main, worker);
  await main.getByRole('button', { name: '新建计薪政策' }).click();
  const form = main
    .getByRole('group')
    .filter({ has: page.getByRole('heading', { name: '新建计薪政策' }) });
  await form.getByRole('textbox', { name: '政策名称' }).fill('E2E adj monthly');
  await form.getByRole('textbox', { name: '生效日期' }).fill('2026-09-01');
  await form.getByRole('textbox', { name: '适用依据' }).fill('E2E synthetic');
  await form.getByRole('textbox', { name: /月薪金额/ }).fill('3000');
  await form
    .getByRole('checkbox', {
      name: '我已复核单位、费率、日期分配顺序和适用依据。',
    })
    .check();
  await form.getByRole('button', { name: '校验政策结构' }).click();
  await expect(main.getByText(/政策结构有效/)).toBeVisible();
  await form.getByRole('button', { name: '保存草稿' }).click();
  await main
    .getByRole('checkbox', { name: '我确认该政策适用于选定生效日期。' })
    .check();
  await main.getByRole('button', { name: '发布计薪政策' }).click();
  await expect(
    main.getByRole('heading', { name: /v1 · 已发布/ })
  ).toBeVisible();

  await nav.getByRole('button', { name: '建立来源工资' }).click();
  await pickPerson(main, worker);
  await main
    .getByRole('combobox', { name: '日期模板' })
    .selectOption({ label: '自定义起止' });
  await main
    .getByRole('textbox', { name: '实际结算开始日' })
    .fill('2026-09-01');
  await main
    .getByRole('textbox', { name: '实际结算结束日' })
    .fill('2026-09-30');
  await main.getByRole('textbox', { name: '工资归属月份' }).fill('2026-09');
  await main.getByRole('textbox', { name: '计划支付日期' }).fill('2026-10-07');
  await main.getByRole('checkbox', { name: /固定月津贴/ }).check();
  await main.getByRole('button', { name: '预览来源与金额' }).click();
  await expect(
    main.getByRole('heading', { name: '可建立草稿', level: 3 })
  ).toBeVisible();
  await main.getByRole('button', { name: '保存草稿' }).click();
  await expect(page).toHaveURL(/[?&]id=/);
  originalUrl = page.url();

  const fin = await as('finance');
  await gotoReady(fin, originalUrl, (p) =>
    p.getByRole('main').getByText(/草稿 · 尚未发布/)
  );
  const fmain = fin.getByRole('main');
  await confirmAction(fmain, '批准工资', 'Original checked');
  await expect(
    fmain.getByText('常规日期范围 · 已批准 · 尚未发布')
  ).toBeVisible();
});

test('admin creates an effective-dated rate correction draft', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const errors = trackPageErrors(page);
  await gotoReady(page, hrPath(suite, '/hr-payroll-adjustments'), (p) =>
    p
      .getByRole('main')
      .getByRole('navigation', { name: '工资更正' })
      .getByRole('button', { name: '更正记录' })
  );
  const main = page.getByRole('main');
  const nav = main.getByRole('navigation', { name: '工资更正' });
  await expect(main.getByText(/暂无符合筛选条件的更正/)).toBeVisible();
  await nav.getByRole('button', { name: '新建更正' }).click();
  await main.getByRole('textbox', { name: '搜索员工' }).fill(worker);
  const original = main.getByRole('heading', {
    name: `原工资 · ${worker} · ADJ-${suite.runId}`,
  });
  await expect(original).toBeVisible();
  await main.getByRole('button', { name: '选择原工资' }).click();
  await main.getByRole('textbox', { name: '入账月份' }).fill('2026-11');
  await main.getByRole('textbox', { name: '计划支付日期' }).fill('2026-11-30');
  await main.getByRole('button', { name: '添加此项目的费率更正' }).click();
  // The new rate applies only from 16 September (half of the month).
  await expect(main.getByRole('textbox', { name: '生效止日' })).toHaveValue(
    '2026-09-30'
  );
  await main.getByRole('textbox', { name: '生效起日' }).fill('2026-09-16');
  await main.getByRole('textbox', { name: '费率金额（SGD）' }).fill('3300');
  await main
    .getByRole('textbox', { name: '员工可见说明' })
    .fill('Rate raised from 16 Sep');
  await main
    .getByRole('textbox', { name: '管理端更正依据' })
    .fill('Signed rate letter');
  await main.getByRole('button', { name: '预览', exact: true }).click();

  await expect(main.getByRole('heading', { name: '重估预览' })).toBeVisible();
  await expect(main.getByText('核定增加 · $150.00').first()).toBeVisible();
  await expect(
    main.getByText('1 / 2 工资月份 × $3,300.00 / 1 工资月份 · 四舍五入到分')
  ).toBeVisible();
  const save = main.getByRole('button', { name: '保存草稿' });
  await expect(save).toBeDisabled();
  await main
    .getByRole('checkbox', { name: '我已核对本次更正，确认保存为待审批草稿。' })
    .check();
  await save.click();

  await expect(page).toHaveURL(/[?&]id=/);
  adjustmentUrl = page.url();
  await expect(
    main.getByRole('heading', { name: `${worker} · 费率重估`, level: 2 })
  ).toBeVisible();
  await expect(main.getByText('草稿 · 未发布')).toBeVisible();
  // The maker cannot approve their own correction.
  await expect(main.getByText(/创建人和受益人不能自审/)).toBeVisible();
  await expect(
    main.getByRole('button', { name: '批准', exact: true })
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('finance approves; frozen impact and current balance are shown apart', async ({
  as,
}) => {
  const page = await as('finance');
  await gotoReady(page, adjustmentUrl, (p) =>
    p.getByRole('main').getByText('草稿 · 未发布')
  );
  const main = page.getByRole('main');
  const frozen = main
    .getByRole('heading', { name: '本次更正的冻结影响' })
    .locator('xpath=..');
  const current = main
    .getByRole('heading', { name: '本原工资链的当前结算' })
    .locator('xpath=..');
  await expect(frozen).toContainText('核定增加 · $150.00');
  await expect(frozen).not.toContainText('最新净权益');
  await expect(current).not.toContainText('核定增加');
  // Before approval the chain's current entitlement is still the original.
  await expect(current).toContainText('最新净权益$3,000.00');

  await main.getByRole('button', { name: '批准', exact: true }).click();
  const reason = main.getByRole('textbox', { name: '原因' });
  if (await reason.count()) await reason.fill('Rate letter verified');
  await main
    .getByRole('checkbox', { name: '我已核对本操作及其影响。' })
    .check();
  await main.getByRole('button', { name: '确认', exact: true }).click();

  await expect(main.getByText(/已批准 · 未发布/)).toBeVisible();
  await expect(frozen).toContainText('核定增加 · $150.00');
  await expect(current).toContainText('最新净权益$3,150.00');
  await expect(current).toContainText('尚未支付义务$3,150.00');

  // The original payroll's frozen figures are untouched.
  await gotoReady(page, originalUrl, (p) =>
    p.getByRole('main').getByText('常规日期范围 · 已批准 · 尚未发布')
  );
  const original = page.getByRole('main');
  await expect(
    original.getByText('常规日期范围 · 已批准 · 尚未发布')
  ).toBeVisible();
  await expect(
    original.getByRole('definition').filter({ hasText: '$3,000.00' }).first()
  ).toBeVisible();
});

test('the correction is listed as approved', async ({ as, suite }) => {
  const page = await as('admin');
  await gotoReady(page, hrPath(suite, '/hr-payroll-adjustments'), (p) =>
    p
      .getByRole('main')
      .getByRole('navigation', { name: '工资更正' })
      .getByRole('button', { name: '更正记录' })
  );
  const main = page.getByRole('main');
  await main
    .getByRole('combobox', { name: '状态' })
    .selectOption({ label: '已批准' });
  await expect(main.getByText(worker).first()).toBeVisible();
  await main
    .getByRole('combobox', { name: '状态' })
    .selectOption({ label: '草稿' });
  await expect(main.getByText(/暂无符合筛选条件的更正/)).toBeVisible();
});

for (const role of ['caseworker', 'foreman'] as const)
  test(`${role} cannot open payroll corrections`, async ({ as, suite }) => {
    const page = await as(role);
    await gotoReady(page, hrPath(suite, '/hr-payroll-adjustments'), (p) =>
      p.getByRole('main').getByText('你当前无权访问此视图。')
    );
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: '工资更正', level: 1 })
    ).toBeVisible();
    await expect(
      main
        .getByRole('navigation', { name: '工资更正' })
        .getByRole('button', { name: '新建更正' })
    ).toHaveCount(0);
    await expect(main.getByText(worker)).toHaveCount(0);
  });
