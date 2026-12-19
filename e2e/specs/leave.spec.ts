// /zh/hr-leave end to end: HR publishes a two-stage approval workflow and a
// policy allowing full day / half day / hourly leave, grants balances, two
// employees apply; a designated approver and HR approve in stages, the
// applicant cannot approve their own request, rejections carry a reason,
// pending requests can be withdrawn and approved leave is cancelled through
// a reviewed revocation. The team calendar never shows the reason.
//
// Not covered here (see the module's own drivers): roster-based leave,
// medical proof uploads, approver reassignment, payroll-locked dates.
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

let people: Record<string, CreatedPerson>;
const logins: Record<string, EmployeeLogin> = {};
const WORKFLOW = 'E2E 两级审批';
const ROUTE = 'E2E 主管加人事';
const STAGE1 = 'E2E 指定审批';
const STAGE2 = 'E2E 人事终审';
const POLICY = 'E2E 年假';
const OVERLAP_ERROR = '请假日期与已有待审批或已批准的申请重叠。';

// A Monday at least two weeks ahead; Mon–Tue full days, Wed half, Thu hours.
const monday = (() => {
  const d = new Date(Date.now() + 14 * 86400000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d;
})();
const day = (offset: number) =>
  new Date(monday.getTime() + offset * 86400000).toISOString().slice(0, 10);
const YEAR = day(0).slice(0, 4);
const MONTH = day(0).slice(0, 7);
const FULL_REASON = 'E2E 回乡探亲 secret-full';
const HOURLY_REASON = 'E2E 看牙医 secret-hourly';
const HALF_REASON = 'E2E 办证 secret-half';

async function setup(browser: Browser, suite: Suite) {
  if (people) return;
  people = createPeople(suite, [
    { key: 'a', fullName: `E2E Leave Applicant ${suite.runId}`, site: true },
    { key: 'b', fullName: `E2E Leave Approver ${suite.runId}`, site: true },
  ]);
  for (const key of ['a', 'b'])
    logins[key] = await provisionEmployee(browser, suite, people[key]);
}

async function employeePage(browser: Browser, key: 'a' | 'b') {
  const ctx = await employeeContext(browser, logins[key].storageState);
  return ctx.newPage();
}

async function openLeave(page: Page, suite: Suite, tab?: string) {
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr-leave'),
    // Not the h1: it also renders on the signed-out fallback.
    main.getByRole('navigation', { name: '假期管理' })
  );
  if (tab)
    await main
      .getByRole('navigation', { name: '假期管理' })
      .getByRole('button', { name: tab })
      .click();
  return main;
}

function requestForm(page: Page) {
  return page
    .getByRole('main')
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '申请请假' }) });
}

/** Preview, retrying when the shared server answers a transient error. */
async function preview(form: Locator) {
  const region = form.getByRole('region', { name: '审批路径' });
  for (let attempt = 0; ; attempt++) {
    await form.getByRole('button', { name: '预览时长和审批路径' }).click();
    try {
      await region.waitFor({ timeout: 8000 });
      return region;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

function card(page: Page, text: string) {
  return page.getByRole('main').locator('article').filter({ hasText: text });
}

async function balanceCard(page: Page, suite: Suite, person?: string) {
  const main = await openLeave(page, suite, '假期余额');
  await main.getByRole('spinbutton', { name: '年份' }).fill(YEAR);
  if (person)
    await selectContaining(
      main.getByRole('combobox', { name: '员工' }),
      person
    );
  return main
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: POLICY }) });
}

async function selectContaining(select: Locator, text: string) {
  const label = await select
    .locator('option', { hasText: text })
    .first()
    .textContent();
  await select.selectOption({ label: label!.trim() });
}

/** Term/definition value in a balance card, e.g. 可用余额 → "4,800 分钟". */
function amount(cardLocator: Locator, term: string) {
  return cardLocator
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${term}$`) })
    .locator('xpath=following-sibling::*[1]');
}

test('HR publishes a two-stage approval workflow', async ({
  as,
  browser,
  suite,
}) => {
  await setup(browser, suite);
  const page = await as('hr');
  const main = await openLeave(page, suite, '政策与流程');
  await expect(main.getByText(/暂无审批流程/)).toBeVisible();
  await main.getByRole('button', { name: '新建审批流程' }).click();
  const form = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建审批流程' }) });
  await form.getByRole('textbox', { name: '名称', exact: true }).fill(WORKFLOW);
  await form.getByRole('textbox', { name: '路径名称' }).fill(ROUTE);
  const steps = form.getByRole('listitem');
  await steps.nth(0).getByRole('textbox', { name: '节点名称' }).fill(STAGE1);
  await steps
    .nth(0)
    .getByRole('combobox', { name: '审批人来源' })
    .selectOption('指定审批人');
  // Designated approvers: the caseworker and employee B.
  await steps
    .nth(0)
    .getByRole('checkbox', { name: suite.actors.caseworker.name })
    .check();
  await steps
    .nth(0)
    .getByRole('checkbox', { name: new RegExp(people.b.fullName) })
    .check();
  await form.getByRole('button', { name: '添加审批节点' }).click();
  await steps.nth(1).getByRole('textbox', { name: '节点名称' }).fill(STAGE2);
  await expect(
    steps
      .nth(1)
      .getByRole('combobox', { name: '审批人来源' })
      .locator('option:checked')
  ).toHaveText('人事角色');

  // Dry-run the draft for employee A.
  const preview = main.getByRole('region', { name: '试算此流程' });
  await selectContaining(
    preview.getByRole('combobox', { name: '实际请假员工' }),
    people.a.fullName
  );
  await preview.getByLabel('请假开始日期').fill(day(0));
  await preview.getByLabel('请假结束日期').fill(day(0));
  await preview.getByRole('button', { name: '试算分支和审批人' }).click();
  await expect(
    preview.getByText('本次试算已找到匹配分支及可用审批人。')
  ).toBeVisible();
  await expect(preview).toContainText(`命中分支: 1 · ${ROUTE}`);
  await expect(preview).toContainText(`${STAGE1} · 或签：一人通过 · 当前节点`);
  await expect(preview).toContainText(
    `${STAGE2} · 或签：一人通过 · 等待前序节点`
  );

  await form.getByRole('button', { name: '保存草稿' }).click();
  const record = card(page, WORKFLOW);
  await expect(record).toContainText('v1 · 草稿');
  await record.getByRole('button', { name: '发布此版本' }).click();
  await expect(record).toContainText('v1 · 已发布 · 当前生效');
});

test('HR publishes a policy with full day, half day and hourly units', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openLeave(page, suite, '政策与流程');
  await main
    .getByRole('navigation', { name: '政策与流程' })
    .getByRole('button', { name: '假期政策' })
    .click();
  await expect(main).toContainText(`公司当前统一审批流程: ${WORKFLOW} · v1`);
  await main.getByRole('button', { name: '新建假期政策' }).click();
  const form = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建假期政策' }) });
  await form.getByRole('textbox', { name: '名称', exact: true }).fill(POLICY);
  // Invalid code (must start with a letter) is refused before saving.
  await form.getByRole('textbox', { name: '政策代码' }).fill('1-bad code');
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(card(page, POLICY)).toHaveCount(0);
  await form.getByRole('textbox', { name: '政策代码' }).fill('E2E_ANNUAL');
  await expect(
    form
      .getByRole('combobox', { name: /额度授予方式/ })
      .locator('option:checked')
  ).toHaveText('手动分配');
  await expect(form.getByRole('checkbox', { name: '整天' })).toBeChecked();
  await form.getByRole('checkbox', { name: '半天' }).check();
  await form.getByRole('checkbox', { name: '小时' }).check();
  await form.getByRole('button', { name: '保存草稿' }).click();
  const record = card(page, POLICY);
  await expect(record).toContainText('v1 · 草稿');
  await expect(record).toContainText('480 分钟 · 8 小时');
  await expect(record).toContainText('周一 · 周二 · 周三 · 周四 · 周五');
  await record.getByRole('button', { name: '发布此版本' }).click();
  await expect(record).toContainText('v1 · 已发布 · 当前生效');
});

test('HR grants opening balances that both employees can see', async ({
  as,
  browser,
  suite,
}) => {
  const page = await as('hr');
  for (const key of ['a', 'b'] as const) {
    const balance = await balanceCard(page, suite, people[key].fullName);
    await expect(balance).toContainText(`${people[key].fullName} · ${YEAR}`);
    await balance.getByText('调整额度', { exact: true }).click();
    const save = balance.getByRole('button', { name: '记录额度调整' });
    await expect(save).toBeDisabled();
    await balance.getByLabel('调整分钟数（负数表示扣减）').fill('4800');
    await balance.getByLabel('额度调整原因').fill(`E2E opening ${suite.runId}`);
    await save.click();
    await expect(amount(balance, '调整合计')).toHaveText('4,800 分钟');
    await expect(balance).toContainText('可用余额4,800 分钟10 天');
  }
  const emp = await employeePage(browser, 'a');
  const mine = await balanceCard(emp, suite);
  await expect(mine).toContainText('可用余额4,800 分钟10 天');
  // Employees only see their own balance, no person picker.
  await expect(
    emp.getByRole('main').getByRole('combobox', { name: '员工' })
  ).toHaveCount(0);
  await emp.context().close();
});

test('employee previews deducted minutes and approval route, then submits', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser, 'a');
  await openLeave(page, suite);
  const form = requestForm(page);
  await expect(
    form.getByRole('combobox', { name: '假期政策' }).locator('option:checked')
  ).toHaveText(`${POLICY} · v1`);
  await expect(
    form.getByRole('combobox', { name: '申请单位' }).locator('option')
  ).toHaveText(['整天', '半天', '小时']);
  await form.getByLabel('开始日期').fill(day(0));
  await form.getByLabel('结束日期').fill(day(1));
  await form.getByLabel('请假事由（必填）').fill(FULL_REASON);
  // Submitting requires a fresh preview.
  await expect(form.getByRole('button', { name: '提交审批' })).toBeDisabled();
  await preview(form);
  const route = form.getByRole('region', { name: '审批路径' });
  await expect(route).toContainText('计算后的申请时长: 960 分钟 · 16 小时');
  await expect(route).toContainText('可用余额: 4,800 分钟');
  await expect(route).toContainText(`命中分支: 1. ${ROUTE}`);
  await expect(route).toContainText(`${STAGE1} · 或签：一人通过 · 当前节点`);
  await expect(route).toContainText(`${people.b.fullName} · 待审批`);
  await expect(route).toContainText(`${suite.actors.caseworker.name} · 待审批`);
  await expect(route).toContainText(
    `${STAGE2} · 或签：一人通过 · 等待前序节点`
  );
  await expect(route).toContainText(`${suite.actors.hr.name} · 待审批`);
  // Changing the dates invalidates the preview.
  await form.getByLabel('结束日期').fill(day(0));
  await expect(form.getByRole('button', { name: '提交审批' })).toBeDisabled();
  await form.getByLabel('结束日期').fill(day(1));
  await preview(form);
  await form.getByRole('button', { name: '提交审批' }).click();

  const request = card(page, FULL_REASON);
  await expect(request).toContainText('待审批');
  await expect(request).toContainText(`${POLICY} · ${day(0)} → ${day(1)}`);
  await expect(request).toContainText('960 分钟 · 16 小时 · 整天');
  await expect(request).toContainText('当前审批阶段: 1 / 2');

  // The reservation is visible in the balance straight away.
  const balance = await balanceCard(page, suite);
  await expect(amount(balance, '待审批预占')).toHaveText('960 分钟');
  await expect(balance).toContainText('可用余额3,840 分钟');
  await page.context().close();
});

test('an overlapping request is refused', async ({ browser, suite }) => {
  const page = await employeePage(browser, 'a');
  await openLeave(page, suite);
  const form = requestForm(page);
  await form.getByLabel('开始日期').fill(day(1));
  await form.getByRole('combobox', { name: '申请单位' }).selectOption('半天');
  await form.getByLabel('请假事由（必填）').fill('E2E overlap');
  await preview(form);
  await expect(form.getByRole('region', { name: '审批路径' })).toContainText(
    '240 分钟'
  );
  // The preview does not check overlaps; the submission is refused.
  await form.getByRole('button', { name: '提交审批' }).click();
  await expect(page.getByText(OVERLAP_ERROR).first()).toBeVisible();
  await expect(card(page, 'E2E overlap')).toHaveCount(0);
  await page.context().close();
});

test('designated approver approves stage 1, then HR gives final approval', async ({
  as,
  browser,
  suite,
}) => {
  const cw = await as('caseworker');
  await openLeave(cw, suite);
  await cw.getByRole('main').getByRole('button', { name: '团队审批' }).click();
  let request = card(cw, FULL_REASON);
  await expect(request).toContainText('当前审批阶段: 1 / 2');
  // A review note is mandatory.
  await expect(request.getByRole('button', { name: '批准' })).toBeDisabled();
  await request.getByLabel('审批说明（必填）').fill('E2E stage 1 ok');
  await request.getByRole('button', { name: '批准' }).click();
  await expect(request).toContainText('当前审批阶段: 2 / 2');
  await expect(request.getByRole('button', { name: '批准' })).toHaveCount(0);
  await request.getByText('审批历史').click();
  await expect(request).toContainText(`${STAGE1} · 或签：一人通过 · 已完成`);
  await expect(request).toContainText(`${people.b.fullName} · 无需继续审批`);
  await expect(request).toContainText(
    `${suite.actors.caseworker.name} · 已批准`
  );

  const hr = await as('hr');
  await openLeave(hr, suite);
  await hr.getByRole('main').getByRole('button', { name: '团队审批' }).click();
  request = card(hr, FULL_REASON);
  await request.getByLabel('审批说明（必填）').fill('E2E final ok');
  await request.getByRole('button', { name: '批准' }).click();
  await expect(request).toContainText('已批准');

  const emp = await employeePage(browser, 'a');
  await openLeave(emp, suite);
  await expect(card(emp, FULL_REASON)).toContainText('已批准');
  const balance = await balanceCard(emp, suite);
  await expect(amount(balance, '已使用')).toHaveText('960 分钟');
  await expect(amount(balance, '待审批预占')).toHaveText('0 分钟');
  await expect(balance).toContainText('可用余额3,840 分钟');
  await emp.context().close();
});

test('an applicant cannot approve their own request', async ({
  browser,
  suite,
}) => {
  // Employee B is a named stage-1 approver: the route refuses B as applicant.
  const b = await employeePage(browser, 'b');
  await openLeave(b, suite);
  let form = requestForm(b);
  await form.getByLabel('开始日期').fill(day(3));
  await form.getByRole('combobox', { name: '申请单位' }).selectOption('小时');
  await form.getByLabel('请假事由（必填）').fill('E2E self route');
  const blocked = await preview(form);
  await expect(blocked.getByRole('alert')).toContainText(
    '明确指定的每位审批人都必须仍然有效，且不能是申请人本人。'
  );
  await expect(form.getByRole('button', { name: '提交审批' })).toBeDisabled();
  await b.context().close();

  // Employee A applies for 3 hours and cannot approve it either.
  const page = await employeePage(browser, 'a');
  await openLeave(page, suite);
  form = requestForm(page);
  await form.getByLabel('开始日期').fill(day(3));
  await form.getByRole('combobox', { name: '申请单位' }).selectOption('小时');
  await form.getByLabel('开始时间').fill('09:00');
  await form.getByRole('textbox', { name: /^结束时间/ }).fill('12:00');
  await form.getByLabel('请假事由（必填）').fill(HOURLY_REASON);
  await expect(await preview(form)).toContainText(
    '计算后的申请时长: 180 分钟 · 3 小时'
  );
  await form.getByRole('button', { name: '提交审批' }).click();
  const own = card(page, HOURLY_REASON);
  await expect(own).toContainText('待审批');
  await expect(own).toContainText('180 分钟 · 3 小时 · 小时');
  await expect(own.getByRole('button', { name: '批准' })).toHaveCount(0);
  await expect(own.getByLabel('审批说明（必填）')).toHaveCount(0);

  // The server refuses a crafted self-review as well.
  const result = await page.evaluate(
    async ({ companyId, reason }) => {
      const list = await (
        await fetch(`/api/hr/mobile/leave?companyId=${companyId}&scope=mine`)
      ).json();
      const row = list.data.items.find(
        (r: { reason: string }) => r.reason === reason
      );
      const res = await fetch('/api/hr/mobile/leave', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          companyId,
          action: 'review',
          data: {
            id: row.id,
            version: row.version,
            decision: 'approved',
            reason: 'self approve',
          },
        }),
      });
      return { status: res.status, body: await res.json() };
    },
    { companyId: suite.companyId, reason: HOURLY_REASON }
  );
  // A is not an approver on this route, so the generic refusal applies.
  expect(result.status).toBe(403);
  expect(result.body.message).toMatch(/不能审批本人|没有请假审批权限/);
  await page.context().close();
});

test('an approver rejects with a reason and the reservation is released', async ({
  as,
  browser,
  suite,
}) => {
  const cw = await as('caseworker');
  await openLeave(cw, suite);
  await cw.getByRole('main').getByRole('button', { name: '团队审批' }).click();
  const request = card(cw, HOURLY_REASON);
  await expect(request.getByRole('button', { name: '驳回' })).toBeDisabled();
  await request.getByLabel('审批说明（必填）').fill('E2E 项目赶工，请改期');
  await request.getByRole('button', { name: '驳回' }).click();
  await expect(request).toContainText('已驳回');

  const emp = await employeePage(browser, 'a');
  await openLeave(emp, suite);
  const own = card(emp, HOURLY_REASON);
  await expect(own).toContainText('已驳回');
  await own.getByText('审批历史').click();
  await expect(own).toContainText('E2E 项目赶工，请改期');
  const balance = await balanceCard(emp, suite);
  await expect(amount(balance, '待审批预占')).toHaveText('0 分钟');
  await expect(balance).toContainText('可用余额3,840 分钟');
  await emp.context().close();
});

test('an employee withdraws a pending half-day request', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser, 'a');
  await openLeave(page, suite);
  const form = requestForm(page);
  await form.getByLabel('开始日期').fill(day(2));
  await form.getByRole('combobox', { name: '申请单位' }).selectOption('半天');
  await expect(form.getByText('半天和小时申请仅限同一天。')).toBeVisible();
  await form.getByRole('combobox', { name: '半天时段' }).selectOption('下午');
  await form.getByLabel('请假事由（必填）').fill(HALF_REASON);
  await preview(form);
  await expect(form.getByRole('region', { name: '审批路径' })).toContainText(
    '计算后的申请时长: 240 分钟 · 4 小时'
  );
  await form.getByRole('button', { name: '提交审批' }).click();
  const request = card(page, HALF_REASON);
  await expect(request).toContainText('待审批');
  await expect(request).toContainText('240 分钟 · 4 小时 · 半天');

  await request.getByRole('button', { name: '撤回待审批申请' }).click();
  await page.getByRole('button', { name: '确认撤回' }).click();
  await expect(request).toContainText('已撤回');
  await expect(
    request.getByRole('button', { name: '撤回待审批申请' })
  ).toHaveCount(0);
  const balance = await balanceCard(page, suite);
  await expect(amount(balance, '待审批预占')).toHaveText('0 分钟');
  await expect(balance).toContainText('可用余额3,840 分钟');
  await page.context().close();
});

test('the team calendar shows colleagues’ leave without the reason', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser, 'b');
  const main = await openLeave(page, suite, '团队日历');
  await expect(
    main.getByText('日历仅显示假期日期、类型和状态，不展示申请事由。', {
      exact: false,
    })
  ).toBeVisible();
  await main.getByLabel('月份').fill(MONTH);
  await expect(
    main.getByRole('button', { name: `${day(0)} · 1 条假期记录` })
  ).toContainText(`${people.a.fullName} · 已批准`);
  await expect(main).toContainText(`${POLICY} · ${day(0)} → ${day(1)}`);
  await expect(main.getByText(/secret-/)).toHaveCount(0);
  await page.context().close();
});

test('approved leave is cancelled through a revocation reviewed by HR', async ({
  as,
  browser,
  suite,
}) => {
  const page = await employeePage(browser, 'a');
  await openLeave(page, suite);
  await card(page, FULL_REASON)
    .getByRole('link', { name: '申请撤销已批准假期' })
    .click();
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '申请撤销已批准假期' })
  ).toBeVisible();
  await expect(main).toContainText(`${day(0)} → ${day(1)}`);
  const submit = main.getByRole('button', { name: '申请撤销已批准假期' });
  await expect(submit).toBeDisabled();
  await main.getByLabel('操作理由').fill('E2E 行程取消');
  await submit.click();
  await expect(
    main.getByRole('heading', { name: `撤销申请 · ${people.a.fullName}` })
  ).toBeVisible();
  await expect(main).toContainText('状态待审核');
  await expect(main).toContainText('退还权益960 分钟');

  const hr = await as('hr');
  const hrMain = hr.getByRole('main');
  await gotoReady(
    hr,
    hrPath(suite, '/hr-leave-entitlements'),
    hrMain.getByRole('button', { name: '已批假撤销' })
  );
  await hrMain.getByRole('button', { name: '已批假撤销' }).click();
  await hrMain
    .locator('article')
    .filter({ hasText: people.a.fullName })
    .getByRole('button', { name: '查看撤销申请' })
    .click();
  await hrMain.getByLabel('操作理由').fill('E2E 同意撤销');
  await hrMain.getByRole('button', { name: '批准撤销并退额' }).click();
  await expect(hrMain).toContainText('状态已批准');

  await openLeave(page, suite);
  // A revoked request ends in the shared "cancelled" state (已撤回) and links
  // to its approved revocation.
  const revoked = card(page, FULL_REASON);
  await expect(revoked).toContainText('已撤回');
  await expect(
    revoked.getByRole('link', { name: '查看撤销申请 · 已批准' })
  ).toBeVisible();
  const balance = await balanceCard(page, suite);
  await expect(amount(balance, '已使用')).toHaveText('0 分钟');
  await expect(balance).toContainText('可用余额4,800 分钟');
  await page.context().close();
});

test('a workflow template copied in the Chinese UI gets Chinese names', async ({
  as,
  suite,
}) => {
  // Regression: the copied draft used to keep the catalog's English names.
  const page = await as('hr');
  const main = await openLeave(page, suite, '政策与流程');
  await main.getByRole('group').filter({ hasText: '从流程模板开始' }).click();
  await main
    .locator('article')
    .filter({ hasText: '简洁人事审批' })
    .getByRole('button', { name: '用作新草稿' })
    .click();
  const form = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建审批流程' }) });
  try {
    await expect(
      form.getByRole('textbox', { name: '名称', exact: true })
    ).toHaveValue('简洁人事审批');
    await expect(form).not.toContainText('HR approval');
  } finally {
    await form.getByRole('button', { name: '关闭编辑器' }).click();
  }
});
