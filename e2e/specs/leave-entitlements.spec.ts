// /zh/hr-leave-entitlements (funded policy, sourced grant batches, accounts,
// batch ledger, accrual posting, year-end carry-over) and
// /zh/hr-holiday-observances (company public holiday → per-person observed
// date with preview, confirmation and correction history).
//
// Not covered: legacy-ledger closing transfer (旧账关账转入), PH-work sources
// and mutually exclusive PH components, bulk grants, day-unit funding.
import type { Browser, Locator, Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import {
  createPeople,
  employeeContext,
  gotoReady,
  provisionEmployee,
  type CreatedPerson,
  type EmployeeLogin,
} from '../support/leave-helpers';

test.describe.configure({ mode: 'serial' });

const POLICY = 'E2E 调休权益';
const CODE = 'E2E_FUNDED';
let people: Record<string, CreatedPerson>;
let employee: EmployeeLogin;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date(Date.now() + 8 * 3600000); // SGT calendar date
const TODAY = iso(today);
const YEAR = today.getUTCFullYear();
// Accrual starts three whole months ago → exactly three completed periods.
const ACCRUAL_START = iso(new Date(Date.UTC(YEAR, today.getUTCMonth() - 3, 1)));
const GRANT_UNTIL = iso(new Date(today.getTime() + 120 * 86400000));
// Company public holiday: a Thursday at least 30 days ahead, moved to the
// following Monday and later corrected to Tuesday.
const HOLIDAY = (() => {
  const d = new Date(today.getTime() + 30 * 86400000);
  d.setUTCDate(d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7));
  return d;
})();
const shift = (days: number) =>
  iso(new Date(HOLIDAY.getTime() + days * 86400000));
const PH = shift(0);
const OBSERVED = shift(4);
const CORRECTED = shift(5);

async function setup(browser: Browser, suite: Suite) {
  if (people) return;
  people = createPeople(suite, [
    {
      key: 'c',
      fullName: `E2E Funded Worker ${suite.runId}`,
      employmentStartOn: `${YEAR - 2}-01-01`,
    },
    { key: 'd', fullName: `E2E Holiday Worker ${suite.runId}`, site: true },
  ]);
  employee = await provisionEmployee(browser, suite, people.d);
}

async function openEntitlements(page: Page, suite: Suite, tab?: string) {
  const main = page.getByRole('main');
  const nav = main.getByRole('navigation', { name: '休假权益与账户' });
  await gotoReady(page, hrPath(suite, '/hr-leave-entitlements'), nav);
  if (tab) await nav.getByRole('button', { name: tab }).click();
  return main;
}

async function pickPerson(main: Locator, name: string) {
  await main
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click();
  await expect(main.getByText(`已选员工: ${name}`).first()).toBeVisible();
}

async function openAccount(page: Page, suite: Suite) {
  const main = await openEntitlements(page, suite, '权益账户');
  await pickPerson(main, people.c.fullName);
  await main
    .locator('article')
    .filter({ hasText: POLICY })
    .getByRole('button', { name: '查看账户' })
    .click();
  await expect(
    main.getByRole('heading', { name: `${people.c.fullName} · ${POLICY}` })
  ).toBeVisible();
  return main;
}

function term(scope: Locator, name: string) {
  return scope
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .first()
    .locator('xpath=following-sibling::*[1]');
}

test('HR publishes a funded monthly-accrual policy with carry-over', async ({
  as,
  browser,
  suite,
}) => {
  await setup(browser, suite);
  const page = await as('hr');
  // Prerequisite: a published approval workflow (from the built-in template).
  const leaveMain = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr-leave', { view: 'configuration' }),
    leaveMain.getByRole('button', { name: '新建审批流程' })
  );
  await leaveMain
    .getByRole('group')
    .filter({ hasText: '从流程模板开始' })
    .click();
  await leaveMain
    .locator('article')
    .filter({ hasText: '简洁人事审批' })
    .getByRole('button', { name: '用作新草稿' })
    .click();
  const wf = leaveMain
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建审批流程' }) });
  await wf
    .getByRole('textbox', { name: '名称', exact: true })
    .fill('E2E 人事审批');
  await wf.getByRole('button', { name: '保存草稿' }).click();
  const record = leaveMain
    .locator('article')
    .filter({ hasText: 'E2E 人事审批' });
  await record.getByRole('button', { name: '发布此版本' }).click();
  await expect(record).toContainText('已发布 · 当前生效');

  const main = await openEntitlements(page, suite, '政策配置');
  await main.getByRole('button', { name: '新建假期政策' }).click();
  const form = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建假期政策' }) });
  await form.getByRole('textbox', { name: '名称', exact: true }).fill(POLICY);
  await form.getByRole('textbox', { name: '政策代码' }).fill(CODE);
  await form
    .getByRole('combobox', { name: /额度授予方式/ })
    .selectOption('按月累计');
  await form
    .getByRole('checkbox', { name: '使用按来源和有效期管理的权益批次' })
    .check();
  await form.getByLabel('自动授额起始日').fill(ACCRUAL_START);
  await form.getByLabel('每个完整合格期间的授额').fill('480');
  await form.getByLabel('适用范围与依据').fill('E2E 全体员工');
  await form.getByRole('checkbox', { name: '启用年度结转' }).check();
  await form.getByLabel('年度结转比例（%）').fill('50');
  await form.getByLabel('结转后有效月数').fill('3');
  await form.getByLabel('最多结转代数').fill('1');
  await form.getByLabel('年度总上限').fill('2400');

  // The benefit election group is required (native validation blocks save).
  await form.getByRole('button', { name: '保存草稿' }).click();
  const group = form.getByLabel('福利选择组');
  expect(
    await group.evaluate((el: HTMLInputElement) => el.validity.valueMissing)
  ).toBe(true);
  await expect(main.locator('article').filter({ hasText: CODE })).toHaveCount(
    0
  );

  await group.fill('E2E_GROUP');
  await form.getByRole('button', { name: '保存草稿' }).click();
  const policy = main.locator('article').filter({ hasText: CODE });
  await expect(policy).toContainText('v1 · 草稿');
  await expect(policy).toContainText('额度授予方式: 按月累计');
  await policy.getByRole('button', { name: '发布此版本' }).click();
  await expect(policy).toContainText('v1 · 已发布 · 当前生效');
});

test('HR previews and posts a sourced grant batch', async ({ as, suite }) => {
  const page = await as('hr');
  const main = await openEntitlements(page, suite, '按来源授额');
  await pickPerson(main, people.c.fullName);
  await main
    .getByRole('combobox', { name: '权益政策' })
    .selectOption({ label: `${POLICY} · v1 · 分钟` });
  await expect(main).toContainText(
    '权益单位: 分钟 · 手工授额来源: 人事明确核准'
  );
  await main.getByLabel('数量').fill('960');
  await main.getByLabel('生效日').fill(TODAY);
  await main.getByLabel('稳定来源参考编号').fill(`E2E-OT-${suite.runId}`);
  await main.getByLabel('本次授额适用依据').fill('E2E 加班补偿');
  await main.getByLabel('操作理由').fill('E2E grant');

  // An expiry before the start date is refused.
  await main.getByLabel('最后有效日（可留空）').fill(`${YEAR - 1}-01-01`);
  const preview = main.getByRole('button', { name: '预览影响' });
  if (await preview.isEnabled()) {
    await preview.click();
    await expect(
      main.getByRole('button', { name: '确认授额入账' })
    ).toHaveCount(0);
  }

  await main.getByLabel('最后有效日（可留空）').fill(GRANT_UNTIL);
  await preview.click();
  await expect(term(main, '数量')).toHaveText('960 分钟');
  await expect(term(main, '有效期')).toHaveText(`${TODAY} → ${GRANT_UNTIL}`);
  await expect(term(main, '来源')).toHaveText(`E2E-OT-${suite.runId}`);
  await main.getByRole('button', { name: '确认授额入账' }).click();
  await expect(main.getByRole('button', { name: '确认授额入账' })).toHaveCount(
    0
  );

  const account = await openAccount(page, suite);
  await expect(term(account, '今天已入账可用')).toHaveText('960 分钟');
  await expect(term(account, '已授予')).toHaveText('960 分钟');
  await expect(
    account.locator('article').filter({ hasText: `${TODAY} → ${GRANT_UNTIL}` })
  ).toContainText('今天已入账可用: 960 分钟');
});

test('accrual preview lists completed periods and posting is idempotent', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openEntitlements(page, suite, '应计授额');
  await pickPerson(main, people.c.fullName);
  await main
    .getByRole('combobox', { name: '权益政策' })
    .selectOption({ label: `${POLICY} · v1 · 分钟` });
  await main.getByRole('button', { name: '预览影响' }).click();
  await expect(main).toContainText(
    `${people.c.fullName} · ${TODAY} · 应入账尚未入账: 1,440 分钟`
  );
  await expect(
    main.getByRole('listitem').filter({ hasText: '480 分钟' })
  ).toHaveCount(3);
  await expect(
    main.getByRole('listitem').filter({ hasText: ACCRUAL_START.slice(0, 7) })
  ).toContainText('→ 无到期日');
  await main.getByRole('button', { name: '确认应计入账' }).click();
  // Posting lands on the account; a second preview finds nothing due.
  await expect(
    main.getByRole('heading', { name: `${people.c.fullName} · ${POLICY}` })
  ).toBeVisible();
  const again = await openEntitlements(page, suite, '应计授额');
  await pickPerson(again, people.c.fullName);
  await again
    .getByRole('combobox', { name: '权益政策' })
    .selectOption({ label: `${POLICY} · v1 · 分钟` });
  await again.getByRole('button', { name: '预览影响' }).click();
  await expect(again).toContainText('应入账尚未入账: 0 分钟');
  await expect(
    again.getByRole('button', { name: '确认应计入账' })
  ).toBeDisabled();

  const account = await openAccount(page, suite);
  await expect(term(account, '今天已入账可用')).toHaveText('2,400 分钟');
  await expect(term(account, '应入账尚未入账')).toHaveText('0 分钟');
  // 1 sourced batch + 3 automatic batches, and their ledger events.
  await expect(account.getByText('总计: 4 · 1/1')).toBeVisible();
  await expect(
    account.locator('article').filter({ hasText: '自动授额 · 有效记录' })
  ).toHaveCount(3);
  await account.getByRole('button', { name: '权益流水' }).click();
  await expect(
    account.locator('article').filter({ hasText: '自动授额 ·' })
  ).toHaveCount(3);
  await expect(
    account.locator('article').filter({ hasText: '已授予960 分钟' })
  ).toHaveCount(1);
});

test('year-end settlement carries over half of last year’s batch', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openEntitlements(page, suite, '按来源授额');
  await pickPerson(main, people.c.fullName);
  await main
    .getByRole('combobox', { name: '权益政策' })
    .selectOption({ label: `${POLICY} · v1 · 分钟` });
  await main.getByLabel('数量').fill('960');
  await main.getByLabel('生效日').fill(`${YEAR - 1}-06-01`);
  await main.getByLabel('最后有效日（可留空）').fill(`${YEAR - 1}-12-31`);
  await main.getByLabel('稳定来源参考编号').fill(`E2E-PY-${suite.runId}`);
  await main.getByLabel('本次授额适用依据').fill('E2E 去年权益');
  await main.getByLabel('操作理由').fill('E2E last year');
  await main.getByRole('button', { name: '预览影响' }).click();
  await main.getByRole('button', { name: '确认授额入账' }).click();
  await expect(main.getByRole('button', { name: '确认授额入账' })).toHaveCount(
    0
  );

  const account = await openAccount(page, suite);
  await account.getByRole('button', { name: '到期与结转' }).click();
  await account
    .getByRole('combobox', { name: '处理范围' })
    .selectOption({ label: `结算年度 ${YEAR - 1}` });
  await account.getByRole('button', { name: '预览影响' }).click();
  await expect(account).toContainText('结转数量: 480 分钟');
  await expect(account).toContainText(
    `结转批次有效期: ${YEAR}-01-01 → ${YEAR}-03-31`
  );
  const rules = account
    .locator('article')
    .filter({ hasText: `${YEAR - 1} · 未结算` });
  await expect(term(rules, '结转比例')).toHaveText('50%');
  await expect(term(rules, '年度总上限')).toHaveText('2,400 分钟');
  const confirm = account.getByRole('button', { name: '确认到期与结转处理' });
  await expect(confirm).toBeDisabled();
  await account.getByLabel('操作理由').fill('E2E 年度结算');
  await confirm.click();
  await expect(confirm).toHaveCount(0);

  const again = await openAccount(page, suite);
  await again.getByRole('button', { name: '年度结转记录' }).click();
  await expect(again.getByText('暂无记录')).toHaveCount(0);
  await expect(again.locator('article').first()).toContainText(`${YEAR - 1}`);
});

test('HR adds a company public holiday on the work calendar', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr-leave', {
      view: 'configuration',
      section: 'workCalendar',
    }),
    main.getByRole('heading', { name: '工作日历' })
  );
  await main.getByLabel('例外日期').fill(PH);
  await expect(
    main.getByRole('combobox', { name: '日期规则' }).locator('option:checked')
  ).toHaveText('非工作日');
  await main.getByRole('button', { name: '添加到日历草稿' }).click();
  await expect(main.getByRole('listitem').filter({ hasText: PH })).toHaveText(
    `${PH} · 非工作日`
  );
  await main.getByRole('button', { name: '保存工作日历' }).click();
  await page.reload();
  await expect(
    main.getByRole('listitem').filter({ hasText: PH })
  ).toBeVisible();
});

async function openObservances(page: Page, suite: Suite) {
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr-holiday-observances'),
    main.getByRole('navigation', { name: '个人公假日期' })
  );
  return main;
}

test('HR moves a person’s public holiday to another date after a preview', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openObservances(page, suite);
  await main.getByRole('button', { name: '新增个人公假日期' }).click();
  await main
    .getByRole('button', { name: people.d.fullName, exact: true })
    .click();
  await main.getByLabel('公司公假月份').fill(PH.slice(0, 7));
  const holiday = main.locator('article').filter({ hasText: PH });
  await expect(holiday).toContainText(`${PH} · 当前公司公假`);
  await holiday.getByRole('button', { name: '选择' }).click();
  await main.getByLabel('个人适用日').fill(OBSERVED);
  await main.getByLabel('适用依据（仅HR）').fill('E2E 宗教节日调换');
  await main.getByLabel('管理理由（仅HR）').fill('E2E 员工申请');
  await main.getByLabel('员工可见说明').fill('E2E 公假改到周一');
  await main.getByRole('button', { name: '保存草稿' }).click();

  const detail = main
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: people.d.fullName }) });
  await expect(term(detail, '状态')).toHaveText('草稿');
  await expect(term(detail, '公司原公假日')).toHaveText(PH);
  await expect(term(detail, '个人适用日')).toHaveText(OBSERVED);

  await detail.getByRole('button', { name: '预览日期影响' }).click();
  await expect(
    detail.getByRole('heading', { name: '生效前后对照' })
  ).toBeVisible();
  await expect(
    detail.getByRole('row', { name: new RegExp(`^${PH}`) })
  ).toContainText('该公假已移至个人适用日');
  await expect(
    detail.getByRole('row', { name: new RegExp(`^${OBSERVED}`) })
  ).toContainText('本人在此日适用原公假');
  const confirm = detail.getByRole('button', { name: '确认个人公假日期' });
  await expect(confirm).toBeDisabled();
  await detail.getByLabel('本次确认理由').fill('E2E 已核对');
  await detail
    .getByRole('checkbox', { name: '我已核对原日期、个人适用日期及关联影响。' })
    .check();
  await confirm.click();
  await expect(term(detail, '状态')).toHaveText('已确认');
  await expect(term(detail, '确认人')).toHaveText(suite.actors.hr.name);
});

test('a correction supersedes the confirmed date and keeps the history', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openObservances(page, suite);
  await main.getByLabel('月份').fill(PH.slice(0, 7));
  await main
    .getByRole('button', { name: people.d.fullName, exact: true })
    .click();
  await main
    .locator('article')
    .filter({ hasText: '已确认' })
    .getByRole('button', { name: '查看详情' })
    .click();
  await main.getByRole('button', { name: '更正个人公假日期' }).click();
  await expect(
    main.getByText(
      '更正会新建草稿；确认成功后才替代原记录。原记录及其历史保留。'
    )
  ).toBeVisible();
  await expect(main.getByLabel('个人适用日')).toHaveValue(OBSERVED);
  await main.getByLabel('个人适用日').fill(CORRECTED);
  await main.getByLabel('管理理由（仅HR）').fill('E2E 改为周二');
  await main.getByRole('button', { name: '保存草稿' }).click();
  const detail = main
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: people.d.fullName }) });
  await expect(term(detail, '个人适用日')).toHaveText(CORRECTED);
  await detail.getByRole('button', { name: '预览日期影响' }).click();
  await detail.getByLabel('本次确认理由').fill('E2E 更正核对');
  await detail
    .getByRole('checkbox', { name: '我已核对原日期、个人适用日期及关联影响。' })
    .check();
  await detail.getByRole('button', { name: '确认个人公假日期' }).click();
  await expect(term(detail, '状态')).toHaveText('已确认');

  // History: the original confirmation is kept as superseded.
  await openObservances(page, suite);
  await main.getByLabel('月份').fill(PH.slice(0, 7));
  await main.getByRole('combobox', { name: '状态' }).selectOption('已被替代');
  await main
    .getByRole('button', { name: people.d.fullName, exact: true })
    .click();
  const superseded = main
    .locator('article')
    .filter({ hasText: `${PH} → ${OBSERVED}` });
  await expect(superseded).toContainText('已被替代');
  await main.getByRole('combobox', { name: '状态' }).selectOption('已确认');
  await expect(
    main.locator('article').filter({ hasText: `${PH} → ${CORRECTED}` })
  ).toContainText('已确认');
});

test('the employee sees their observed date without HR-only notes', async ({
  browser,
  suite,
}) => {
  const ctx = await employeeContext(browser, employee.storageState);
  const page = await ctx.newPage();
  const main = await openObservances(page, suite);
  await expect(
    main.getByRole('button', { name: '新增个人公假日期' })
  ).toHaveCount(0);
  await main.getByLabel('月份').fill(PH.slice(0, 7));
  const row = main
    .locator('article')
    .filter({ hasText: `${PH} → ${CORRECTED}` });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '查看详情' }).click();
  await expect(main).toContainText('E2E 公假改到周一');
  await expect(main.getByText('适用依据（仅HR）')).toHaveCount(0);
  await expect(main.getByText('E2E 宗教节日调换')).toHaveCount(0);
  await expect(main.getByText(people.c.fullName)).toHaveCount(0);
  await ctx.close();
});
