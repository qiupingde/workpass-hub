// 工时上限与例外 (/zh/hr-work-limits): company policy with daily / weekly /
// monthly limits, a warn-mode overage on an HR timesheet, and a block-mode
// overage that goes through evaluation → exception request → approval by a
// second reviewer → the original requester executes the frozen operation.
import type { Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import { seedPeopleOnSite } from '../support/time-helpers';

test.describe.configure({ mode: 'serial' });

let people: { id: string; fullName: string }[] = [];
let siteName = '';
let policyName = '';
let exceptionUrl = '';

function limitsPath(suite: Suite, query: Record<string, string> = {}) {
  return hrPath(suite, '/hr-work-limits', query);
}

/** Opens /hr-work-limits; under parallel load the session or configuration
 * read occasionally fails (登录 link / 请求未完成), so reload rather than fail. */
async function openLimits(page: Page, url: string) {
  const ready = page.getByRole('main').getByText('公司时区:');
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(url);
    try {
      await expect(ready).toBeVisible({ timeout: 15_000 });
      return;
    } catch {}
  }
  await expect(ready).toBeVisible();
}

/** Opens the HR 工时管理 tab. Under parallel load the workspace read
 * occasionally fails (工作空间读取失败); reload rather than fail. */
async function openTimeTab(page: Page, suite: Suite) {
  const add = page.getByRole('main').getByRole('button', { name: '登记工时' });
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(hrPath(suite, '/hr', { tab: 'time' }));
    try {
      await expect(add).toBeVisible({ timeout: 15_000 });
      return;
    } catch {}
  }
  await expect(add).toBeVisible();
}

/** Opens the HR 登记工时 form and fills one timesheet (no start/end). */
async function enterTime(
  page: Page,
  suite: Suite,
  person: string,
  date: string,
  normalHours: string,
  otHours = '0'
) {
  await openTimeTab(page, suite);
  await page
    .getByRole('main')
    .getByRole('button', { name: '登记工时' })
    .click();
  const form = page.getByRole('dialog', { name: '登记工时' });
  await form.getByRole('combobox', { name: '人员' }).click();
  await form.getByRole('option', { name: person }).click();
  await form.getByRole('radio', { name: siteName }).check();
  await form.getByRole('textbox', { name: '出勤日期' }).fill(date);
  await form
    .getByRole('spinbutton', { name: '正常工时（小时）' })
    .fill(normalHours);
  await form
    .getByRole('spinbutton', { name: '加班工时（小时）' })
    .fill(otHours);
  return form;
}

test('HR configures and publishes daily / weekly / monthly limits', async ({
  as,
  suite,
}) => {
  const seeded = seedPeopleOnSite(suite, {
    prefix: `LIM ${suite.runId}`,
    count: 2,
    siteName: `LIM SITE ${suite.runId}`,
    employment: true,
  });
  people = seeded.people;
  siteName = seeded.site.name;
  policyName = `E2E 上限 ${suite.runId}`;

  const page = await as('hr');
  await openLimits(page, limitsPath(suite));
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '工时上限与例外', level: 1 })
  ).toBeVisible();
  await expect(main.getByText('尚未配置公司上限策略')).toBeVisible();

  await main.getByRole('button', { name: '公司策略' }).click();
  await main.getByRole('button', { name: '新建策略草稿' }).click();
  const editor = main.locator('form').filter({ hasText: '编辑草稿' });

  // Negative: a policy without rules is rejected client-side.
  await editor.getByRole('textbox', { name: '策略名称' }).fill(policyName);
  await editor
    .getByRole('combobox', { name: '检查阶段' })
    .selectOption({ label: '保存时' });
  await editor
    .getByRole('combobox', { name: '每周起始日' })
    .selectOption({ label: '星期一' });
  await editor.getByRole('button', { name: '保存草稿' }).click();
  await expect(
    editor.getByText(/请填写名称、检查阶段和周起始日/)
  ).toBeVisible();

  const rules: [string, string, string, string][] = [
    ['单日', '正常＋加班', '600', '阻止增加，需处理'],
    ['固定周', '正常＋加班', '900', '仅提示，可继续'],
    ['自然月', '仅加班', '3000', '仅提示，可继续'],
  ];
  for (const [i, [window, metric, minutes, mode]] of rules.entries()) {
    await editor.getByRole('button', { name: '添加规则' }).click();
    await editor
      .getByRole('combobox', { name: '累计窗口' })
      .nth(i)
      .selectOption({ label: window });
    await editor
      .getByRole('combobox', { name: '累计对象' })
      .nth(i)
      .selectOption({ label: metric });
    await editor
      .getByRole('spinbutton', { name: '上限（分钟）' })
      .nth(i)
      .fill(minutes);
    await editor
      .getByRole('combobox', { name: '超限处理' })
      .nth(i)
      .selectOption({ label: mode });
  }
  await editor.getByRole('button', { name: '保存草稿' }).click();
  await expect(main.getByText('草稿已保存，尚未生效。')).toBeVisible();

  const card = main.locator('article').filter({ hasText: policyName });
  await expect(card).toContainText('草稿');
  await expect(card).toContainText('保存时');
  await expect(card).toContainText('星期一');
  await expect(card).toContainText('单日');
  await expect(card).toContainText('固定周');
  await expect(card).toContainText('自然月');

  await card.getByRole('button', { name: '发布策略' }).click();
  const confirmBox = main
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: '发布策略', level: 3 }) })
    .last();
  const confirm = confirmBox.getByRole('button', { name: '确认' });
  await expect(confirm).toBeDisabled();
  await confirmBox.getByRole('checkbox').check();
  await confirm.click();
  await expect(main.getByText('策略已发布。')).toBeVisible();
  await expect(card).toContainText('当前生效版');

  await page.reload();
  await expect(
    page.getByRole('main').getByText(/累计以规范工时为准/)
  ).toBeVisible();
});

test('a timesheet over a warn-mode weekly limit saves with a warning', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const person = people[1]!.fullName;
  // 2026-11-02 is a Monday; 8 h + 8 h = 960 min > 900 weekly (warn).
  let form = await enterTime(page, suite, person, '2026-11-02', '8');
  await form.getByRole('button', { name: '保存记录' }).click();
  await expect(form).toBeHidden();
  form = await enterTime(page, suite, person, '2026-11-03', '8');
  await form.getByRole('button', { name: '保存记录' }).click();

  const warning = page.getByRole('dialog', {
    name: '操作已执行，但累计工时超限',
  });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('固定周');
  await expect(warning).toContainText('2026-11-02');
  await expect(warning).toContainText('2026-11-08');
  await warning.getByRole('button', { name: 'Close' }).click();

  await openTimeTab(page, suite);
  await page
    .getByRole('main')
    .getByRole('textbox', { name: '搜索当前列表…' })
    .fill(person);
  await expect(
    page.getByRole('main').getByRole('row').filter({ hasText: '2026-11-03' })
  ).toBeVisible();
});

test('a block-mode daily overage needs an exception approved by someone else', async ({
  as,
  suite,
}) => {
  const hr = await as('hr');
  const person = people[0]!.fullName;
  // 11 h on one day exceeds the 600-minute daily block rule.
  const form = await enterTime(hr, suite, person, '2026-11-10', '11');
  await form.getByRole('button', { name: '保存记录' }).click();

  const gate = hr.getByRole('dialog', { name: '工时上限与例外' });
  await expect(gate).toBeVisible();
  await expect(gate).toContainText('保存工时草稿');
  await gate.getByRole('button', { name: '预览累计影响' }).click();
  await expect(gate.getByText('已阻止').first()).toBeVisible();
  await expect(gate).toContainText('单日');
  await gate.getByRole('button', { name: '创建评估记录' }).click();
  await expect(gate.getByText(/评估编号/)).toBeVisible();

  const reason = `E2E 赶工 ${suite.runId}`;
  await gate.getByRole('textbox', { name: '理由' }).fill(reason);
  await gate.getByRole('button', { name: '申请超限例外' }).click();
  await expect(
    gate.getByRole('heading', { name: '例外申请详情' })
  ).toBeVisible();
  await expect(gate.getByText('待他人审批')).toBeVisible();
  // The requester cannot approve their own exception.
  await expect(gate.getByRole('button', { name: '批准例外' })).toHaveCount(0);

  // Nothing was written while blocked.
  await openTimeTab(hr, suite);
  await hr
    .getByRole('main')
    .getByRole('textbox', { name: '搜索当前列表…' })
    .fill(person);
  await expect(hr.getByRole('main').getByText('共 0 条记录')).toBeVisible();
  await expect(
    hr.getByRole('main').getByRole('row').filter({ hasText: '2026-11-10' })
  ).toHaveCount(0);

  // Second reviewer (company admin) approves from the review queue.
  const admin = await as('admin');
  await openLimits(admin, limitsPath(suite));
  const main = admin.getByRole('main');
  await main.getByRole('button', { name: '例外申请与待办' }).click();
  await main
    .getByRole('combobox', { name: '查看范围' })
    .selectOption({ label: '我可审核的' });
  const item = main.locator('article').filter({ hasText: person });
  await expect(item).toContainText('待他人审批');
  await item.getByRole('button', { name: '查看例外申请' }).click();
  await expect(main.getByText(reason)).toBeVisible();
  await main.getByRole('button', { name: '批准例外' }).click();
  await main
    .getByRole('textbox', { name: '审核或撤回说明' })
    .fill('E2E 同意一次');
  await main.getByRole('button', { name: '确认' }).click();
  await expect(main.getByText('例外获批，待执行')).toBeVisible();
  await expect(
    main.getByText(/例外已获批，但原工时操作尚未执行/)
  ).toBeVisible();
  exceptionUrl = new URL(admin.url()).search;
  expect(exceptionUrl).toContain('exceptionId=');
  // The approver is not the requester, so cannot execute.
  await expect(
    main.getByRole('button', { name: '按批准内容执行原操作' })
  ).toHaveCount(0);

  // The original requester executes the frozen operation.
  await openLimits(hr, '/zh/hr-work-limits' + exceptionUrl);
  const hrMain = hr.getByRole('main');
  await hrMain.getByRole('button', { name: '按批准内容执行原操作' }).click();
  await hrMain.getByRole('button', { name: '确认' }).click();
  await expect(hrMain.getByText(/原操作已执行，例外已使用/)).toBeVisible();
  await hr.reload();
  await expect(hr.getByRole('main').getByText('已执行并使用')).toBeVisible();

  await openTimeTab(hr, suite);
  await hr
    .getByRole('main')
    .getByRole('textbox', { name: '搜索当前列表…' })
    .fill(person);
  const row = hr
    .getByRole('main')
    .getByRole('row')
    .filter({ hasText: '2026-11-10' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('11');

  // The row links to the person's aggregate usage for that timesheet.
  await row.getByRole('link', { name: '查看累计' }).click();
  await expect(hr).toHaveURL(/hr-work-limits\?.*timesheetId=/);
  const usage = hr.getByRole('main');
  const windows = usage
    .locator('section')
    .filter({ has: hr.getByRole('heading', { name: '查看累计' }) })
    .filter({ hasText: 'Asia/Singapore' });
  await expect(windows).toContainText('已配置');
  await expect(windows.getByText('单日').first()).toBeVisible();
  await expect(windows.getByText('固定周').first()).toBeVisible();
});
