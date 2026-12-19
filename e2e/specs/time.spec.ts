// 工时: HR timesheet entry/review (工时管理), the foreman mobile workbench and
// 批量工时 (/hr-time-batches). People, sites and assignments are seeded
// server-side; every timesheet action under test goes through the UI.
import type { Locator, Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import {
  clickUntil,
  openPage,
  saveDialog,
  seedOps,
  seedPeopleOnSite,
} from '../support/time-helpers';

test.describe.configure({ mode: 'serial' });

type Person = { id: string; fullName: string };
let hrWorker: Person;
let siteA = '';
let siteB = '';
let foremanWorker: Person;
let batchSite = '';
let batchPeople: Person[] = [];

const HR_DAY = '2026-11-10';
const FOREMAN_DAY = '2026-11-12';
const BATCH_DAY = '2026-11-13';

const errorToast = (page: Page) =>
  page.locator('[data-sonner-toast][data-type="error"]');

test.beforeAll(async ({ suite }) => {
  const tag = suite.runId;
  siteA = `TIME SITE A ${tag}`;
  siteB = `TIME SITE B ${tag}`;
  const foreman = suite.actors.foreman.id;
  const r = seedOps(suite, [
    {
      ref: 'a',
      action: 'site.save',
      data: { name: siteA, foremanUserId: foreman },
    },
    {
      ref: 'b',
      action: 'site.save',
      data: { name: siteB, foremanUserId: foreman },
    },
    {
      ref: 'w',
      action: 'person.save',
      data: {
        fullName: `TIME HR WORKER ${tag}`,
        personnelCode: `THW-${tag}`,
        status: 'active',
      },
    },
    {
      ref: 'f',
      action: 'person.save',
      data: {
        fullName: `TIME FOREMAN WORKER ${tag}`,
        personnelCode: `TFW-${tag}`,
        status: 'active',
      },
    },
    ...['a', 'b'].map((site) => ({
      action: 'assignment.save',
      data: {
        personId: '{{w.id}}',
        siteId: `{{${site}.id}}`,
        foremanUserId: foreman,
        startOn: '2026-11-01',
        endOn: '2026-11-30',
      },
    })),
    {
      action: 'assignment.save',
      data: {
        personId: '{{f.id}}',
        siteId: '{{a.id}}',
        foremanUserId: foreman,
        startOn: '2026-11-01',
        endOn: '2026-11-30',
      },
    },
  ]);
  hrWorker = r.w;
  foremanWorker = r.f;
  batchSite = `TIME BATCH SITE ${tag}`;
  batchPeople = seedPeopleOnSite(suite, {
    prefix: `TIME BATCH ${tag}`,
    count: 3,
    siteName: batchSite,
    startOn: '2026-11-01',
    endOn: '2026-11-30',
  }).people;
});

// ---------------------------------------------------------------------------
// HR 工时管理

async function openTime(page: Page, suite: Suite) {
  await openPage(
    page,
    hrPath(suite, '/hr', { tab: 'time' }),
    page.getByRole('main').getByRole('heading', { name: '工时管理', level: 2 })
  );
  await page
    .getByRole('main')
    .getByRole('textbox', { name: '搜索当前列表…' })
    .fill(hrWorker.fullName);
}

function timeRow(page: Page, ...texts: string[]) {
  let row = page.getByRole('main').getByRole('row');
  for (const text of texts) row = row.filter({ hasText: text });
  return row;
}

async function fillTime(
  dialog: Locator,
  v: {
    site: string;
    date: string;
    start: string;
    end: string;
    breakMin?: string;
    normal: string;
    ot?: string;
  }
) {
  await dialog
    .getByRole('radiogroup', { name: '工地' })
    .getByRole('radio', { name: v.site })
    .check();
  await dialog.getByRole('textbox', { name: '出勤日期' }).fill(v.date);
  await dialog.getByRole('textbox', { name: '开始时间（选填）' }).fill(v.start);
  if (v.end === '24:00')
    await dialog.getByRole('button', { name: '24:00 · 当日结束' }).click();
  else
    await dialog.getByRole('textbox', { name: '结束时间（选填）' }).fill(v.end);
  await dialog
    .getByRole('spinbutton', { name: '不计工时休息（分钟）' })
    .fill(v.breakMin ?? '0');
  await dialog
    .getByRole('spinbutton', { name: '正常工时（小时）' })
    .fill(v.normal);
  await dialog
    .getByRole('spinbutton', { name: '加班工时（小时）' })
    .fill(v.ot ?? '0');
}

async function newHrTime(page: Page) {
  await page
    .getByRole('main')
    .getByRole('button', { name: '登记工时' })
    .click();
  const dialog = page.getByRole('dialog', { name: '登记工时' });
  const person = dialog.getByRole('combobox', { name: '人员' });
  await person.fill(hrWorker.fullName);
  await dialog.getByRole('option', { name: hrWorker.fullName }).click();
  return dialog;
}

test('HR records two sites in one day, with overlap and minute checks', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openTime(page, suite);

  // Morning on site A: 08:00–12:00, 4 h normal.
  let dialog = await newHrTime(page);
  await fillTime(dialog, {
    site: siteA,
    date: HR_DAY,
    start: '08:00',
    end: '12:00',
    normal: '4',
  });
  await saveDialog(page, dialog);
  await expect(timeRow(page, siteA, HR_DAY)).toContainText('08:00 – 12:00');
  await expect(timeRow(page, siteA, HR_DAY)).toContainText('草稿');

  // Negative: 11:00–14:00 on site B overlaps the morning period.
  dialog = await newHrTime(page);
  await fillTime(dialog, {
    site: siteB,
    date: HR_DAY,
    start: '11:00',
    end: '14:00',
    normal: '3',
  });
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(
    errorToast(page).filter({
      hasText: '该人员存在重叠时段或重复的每日汇总，请核对已有工时记录。',
    })
  ).toBeVisible();
  await expect(dialog).toBeVisible();

  // Negative: 13:00–24:00 minus 60 break is 10 h, but only 8 h are entered.
  await fillTime(dialog, {
    site: siteB,
    date: HR_DAY,
    start: '13:00',
    end: '24:00',
    breakMin: '60',
    normal: '8',
  });
  await expect(dialog.getByText('已选择当日结束时间 24:00')).toBeVisible();
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(
    errorToast(page).filter({
      hasText: '普通工时与加班分钟之和须等于起止时长减去休息分钟。',
    })
  ).toBeVisible();
  await expect(dialog).toBeVisible();

  // Fixed: 8 h normal + 2 h OT = 13:00–24:00 less a 60-minute break.
  await dialog.getByRole('spinbutton', { name: '加班工时（小时）' }).fill('2');
  await saveDialog(page, dialog);
  const evening = timeRow(page, siteB, HR_DAY);
  await expect(evening).toContainText('13:00 – 24:00');
  await expect(evening.getByRole('cell').nth(2)).toHaveText('8');
  await expect(evening.getByRole('cell').nth(3)).toHaveText('2');
  await expect(timeRow(page, HR_DAY)).toHaveCount(2);
});

test('HR submits and approves one period, rejects then voids the other', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openTime(page, suite);
  const morning = timeRow(page, siteA, HR_DAY);
  const evening = timeRow(page, siteB, HR_DAY);

  await clickUntil(
    page,
    morning.getByRole('button', { name: '提交', exact: true }),
    morning.getByText('已提交', { exact: true })
  );
  await clickUntil(
    page,
    morning.getByRole('button', { name: '审核通过' }),
    morning.getByText('已审核', { exact: true })
  );
  // Approved records are locked: no edit / submit / approve any more.
  await expect(morning.getByRole('button', { name: '编辑' })).toHaveCount(0);
  await expect(morning.getByRole('button', { name: '审核通过' })).toHaveCount(
    0
  );

  await clickUntil(
    page,
    evening.getByRole('button', { name: '提交', exact: true }),
    evening.getByText('已提交', { exact: true })
  );
  await evening.getByRole('button', { name: '退回', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '退回工时记录' });
  // The reason is required.
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('textbox', { name: '原因 / 说明' })
    .fill('E2E 休息时间有误');
  await saveDialog(page, dialog);
  await expect(evening).toContainText('拒绝 / 退回');
  await expect(evening).toContainText('E2E 休息时间有误');
  // A rejected record must be edited before it can be resubmitted.
  await expect(
    evening.getByRole('button', { name: '提交', exact: true })
  ).toBeDisabled();

  await evening.getByRole('button', { name: '作废' }).click();
  dialog = page.getByRole('dialog', { name: '作废工时记录' });
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('textbox', { name: '原因 / 说明' })
    .fill('E2E 重复登记作废');
  await saveDialog(page, dialog);
  await expect(evening).toContainText('已作废');
  await expect(evening.getByRole('button', { name: '作废' })).toHaveCount(0);

  // Status filters reflect the outcome after a reload.
  await openTime(page, suite);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '已审核', exact: true }).click();
  await expect(timeRow(page, HR_DAY)).toHaveCount(1);
  await expect(timeRow(page, HR_DAY)).toContainText(siteA);
  await main.getByRole('button', { name: '已作废', exact: true }).click();
  await expect(timeRow(page, HR_DAY)).toHaveCount(1);
  await expect(timeRow(page, HR_DAY)).toContainText(siteB);
});

// ---------------------------------------------------------------------------
// Foreman mobile workbench

test('foreman records hours on mobile, HR approves, foreman edit locks', async ({
  as,
  suite,
}) => {
  const foreman = await as('foreman');
  await foreman.setViewportSize({ width: 390, height: 844 });
  const main = foreman.getByRole('main');
  await openPage(
    foreman,
    hrPath(suite),
    main.getByRole('heading', { name: '今天的工时', level: 1 })
  );
  await main.getByRole('textbox', { name: '出勤日期' }).fill(FOREMAN_DAY);
  await main
    .getByRole('radiogroup', { name: '工地' })
    .getByRole('radio', { name: '我的全部工地' })
    .check();
  await main
    .getByRole('textbox', { name: '搜索工人姓名、人员编号或工地' })
    .fill(`TFW-${suite.runId}`);
  const card = main
    .getByRole('article')
    .filter({ hasText: foremanWorker.fullName });
  await expect(card).toHaveCount(1);
  await expect(main.getByRole('article')).toHaveCount(1);
  await expect(card).toContainText('这位工人今天还没有工时记录。');

  await card.getByRole('button', { name: '记工时' }).click();
  const dialog = foreman.getByRole('dialog', { name: '登记工时' });
  await expect(dialog.getByRole('textbox', { name: '出勤日期' })).toHaveValue(
    FOREMAN_DAY
  );
  await fillTime(dialog, {
    site: siteA,
    date: FOREMAN_DAY,
    start: '07:30',
    end: '17:30',
    breakMin: '60',
    normal: '8',
    ot: '1',
  });
  await saveDialog(foreman, dialog);
  await expect(card).toContainText('07:30');
  await expect(card.getByRole('button', { name: '编辑' })).toBeVisible();

  await clickUntil(
    foreman,
    card.getByRole('button', { name: '提交审核' }),
    card.getByText('已提交', { exact: true })
  );
  // The workbench fits a phone: no horizontal scroll.
  const width = await foreman.evaluate(() => ({
    inner: innerWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.inner);

  // HR approves the submitted record.
  const hr = await as('hr');
  await openPage(
    hr,
    hrPath(suite, '/hr', { tab: 'time' }),
    hr.getByRole('main').getByRole('heading', { name: '工时管理', level: 2 })
  );
  await hr
    .getByRole('main')
    .getByRole('textbox', { name: '搜索当前列表…' })
    .fill(foremanWorker.fullName);
  const row = timeRow(hr, foremanWorker.fullName, FOREMAN_DAY);
  await expect(row).toContainText('07:30 – 17:30');
  await expect(row).toContainText('已提交');
  await clickUntil(
    hr,
    row.getByRole('button', { name: '审核通过' }),
    row.getByText('已审核', { exact: true })
  );

  // Back on the phone the record is approved and can no longer be edited.
  await openPage(
    foreman,
    hrPath(suite),
    main.getByRole('heading', { name: '今天的工时', level: 1 })
  );
  await main.getByRole('textbox', { name: '出勤日期' }).fill(FOREMAN_DAY);
  await main
    .getByRole('radiogroup', { name: '工地' })
    .getByRole('radio', { name: siteA })
    .check();
  await expect(card.getByText('已审核', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: '编辑' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: '提交审核' })).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// 批量工时

async function openBatches(page: Page, suite: Suite) {
  await openPage(
    page,
    `/zh/hr-time-batches?companyId=${suite.companyId}`,
    page.getByRole('main').getByRole('heading', { name: '服务器批次与草稿' })
  );
}

function batchItem(page: Page, person: Person) {
  return page
    .getByRole('main')
    .getByRole('article')
    .filter({ hasText: person.fullName });
}

function summary(page: Page, term: string) {
  return page
    .getByRole('main')
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${term}$`) })
    .locator('xpath=following-sibling::dd[1]');
}

let batchUrl = '';

test('批量工时: fixed roster, template, per-person exception and exclusion', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openBatches(page, suite);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '新建批次' }).click();
  await main.getByRole('textbox', { name: '工作日期' }).fill(BATCH_DAY);
  await main.getByRole('combobox', { name: '工地' }).selectOption({
    label: batchSite,
  });
  await main
    .getByRole('textbox', { name: '搜索姓名或人员编号' })
    .fill(`TIME BATCH ${suite.runId}`);
  await main.getByRole('button', { name: '搜索', exact: true }).click();
  await main.getByRole('button', { name: '选择全部匹配人员 (3)' }).click();
  await expect(
    main.getByRole('status').filter({ hasText: '已选人数' })
  ).toHaveText('已选人数 3 / 1000');
  // Unticking a person in all-matching mode excludes them from the roster.
  await main
    .getByRole('checkbox', { name: `选择 ${batchPeople[2]!.fullName}` })
    .uncheck();
  await expect(main.getByText('· 排除 1')).toBeVisible();
  await expect(
    main.getByRole('status').filter({ hasText: '已选人数' })
  ).toHaveText('已选人数 2 / 1000');

  await main
    .getByRole('checkbox', { name: '先保存空输入草稿，稍后填写模板' })
    .uncheck();
  await main.getByRole('textbox', { name: /^开始时间/ }).fill('08:00');
  await main.getByRole('textbox', { name: /^结束时间/ }).fill('17:00');
  await main.getByRole('spinbutton', { name: '休息分钟' }).fill('60');
  // Negative: minutes must be entered explicitly; blank is not 0.
  await main.getByRole('button', { name: '建立服务器输入草稿' }).click();
  await expect(
    main.getByText('请明确填写每个分钟字段的0至1440整数。空白不等于0分钟。')
  ).toBeVisible();
  await main.getByRole('spinbutton', { name: '正常工时分钟' }).fill('480');
  await main.getByRole('spinbutton', { name: '加班分钟' }).fill('0');
  await clickUntil(
    page,
    main.getByRole('button', { name: '建立服务器输入草稿' }),
    main.getByRole('heading', { name: `${batchSite} · ${BATCH_DAY}` })
  );
  await expect(page).toHaveURL(/batchId=/);
  batchUrl = page.url();
  await expect(summary(page, '已选人数')).toHaveText('2');
  await expect(summary(page, '已生成工时')).toHaveText('0');

  // Per-person exception for the second worker: leaves at 16:00, 420 min.
  const second = batchItem(page, batchPeople[1]!);
  await second.getByRole('button', { name: '编辑此人例外' }).click();
  await second.getByRole('checkbox', { name: '单独设置 · 结束时间' }).check();
  await second.getByRole('textbox', { name: /^结束时间/ }).fill('16:00');
  await second
    .getByRole('checkbox', { name: '单独设置 · 正常工时分钟' })
    .check();
  await second.getByRole('spinbutton', { name: '正常工时分钟' }).fill('420');
  await clickUntil(
    page,
    second.getByRole('button', { name: '保存逐人覆盖' }),
    second.getByRole('button', { name: '编辑此人例外' })
  );
  await expect(second).toContainText('16:00');
  await expect(second).toContainText('420');
  await expect(batchItem(page, batchPeople[0]!)).toContainText('17:00');
  await expect(batchItem(page, batchPeople[0]!)).toContainText('480');
});

test('批量工时: draft recovers after reload, preview, then save and submit units', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = page.getByRole('main');
  // Recovery: reopen the server draft by URL and from the batch list.
  await openPage(
    page,
    batchUrl,
    main.getByRole('heading', { name: `${batchSite} · ${BATCH_DAY}` })
  );
  await expect(batchItem(page, batchPeople[1]!)).toContainText('16:00');
  await main.getByRole('button', { name: '返回批次列表' }).click();
  const listed = main
    .locator('article, li, tr')
    .filter({ hasText: batchSite })
    .filter({ hasText: BATCH_DAY });
  await expect(listed.first()).toBeVisible();
  await listed.first().getByRole('button', { name: '打开与恢复' }).click();
  await expect(
    main.getByRole('heading', { name: `${batchSite} · ${BATCH_DAY}` })
  ).toBeVisible();

  // Units cannot run before the whole roster has been previewed.
  await expect(
    main.getByText('整批校验未完成，不能保存或提交单元。')
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: '生成此单元工时草稿' })
  ).toHaveCount(0);
  await clickUntil(
    page,
    main.getByRole('button', { name: '开始整批校验' }),
    main.getByRole('status').filter({ hasText: '全批校验完成' })
  );
  await expect(
    main.getByRole('status').filter({ hasText: '已校验 2 / 2' })
  ).toBeVisible();

  const unit = main.getByRole('article').filter({
    has: page.getByRole('heading', { name: '单元 1' }),
  });
  await clickUntil(
    page,
    unit.getByRole('button', { name: '生成此单元工时草稿' }),
    unit.getByRole('button', { name: '提交此单元审核' })
  );
  await expect(summary(page, '已生成工时')).toHaveText('2');
  await clickUntil(
    page,
    unit.getByRole('button', { name: '提交此单元审核' }),
    unit.getByText('已提交审核')
  );
  await expect(summary(page, '已提交')).toHaveText('2');

  // After a reload the server state is the same; nothing is created twice.
  await openPage(
    page,
    batchUrl,
    main.getByRole('heading', { name: `${batchSite} · ${BATCH_DAY}` })
  );
  await expect(summary(page, '已选人数')).toHaveText('2');
  await expect(summary(page, '排除')).toHaveText('0');
  await expect(summary(page, '已生成工时')).toHaveText('2');
  await expect(summary(page, '已提交')).toHaveText('2');
  await expect(summary(page, '错误')).toHaveText('0');
  await expect(main.getByText('全部已提交').first()).toBeVisible();

  // The generated timesheets are ordinary submitted records for HR review.
  await openPage(
    page,
    hrPath(suite, '/hr', { tab: 'time' }),
    main.getByRole('heading', { name: '工时管理', level: 2 })
  );
  await main
    .getByRole('textbox', { name: '搜索当前列表…' })
    .fill(`TIME BATCH ${suite.runId}`);
  await expect(timeRow(page, BATCH_DAY)).toHaveCount(2);
  await expect(timeRow(page, batchPeople[0]!.fullName)).toContainText(
    '08:00 – 17:00'
  );
  await expect(timeRow(page, batchPeople[1]!.fullName)).toContainText(
    '08:00 – 16:00'
  );
  await expect(timeRow(page, batchPeople[1]!.fullName)).toContainText('已提交');
  await expect(timeRow(page, batchPeople[2]!.fullName)).toHaveCount(0);
});
