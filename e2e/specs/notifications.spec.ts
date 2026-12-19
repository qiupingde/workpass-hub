// 通知中心 (bell in the HR banner / employee workspace): a leave submission
// creates an in-app 请假通知 for the approver of the current stage only;
// unread / important filters; opening the source marks it read and lands on
// the leave request; 我已知悉 acknowledges; the applicant is told about the
// decision. External sending is disabled in e2e (NOTIFY_SEND_MODE=disabled),
// so only the in-app inbox is checked.
//
// Not covered: channel binding (email / WhatsApp), company rules editing,
// delivery history contents, the notifications:run sweep.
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

const WORKFLOW = 'E2E 通知两级审批';
const POLICY = 'E2E 通知年假';
const REASON = 'E2E 通知测试 secret-notify';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date(Date.now() + 8 * 3600000); // SGT calendar date
// A Monday at least two weeks ahead.
const LEAVE_DAY = (() => {
  const d = new Date(today.getTime() + 14 * 86400000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return iso(d);
})();
const YEAR = LEAVE_DAY.slice(0, 4);
// Passport expiring in three days: an "important" 资料到期 reminder.
const EXPIRY = iso(new Date(today.getTime() + 3 * 86400000));

let people: Record<string, CreatedPerson>;
let employee: EmployeeLogin;

async function setup(browser: Browser, suite: Suite) {
  if (people) return;
  people = createPeople(suite, [
    { key: 'a', fullName: `E2E Notify Applicant ${suite.runId}`, site: true },
    {
      key: 'x',
      fullName: `E2E Expiring Passport ${suite.runId}`,
      passportExpiry: EXPIRY,
    },
  ]);
  employee = await provisionEmployee(browser, suite, people.a);
}

async function employeePage(browser: Browser) {
  const ctx = await employeeContext(browser, employee.storageState);
  return ctx.newPage();
}

async function openLeave(page: Page, suite: Suite, tab?: string) {
  const main = page.getByRole('main');
  const nav = main.getByRole('navigation', { name: '假期管理' });
  await gotoReady(page, hrPath(suite, '/hr-leave'), nav);
  if (tab) await nav.getByRole('button', { name: tab }).click();
  return main;
}

const card = (page: Page, text: string) =>
  page.getByRole('main').locator('article').filter({ hasText: text });

/** Open 通知中心 from the workspace (banner for staff, page for employees). */
async function openCentre(page: Page, suite: Suite, staff = true) {
  const scope = staff ? page.getByRole('banner') : page.getByRole('main');
  const bell = scope.getByRole('button', { name: '通知中心' });
  await gotoReady(page, hrPath(suite, '/hr'), bell);
  await bell.click();
  const dialog = page.getByRole('dialog', { name: '通知中心' });
  await expect(dialog).toBeVisible();
  // The centre materialises current reminders on open; refresh once more so
  // a just-submitted source is included regardless of timing.
  await dialog.getByRole('button', { name: '刷新提醒' }).click();
  await expect(dialog.getByRole('tab', { name: /^提醒/ })).toBeVisible();
  return dialog;
}

const item = (dialog: Locator, text: string) =>
  dialog.locator('article').filter({ hasText: text });

async function filter(dialog: Locator, name: '全部' | '未读' | '重要') {
  await dialog.getByRole('button', { name, exact: true }).click();
}

test('HR publishes a two-stage workflow, a policy and a balance', async ({
  as,
  browser,
  suite,
}) => {
  await setup(browser, suite);
  const page = await as('hr');
  let main = await openLeave(page, suite, '政策与流程');
  await main.getByRole('button', { name: '新建审批流程' }).click();
  const wf = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建审批流程' }) });
  await wf.getByRole('textbox', { name: '名称', exact: true }).fill(WORKFLOW);
  await wf.getByRole('textbox', { name: '路径名称' }).fill('E2E 通知路径');
  const steps = wf.getByRole('listitem');
  await steps
    .nth(0)
    .getByRole('textbox', { name: '节点名称' })
    .fill('E2E 主管');
  await steps
    .nth(0)
    .getByRole('combobox', { name: '审批人来源' })
    .selectOption('指定审批人');
  await steps
    .nth(0)
    .getByRole('checkbox', { name: suite.actors.caseworker.name })
    .check();
  await wf.getByRole('button', { name: '添加审批节点' }).click();
  await steps
    .nth(1)
    .getByRole('textbox', { name: '节点名称' })
    .fill('E2E 人事');
  await wf.getByRole('button', { name: '保存草稿' }).click();
  const record = card(page, WORKFLOW);
  await record.getByRole('button', { name: '发布此版本' }).click();
  await expect(record).toContainText('v1 · 已发布 · 当前生效');

  await main
    .getByRole('navigation', { name: '政策与流程' })
    .getByRole('button', { name: '假期政策' })
    .click();
  await main.getByRole('button', { name: '新建假期政策' }).click();
  const form = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '新建假期政策' }) });
  await form.getByRole('textbox', { name: '名称', exact: true }).fill(POLICY);
  await form.getByRole('textbox', { name: '政策代码' }).fill('E2E_NOTIFY');
  await form.getByRole('button', { name: '保存草稿' }).click();
  const policy = card(page, POLICY);
  await policy.getByRole('button', { name: '发布此版本' }).click();
  await expect(policy).toContainText('v1 · 已发布 · 当前生效');

  main = await openLeave(page, suite, '假期余额');
  await main.getByRole('spinbutton', { name: '年份' }).fill(YEAR);
  const select = main.getByRole('combobox', { name: '员工' });
  const label = await select
    .locator('option', { hasText: people.a.fullName })
    .first()
    .textContent();
  await select.selectOption({ label: label!.trim() });
  const balance = main
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: POLICY }) });
  await balance.getByText('调整额度', { exact: true }).click();
  await balance.getByLabel('调整分钟数（负数表示扣减）').fill('4800');
  await balance.getByLabel('额度调整原因').fill(`E2E opening ${suite.runId}`);
  await balance.getByRole('button', { name: '记录额度调整' }).click();
  await expect(balance).toContainText('可用余额4,800 分钟');
});

test('in-app only: external sending is reported as disabled', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const dialog = await openCentre(page, suite);
  await dialog.getByRole('tab', { name: '接收方式' }).click();
  await expect(dialog).toContainText('外部发送已关闭，站内提醒仍可使用。');
  await dialog.getByRole('tab', { name: /^提醒/ }).click();
  // Nothing about the applicant before the request exists.
  await expect(item(dialog, people.a.fullName)).toHaveCount(0);
});

test('a leave submission notifies the current-stage approver only', async ({
  as,
  browser,
  suite,
}) => {
  const emp = await employeePage(browser);
  await openLeave(emp, suite);
  const form = emp
    .getByRole('main')
    .locator('form')
    .filter({ has: emp.getByRole('heading', { name: '申请请假' }) });
  await form.getByLabel('开始日期').fill(LEAVE_DAY);
  await form.getByLabel('结束日期').fill(LEAVE_DAY);
  await form.getByLabel('请假事由（必填）').fill(REASON);
  const route = form.getByRole('region', { name: '审批路径' });
  for (let attempt = 0; ; attempt++) {
    await form.getByRole('button', { name: '预览时长和审批路径' }).click();
    try {
      await route.waitFor({ timeout: 8000 });
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
  await form.getByRole('button', { name: '提交审批' }).click();
  await expect(card(emp, REASON)).toContainText('当前审批阶段: 1 / 2');
  await emp.context().close();

  const cw = await as('caseworker');
  const dialog = await openCentre(cw, suite);
  const notice = item(dialog, people.a.fullName);
  await expect(notice).toHaveCount(1);
  await expect(notice.getByRole('heading', { name: '请假通知' })).toBeVisible();
  await expect(notice).toContainText(LEAVE_DAY);
  await expect(notice).toContainText('查看请假申请或审批结果。 · 待审批');
  await expect(notice.locator('[aria-label="未读"]')).toHaveCount(1);
  // Reminders never leak the leave reason.
  await expect(dialog).not.toContainText('secret-notify');

  // HR approves at stage 2, so nothing for HR yet.
  const hr = await as('hr');
  const hrDialog = await openCentre(hr, suite);
  await expect(item(hrDialog, people.a.fullName)).toHaveCount(0);
});

test('unread and important filters; opening the source marks it read', async ({
  as,
  suite,
}) => {
  const cw = await as('caseworker');
  let dialog = await openCentre(cw, suite);
  await filter(dialog, '未读');
  await expect(item(dialog, people.a.fullName)).toHaveCount(1);
  await filter(dialog, '重要');
  // A leave request is a normal-severity reminder.
  await expect(item(dialog, people.a.fullName)).toHaveCount(0);
  await filter(dialog, '全部');
  await item(dialog, people.a.fullName)
    .getByRole('button', { name: '查看来源' })
    .click();

  // Lands on the leave module, review scope, focused on the request.
  await expect(cw).toHaveURL(/\/zh\/hr-leave\?.*scope=review.*requestId=/);
  const request = card(cw, people.a.fullName).filter({
    has: cw.getByRole('button', { name: '批准' }),
  });
  await expect(request).toContainText('当前审批阶段: 1 / 2');

  dialog = await openCentre(cw, suite);
  await expect(
    item(dialog, people.a.fullName).locator('[aria-label="未读"]')
  ).toHaveCount(0);
  await filter(dialog, '未读');
  await expect(item(dialog, people.a.fullName)).toHaveCount(0);
});

test('after stage 1 the HR approver is notified; important filter and 我已知悉', async ({
  as,
  suite,
}) => {
  const cw = await as('caseworker');
  await openLeave(cw, suite);
  await cw.getByRole('main').getByRole('button', { name: '团队审批' }).click();
  const request = card(cw, REASON);
  await request.getByLabel('审批说明（必填）').fill('E2E stage 1 ok');
  await request.getByRole('button', { name: '批准' }).click();
  await expect(request).toContainText('当前审批阶段: 2 / 2');
  // The caseworker's reminder disappears once their stage is done.
  const cwDialog = await openCentre(cw, suite);
  await expect(item(cwDialog, people.a.fullName)).toHaveCount(0);

  const hr = await as('hr');
  const dialog = await openCentre(hr, suite);
  const leave = item(dialog, people.a.fullName);
  const expiry = item(dialog, people.x.fullName);
  await expect(leave).toContainText('请假通知');
  await expect(leave.locator('[aria-label="未读"]')).toHaveCount(1);
  await expect(expiry).toContainText('资料到期');
  await expect(expiry).toContainText(EXPIRY);
  await expect(expiry).toContainText('重要');

  await filter(dialog, '重要');
  await expect(expiry).toHaveCount(1);
  await expect(leave).toHaveCount(0);
  await filter(dialog, '未读');
  await expect(leave).toHaveCount(1);
  await expect(expiry).toHaveCount(1);
  await filter(dialog, '全部');

  // Acknowledging records awareness only; the item stays.
  await expiry.getByRole('button', { name: '我已知悉' }).click();
  await expect(expiry).toContainText('已知悉，业务仍需另行处理');
  await expect(expiry.getByRole('button', { name: '我已知悉' })).toHaveCount(0);

  // Search narrows the list by person.
  await dialog
    .getByRole('textbox', { name: '搜索人员或日期' })
    .fill('Expiring');
  await expect(expiry).toHaveCount(1);
  await expect(leave).toHaveCount(0);
});

test('HR approves from the notification; the applicant is notified', async ({
  as,
  browser,
  suite,
}) => {
  const hr = await as('hr');
  const dialog = await openCentre(hr, suite);
  await item(dialog, people.a.fullName)
    .getByRole('button', { name: '查看来源' })
    .click();
  await expect(hr).toHaveURL(/\/zh\/hr-leave\?.*requestId=/);
  const request = card(hr, REASON);
  await request.getByLabel('审批说明（必填）').fill('E2E final ok');
  await request.getByRole('button', { name: '批准' }).click();
  await expect(request).toContainText('已批准');
  const after = await openCentre(hr, suite);
  await expect(item(after, people.a.fullName)).toHaveCount(0);

  const emp = await employeePage(browser);
  const mine = await openCentre(emp, suite, false);
  const notice = item(mine, LEAVE_DAY);
  await expect(notice).toContainText('请假通知');
  await expect(notice).toContainText('· 已批准');
  await expect(notice.locator('[aria-label="未读"]')).toHaveCount(1);
  await notice.getByRole('button', { name: '查看来源' }).click();
  await expect(emp).toHaveURL(/\/zh\/hr-leave\?.*scope=mine.*requestId=/);
  await expect(card(emp, REASON)).toContainText('已批准');
  await emp.context().close();
});
