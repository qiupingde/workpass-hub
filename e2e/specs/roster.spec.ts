// Scheduling & roster: shift versions (排班与工时模拟), roster plans
// (排班计划与团队) and automatic planning (自动排班与计划工时).
import type { Locator, Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import { seedPeopleOnSite } from '../support/time-helpers';

test.describe.configure({ mode: 'serial' });

// A fixed future month keeps dates independent of the day the suite runs.
const MONTH = '2027-03';
const MONDAY = '2027-03-01';

let people: { id: string; fullName: string; personnelCode: string }[] = [];
let siteName = '';
const shiftCode = (suite: Suite) => `NIGHT${suite.runId}`.replace(/-/g, '');
const shiftName = (suite: Suite) => `夜班 ${suite.runId}`;

function ensurePeople(suite: Suite) {
  if (people.length) return;
  // seedPeopleOnSite is not transactional: a busy DB can leave a partial
  // batch behind, so each retry uses fresh names / personnel codes.
  let lastError: unknown;
  for (const attempt of ['', 'b', 'c']) {
    const tag = `${suite.runId}${attempt}`;
    try {
      siteName = `排班工地 ${tag}`;
      people = seedPeopleOnSite(suite, {
        prefix: `ROSTER ${tag}`,
        count: 3,
        siteName,
        startOn: '2026-01-01',
        employment: true,
      }).people;
      return;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/**
 * Waits for `ready`. The e2e SQLite file is shared by parallel suites, so a
 * read can transiently fail with SQLITE_BUSY; the page then shows its own
 * error + 刷新 button, which is what a user would press.
 */
async function settle(page: Page, ready: Locator) {
  const main = page.getByRole('main');
  const busy = main.getByText('暂时无法完成此操作，请核对记录后重试。');
  // A busy session lookup renders the signed-out state; reload like a user.
  const signedOut = main.getByRole('link', { name: '登录', exact: true });
  for (let attempt = 0; attempt < 4; attempt++) {
    await expect(ready.or(busy).or(signedOut).first()).toBeVisible();
    // The signed-out link can flash before the session query settles.
    const isReady = await ready
      .first()
      .waitFor({ timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    if (isReady) return;
    if (await signedOut.isVisible()) await page.reload();
    else await main.getByRole('button', { name: '刷新' }).first().click();
  }
  await expect(ready.first()).toBeVisible();
}

/**
 * Opens 新增人员安排 until the version picker shows `ready`; the assignment
 * list read can transiently fail under parallel load (press 刷新 and retry).
 */
async function openAssignmentForm(page: Page, main: Locator, ready: Locator) {
  const busy = main.getByText('暂时无法完成此操作，请核对记录后重试。');
  const add = main.getByRole('button', { name: '新增人员安排' });
  for (let attempt = 0; attempt < 4; attempt++) {
    if (await add.isEnabled().catch(() => false)) await add.click();
    const shown = await ready
      .first()
      .waitFor({ timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) return;
    if (await busy.first().isVisible())
      await main
        .getByRole('button', { name: '刷新', exact: true })
        .first()
        .click();
  }
  await expect(ready.first()).toBeVisible();
}

/**
 * Clicks a write button and waits for `done`. If the shared DB was busy the
 * page shows a retryable error (or, for roster/planning, an unconfirmed
 * request with an idempotent "retry original" button); retry like a user.
 */
async function act(page: Page, button: Locator, done: Locator) {
  const main = page.getByRole('main');
  const busy = main.getByText('暂时无法完成此操作，请核对记录后重试。');
  const retry = main.getByRole('button', {
    name: /^(使用原请求核对|原样重试请求)$/,
  });
  const refresh = main.getByRole('button', { name: '刷新', exact: true });
  await button.click();
  for (let attempt = 0; attempt < 4; attempt++) {
    await expect(done.or(busy).or(retry).first()).toBeVisible({
      timeout: 60_000,
    });
    // A failed follow-up read can show the error although the write landed.
    const landed = await done
      .first()
      .waitFor({ timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (landed) return;
    if (await retry.first().isVisible()) await retry.first().click();
    else if ((await button.isVisible()) && (await button.isEnabled()))
      await button.click();
    else if (await refresh.first().isVisible()) await refresh.first().click();
    await expect(busy)
      .toBeHidden({ timeout: 5_000 })
      .catch(() => {});
  }
  await expect(done.first()).toBeVisible();
}

async function openScheduling(page: Page, suite: Suite) {
  await page.goto(hrPath(suite, '/hr-scheduling'));
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '排班与工时模拟', level: 1 })
  ).toBeVisible();
  await settle(page, main.getByRole('navigation', { name: '排班与工时模拟' }));
  return main;
}

function daySection(main: ReturnType<Page['getByRole']>, weekday: string) {
  return main
    .getByRole('heading', { name: weekday, exact: true })
    .locator('xpath=ancestor::section[1]');
}

const OFFSETS = '(?: (?:业务日当天|次日|后日（仅 00:00）))?';
/** Sets a MinuteInput (time + optional day offset select) by its label. */
async function setMinute(
  scope: ReturnType<Page['getByRole']>,
  label: string,
  time: string,
  offset?: '业务日当天' | '次日'
) {
  await scope
    .getByRole('textbox', { name: new RegExp(`^${label}${OFFSETS}$`) })
    .fill(time);
  if (offset)
    await scope
      .getByRole('combobox', { name: `${label} · 距业务日` })
      .selectOption({ label: offset });
}

async function schedulingTab(page: Page, name: string) {
  const main = page.getByRole('main');
  await main
    .getByRole('navigation', { name: '排班与工时模拟' })
    .getByRole('button', { name, exact: true })
    .click();
  return main;
}

test.describe('排班与工时模拟 /hr-scheduling', () => {
  test('rejects an overnight shift with a break outside the planned period', async ({
    as,
    suite,
  }) => {
    const page = await as('hr');
    await openScheduling(page, suite);
    const main = await schedulingTab(page, '班次版本');
    await main.getByRole('button', { name: '新建班次' }).click();
    await main.getByLabel('班次代码').fill(`BAD${suite.runId}`);
    await main.getByLabel('班次名称').fill(`坏班次 ${suite.runId}`);
    const monday = daySection(main, '周一');
    await setMinute(monday, '开始时间', '22:00');
    await setMinute(monday, '结束时间', '06:00', '次日');
    // The default 12:00–13:00 break is now outside 22:00 – next-day 06:00.
    await main.getByRole('button', { name: '保存草稿' }).click();
    await expect(main.getByRole('alert')).toContainText(
      '周一: 请检查起止、跨夜偏移及休息范围'
    );
    await main.getByRole('button', { name: '关闭编辑' }).click();
    await expect(main.getByRole('button', { name: '保存草稿' })).toHaveCount(0);
  });

  test('creates, publishes and revises a versioned overnight shift', async ({
    as,
    suite,
  }) => {
    const page = await as('hr');
    await openScheduling(page, suite);
    const main = await schedulingTab(page, '班次版本');
    await main.getByRole('button', { name: '新建班次' }).click();
    await main.getByLabel('班次代码').fill(shiftCode(suite));
    await main.getByLabel('班次名称').fill(shiftName(suite));
    await main.getByLabel('生效开始日期').fill(`${MONTH}-01`);
    const monday = daySection(main, '周一');
    await setMinute(monday, '开始时间', '22:00');
    await setMinute(monday, '结束时间', '06:00', '次日');
    // Break 02:00–03:00 next day inside the overnight period.
    await monday.getByRole('button', { name: '删除该段' }).click();
    await monday.getByRole('button', { name: '添加时段' }).click();
    await setMinute(monday, '开始时间 1', '02:00', '次日');
    await setMinute(monday, '结束时间 1', '03:00', '次日');
    await monday
      .getByRole('button', { name: '复制本日设置至周一至周五' })
      .click();
    // Saved drafts are listed under the draft filter.
    const draft = main
      .locator('article')
      .filter({ hasText: `${shiftName(suite)} · ${shiftCode(suite)}` });
    await act(
      page,
      main.getByRole('button', { name: '保存草稿' }),
      draft.filter({ hasText: 'v1 · 草稿' })
    );
    await expect(main.getByLabel('版本状态')).toHaveValue('draft');
    await expect(draft).toContainText('22:00 – 06:00 (距业务日 +1)');
    const v1 = main
      .locator('article')
      .filter({ hasText: shiftCode(suite) })
      .filter({ hasText: 'v1' });
    await act(
      page,
      draft.getByRole('button', { name: '发布此版本' }),
      v1.filter({ hasText: 'v1 · 已发布 · 当前发布版' })
    );
    await expect(main.getByLabel('版本状态')).toHaveValue('published');

    // Editing a published version creates a v2 draft; v1 stays published.
    await v1.getByRole('button', { name: '创建新版草稿' }).click();
    await expect(
      main.getByText('编辑已发布版本会创建同一班次的新草稿')
    ).toBeVisible();
    await expect(main.getByLabel('班次代码')).toBeDisabled();
    await main.getByLabel('迟到宽限（分钟）').fill('10');
    const v2 = main
      .locator('article')
      .filter({ hasText: shiftCode(suite) })
      .filter({ hasText: 'v2' });
    await act(
      page,
      main.getByRole('button', { name: '保存草稿' }),
      v2.filter({ hasText: 'v2 · 草稿' })
    );
    await act(
      page,
      v2.getByRole('button', { name: '发布此版本' }),
      v2.filter({ hasText: 'v2 · 已发布 · 当前发布版' })
    );
    await expect(main.getByLabel('版本状态')).toHaveValue('published');
    await expect(
      main
        .locator('article')
        .filter({ hasText: shiftCode(suite) })
        .filter({ hasText: 'v1 ·' })
    ).not.toContainText('当前发布版');
  });

  test('assigns the shift, simulates an overnight day and reopens the saved simulation', async ({
    as,
    suite,
  }) => {
    ensurePeople(suite);
    const worker = people[0]!;
    const page = await as('hr');
    await openScheduling(page, suite);
    let main = await schedulingTab(page, '人员安排');
    await main.getByLabel('月份').fill(MONTH);
    await main.getByLabel('搜索授权人员（姓名或编号）').fill(worker.fullName);
    await main
      .getByRole('button', {
        name: `${worker.fullName} · ${worker.personnelCode}`,
      })
      .click();
    const picker = main.getByRole('group', { name: '选择精确发布版本' });
    const v2 = picker.getByRole('button', {
      name: new RegExp(`${shiftCode(suite)} · v2`),
    });
    await openAssignmentForm(page, main, v2);
    await v2.click();
    await main.getByLabel('安排开始日期').fill(`${MONTH}-01`);
    await main.getByLabel('安排结束日期').fill(`${MONTH}-31`);
    const row = main.getByRole('row').filter({ hasText: worker.fullName });
    await act(
      page,
      main.getByRole('button', { name: '保存安排' }),
      row.filter({ hasText: shiftName(suite) })
    );
    await expect(row).toContainText('有效');

    // An overlapping second assignment for the same person is rejected.
    await openAssignmentForm(page, main, v2);
    await main
      .getByRole('group', { name: '选择精确发布版本' })
      .getByRole('button', { name: new RegExp(`${shiftCode(suite)} · v2`) })
      .click();
    await main.getByLabel('安排开始日期').fill(`${MONTH}-10`);
    await main.getByLabel('安排结束日期').fill(`${MONTH}-12`);
    await main.getByRole('button', { name: '保存安排' }).click();
    await expect(main.getByRole('alert').first()).toBeVisible();
    await main.getByRole('button', { name: '取消', exact: true }).click();
    await expect(
      main.getByRole('row').filter({ hasText: worker.fullName })
    ).toHaveCount(1);

    // Simulate the overnight Monday: worked 22:00 → next day 06:00.
    main = await schedulingTab(page, '计算模拟');
    await main.getByLabel('业务日期').fill(MONDAY);
    const observed = main.getByRole('group', { name: /模拟观察时段/ });
    await observed.getByRole('button', { name: '添加时段' }).click();
    await setMinute(observed, '开始时间 1', '22:00');
    await setMinute(observed, '结束时间 1', '06:00', '次日');
    await act(
      page,
      main.getByRole('button', { name: '计算并解释' }),
      main.getByText('可保存的模拟')
    );
    await act(
      page,
      main.getByRole('button', { name: '保存模拟快照' }),
      main.getByRole('button', { name: '模拟快照已保存' })
    );
    await expect(
      main.getByRole('button', { name: '模拟快照已保存' })
    ).toBeDisabled();

    // Reopen from history after a reload.
    await openScheduling(page, suite);
    main = await schedulingTab(page, '已保存模拟');
    await main.getByLabel('月份').fill(MONTH);
    await main.getByLabel('搜索授权人员（姓名或编号）').fill(worker.fullName);
    await main
      .getByRole('button', {
        name: `${worker.fullName} · ${worker.personnelCode}`,
      })
      .click();
    const snapshot = main
      .locator('article')
      .filter({ hasText: `${worker.fullName} · ${MONDAY}` });
    await expect(snapshot).toContainText(`模拟快照 · ${shiftName(suite)} · v2`);
    await snapshot.getByRole('button', { name: '查看解释' }).click();
    await expect(main.getByText('这是保存时的不可变模拟历史')).toBeVisible();
    await expect(main.getByText('保存时结果 · 只读').first()).toBeVisible();
  });
});

test.describe('排班计划与团队 /hr-roster', () => {
  async function openRoster(page: Page, suite: Suite) {
    await page.goto(hrPath(suite, '/hr-roster'));
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: '排班计划与团队', level: 1 })
    ).toBeVisible();
    await settle(page, main.getByRole('button', { name: '服务器计划' }));
    return main;
  }

  test('captures a person plan with the overnight shift, previews and publishes it', async ({
    as,
    suite,
  }) => {
    ensurePeople(suite);
    const planName = `三月夜班 ${suite.runId}`;
    const page = await as('hr');
    const main = await openRoster(page, suite);
    await main.getByRole('button', { name: '新建计划', exact: true }).click();
    await main.getByLabel('名称').fill(planName);
    await main.getByLabel('安排来源').selectOption({ label: '个人安排' });
    await main.getByLabel('开始日期', { exact: true }).fill(`${MONTH}-01`);
    await main.getByLabel('结束日期', { exact: true }).fill(`${MONTH}-07`);
    await main.getByLabel('搜索员工姓名或编号').fill(`ROSTER ${suite.runId}`);
    await main.getByRole('button', { name: '搜索', exact: true }).click();
    const capture = main.getByRole('button', { name: '固定名单并保存草稿' });
    for (const worker of people.slice(1)) {
      await main
        .getByRole('checkbox', {
          name: new RegExp(`${worker.fullName} · ${worker.personnelCode}`),
        })
        .check();
    }
    await expect(main.getByText('已选择人数: 2')).toBeVisible();
    // Without a published shift and a reason the draft cannot be captured.
    await expect(capture).toBeDisabled();
    await main
      .getByRole('button', { name: new RegExp(`${shiftName(suite)} · v2`) })
      .click();
    await main.getByLabel('原因').fill('E2E 三月夜班排班');
    await expect(capture).toBeEnabled();
    // The plan opens as an input draft; preview every person-day, then publish.
    await act(
      page,
      capture,
      main.getByRole('heading', { name: `${planName} · v1` })
    );
    await expect(main.getByText('固定人日').locator('..')).toContainText('14');
    await act(
      page,
      main.getByRole('button', { name: /^(开始完整预览|继续下一段预览)$/ }),
      main.getByText('可确认发布')
    );
    const publish = main.getByRole('button', { name: '发布整份计划' });
    await expect(publish).toBeDisabled();
    await main.getByRole('checkbox', { name: /我已核对完整影响/ }).check();
    await act(
      page,
      publish,
      main
        .locator('article')
        .filter({ hasText: `${planName} · v1` })
        .getByText('已发布', { exact: true })
    );

    // The published plan survives a reload and is listed as published.
    await page.reload();
    await settle(page, main.getByRole('heading', { name: `${planName} · v1` }));
    await expect(main.getByText('有效项目').locator('..')).toContainText('14');
    await main.getByRole('button', { name: '返回计划列表' }).click();
    await main.getByLabel('搜索', { exact: true }).fill(planName);
    await main.getByRole('button', { name: '搜索', exact: true }).click();
    await main.getByLabel('状态').selectOption({ label: '已发布' });
    await expect(main.getByText(planName)).toBeVisible();
  });

  test("the published overnight rule shows on the worker's day view", async ({
    as,
    suite,
  }) => {
    const worker = people[1]!;
    const page = await as('hr');
    const main = await openRoster(page, suite);
    await main.getByRole('button', { name: '日期与历史', exact: true }).click();
    await main.getByLabel('业务日期').fill(MONDAY);
    await main.getByLabel('搜索授权人员（姓名或编号）').fill(worker.fullName);
    await main
      .getByRole('button', {
        name: `${worker.fullName} · ${worker.personnelCode}`,
      })
      .click();
    await expect(
      main.getByRole('heading', { name: `${worker.fullName} · ${MONDAY}` })
    ).toBeVisible();
    await expect(
      main.getByText('工作日 · 22:00 – 06:00 (距业务日 +1)')
    ).toBeVisible();
    await expect(
      main.getByText('实际涉及日期: 2027-03-01 / 2027-03-02')
    ).toBeVisible();
    await expect(main.getByText('个人安排').first()).toBeVisible();
  });

  test('creates a team and adds a member with an effective period', async ({
    as,
    suite,
  }) => {
    const worker = people[2]!;
    const teamName = `夜班组 ${suite.runId}`;
    const page = await as('hr');
    const main = await openRoster(page, suite);
    await main.getByRole('button', { name: '团队与成员', exact: true }).click();
    await main.getByRole('button', { name: '新建团队' }).click();
    await main.getByLabel('编号').fill(`T${suite.runId}`);
    await main.getByLabel('名称', { exact: true }).fill(teamName);
    const team = main
      .locator('article')
      .filter({ hasText: `${teamName} · T${suite.runId}` });
    await act(
      page,
      main.getByRole('button', { name: '保存', exact: true }),
      team
    );
    await expect(team).toContainText('有效 · 有效成员数: 0');
    await team.getByRole('button', { name: '团队成员' }).click();
    await expect(
      main.getByRole('heading', { name: `${teamName} · 团队成员` })
    ).toBeVisible();
    await main.getByRole('button', { name: '添加成员有效期' }).click();
    const editor = main
      .getByRole('heading', { name: '添加成员有效期' })
      .locator('xpath=ancestor::form[1]');
    await editor.getByLabel('开始日期', { exact: true }).fill(`${MONTH}-01`);
    await editor.getByLabel('结束日期').fill(`${MONTH}-31`);
    await editor.getByLabel('搜索员工姓名或编号').fill(worker.fullName);
    await editor.getByRole('button', { name: '搜索', exact: true }).click();
    const save = editor.getByRole('button', { name: '保存', exact: true });
    // A member period needs a chosen person.
    await expect(save).toBeDisabled();
    await editor
      .getByRole('checkbox', { name: new RegExp(worker.fullName) })
      .check();
    await editor.getByLabel('原因').fill('E2E 加入夜班组');
    const member = main
      .locator('article')
      .filter({ hasText: `${worker.fullName} · ${worker.personnelCode}` });
    await act(page, save, member);
    await expect(member).toContainText(`${MONTH}-01–${MONTH}-31 · 有效`);
  });
});

test.describe('自动排班与计划工时 /hr-roster-planning', () => {
  const profileName = (suite: Suite) => `夜班规则 ${suite.runId}`;

  async function openPlanning(page: Page, suite: Suite, tab?: string) {
    await page.goto(hrPath(suite, '/hr-roster-planning'));
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: '自动排班与计划工时', level: 1 })
    ).toBeVisible();
    await settle(page, main.getByRole('navigation', { name: '自动排班导航' }));
    if (tab)
      await main
        .getByRole('navigation', { name: '自动排班导航' })
        .getByRole('button', { name: tab, exact: true })
        .click();
    return main;
  }
  const picker = (main: ReturnType<Page['getByRole']>, label: string) =>
    main
      .getByRole('heading', { name: label, exact: true })
      .locator('xpath=ancestor::section[1]');

  test('requires the week start before saving a constraint profile, then publishes it', async ({
    as,
    suite,
  }) => {
    const page = await as('hr');
    const main = await openPlanning(page, suite, '约束规则');
    await main.getByRole('button', { name: '新建约束规则' }).click();
    await main.getByLabel('名称').fill(profileName(suite));
    await main.getByLabel('最小班间休息').fill('480');
    await main.getByLabel('适用说明').fill('E2E 夜班最少休息 8 小时');
    await main.getByRole('button', { name: '保存草稿' }).click();
    // The week start is a required choice: the browser blocks the submit.
    const weekStart = main.getByLabel('每周起始日');
    expect(
      await weekStart.evaluate(
        (e: HTMLSelectElement) => e.validity.valueMissing
      )
    ).toBe(true);
    await expect(
      main.locator('article').filter({ hasText: profileName(suite) })
    ).toHaveCount(0);

    await weekStart.selectOption({ label: '星期一' });
    await main.getByLabel('每日计划净分钟上限').fill('600');
    const row = main
      .locator('article')
      .filter({ hasText: `${profileName(suite)} · v1` });
    await act(page, main.getByRole('button', { name: '保存草稿' }), row);
    await expect(row).toContainText('草稿');
    await row.getByRole('button', { name: '编辑', exact: true }).click();
    await act(
      page,
      main.getByRole('button', { name: '发布规则' }),
      row.filter({ hasText: '已发布' })
    );
    await expect(
      row.getByRole('button', { name: '复制为新草稿' })
    ).toBeVisible();
  });

  test('saves a demand, generates a feasible suggestion, reviews and publishes it', async ({
    as,
    suite,
  }) => {
    ensurePeople(suite);
    const runName = `自动夜班 ${suite.runId}`;
    const page = await as('hr');
    const main = await openPlanning(page, suite, '排班任务');
    await main.getByRole('button', { name: '新建排班任务' }).click();
    await main.getByLabel('名称', { exact: true }).fill(runName);
    await main.getByLabel('开始日期').fill(`${MONTH}-15`);
    await main.getByLabel('结束日期').fill(`${MONTH}-16`);
    const candidates = picker(main, '候选人员');
    await candidates.getByLabel('搜索人员').fill(`ROSTER ${suite.runId}`);
    await candidates.getByRole('button', { name: '搜索', exact: true }).click();
    for (const worker of people.slice(1))
      await candidates
        .getByRole('checkbox', { name: new RegExp(worker.fullName) })
        .check();
    await expect(candidates.getByText('已选人数: 2')).toBeVisible();
    await picker(main, '选择已发布的约束规则')
      .getByRole('button', { name: new RegExp(profileName(suite)) })
      .click();

    await main.getByRole('button', { name: '添加需求' }).click();
    await main.getByLabel('业务日期').fill(`${MONTH}-16`);
    await main.getByLabel('人数').fill('1');
    const sites = picker(main, '工地');
    await sites.getByLabel('搜索', { exact: true }).fill(siteName);
    await sites.getByRole('button', { name: '搜索', exact: true }).click();
    await sites.getByRole('button', { name: new RegExp(siteName) }).click();
    await picker(main, '班次')
      .getByRole('button', { name: new RegExp(`${shiftName(suite)} · v2`) })
      .click();
    await main.getByRole('button', { name: '保存这条需求' }).click();
    await expect(
      main.getByText('需求条数: 1/200 · 需求总名额: 1/1000')
    ).toBeVisible();
    await main.getByLabel('原因').fill('E2E 三月中旬夜班补位');
    // The run detail: generate → review → publish.
    const generate = main.getByRole('button', { name: '生成完整建议' });
    await act(page, main.getByRole('button', { name: '保存草稿' }), generate);
    await act(page, generate, main.getByText('完整可行建议'));
    await expect(main.getByText('建议新增名额').locator('..')).toContainText(
      '1'
    );
    const review = main.getByRole('button', { name: '确认已复核' });
    await expect(review).toBeDisabled();
    await main.getByLabel('复核或取消说明').fill('E2E 已核对建议');
    const publish = main.getByRole('button', { name: '发布排班' });
    await act(page, review, publish);
    await expect(publish).toBeDisabled();
    await main.getByRole('checkbox', { name: /我已检查完整建议/ }).check();
    await act(
      page,
      publish,
      main.getByRole('link', { name: '打开已发布排班计划' })
    );

    // The published run reopens from the list after a reload.
    const list = await openPlanning(page, suite, '排班任务');
    await list.getByLabel('状态').selectOption({ label: '已发布' });
    await expect(list.getByText(runName)).toBeVisible();
  });
});
