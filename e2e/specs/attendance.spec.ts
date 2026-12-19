// 考勤与补卡 (/zh/hr-attendance), HR/web side only. Real GPS and face capture
// are manual cases; raw device clock events are injected server-side through
// the attendance module (event.sync as a seeded employee account) so HR can
// review them here.
import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import { seedOps } from '../support/time-helpers';

test.describe.configure({ mode: 'serial' });

const sgDay = (daysAgo: number) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(Date.now() - daysAgo * 86400000);
// Day 1: a clean clock-in/out pair (补卡 + 替换). Day 2: duplicate clock-in (排除).
const day1 = sgDay(1);
const day2 = sgDay(2);
const at = (day: string, clock: string) =>
  Date.parse(`${day}T${clock}:00+08:00`);
/** UI calendar date, e.g. 2026年11月22日. */
const zhDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
const pdf = Buffer.from('%PDF-1.7\nE2E correction evidence.\n%%EOF\n');

type Fixture = {
  person: { id: string; fullName: string };
  site: { id: string; name: string };
  fenceSite: { id: string; name: string };
};
let fx: Fixture;

function seedAttendance(suite: Suite, attempt: number): Fixture {
  // Each attempt uses fresh names so a half-applied earlier try never matches.
  const tag = `ATT ${suite.runId}${attempt ? `-${attempt}` : ''}`;
  const employeeId = `e2e-${suite.runId}-attendance-employee-${attempt}`;
  const email = `${employeeId}@example.test`;
  // seedOps resolves `as` against the actors map; add the employee account.
  const ext = {
    ...suite,
    actors: { ...suite.actors, employee: { id: employeeId } as any },
  };
  const event = (
    session: string,
    kind: string,
    day: string,
    clock: string
  ) => ({
    clientEventId: randomUUID(),
    clientSessionId: session,
    expectedPersonId: '{{person.id}}',
    kind,
    siteId: '{{site.id}}',
    deviceCapturedAt: at(day, clock),
    device: { installationId: `e2e-${suite.runId}`, platform: 'android' },
    location: { status: 'not_requested' },
  });
  const s1 = randomUUID();
  const s2 = randomUUID();
  const r = seedOps(ext, [
    {
      ref: 'site',
      action: 'site.save',
      data: { name: `${tag} 工地`, foremanUserId: suite.actors.foreman.id },
    },
    {
      ref: 'fenceSite',
      action: 'site.save',
      data: {
        name: `${tag} 围栏工地`,
        address: '1 Marina Boulevard',
        latitude: 1.2834,
        longitude: 103.8607,
      },
    },
    {
      ref: 'person',
      action: 'person.save',
      data: {
        fullName: `${tag} 工人`,
        status: 'active',
        personnelCode: `ATT-${suite.runId}-${attempt}`,
      },
    },
    {
      action: 'assignment.save',
      data: {
        personId: '{{person.id}}',
        siteId: '{{site.id}}',
        foremanUserId: suite.actors.foreman.id,
        startOn: '2026-01-01',
        endOn: '2099-12-31',
      },
    },
    {
      action: 'employment.save',
      data: {
        personId: '{{person.id}}',
        employerName: suite.companyName,
        startOn: '2026-01-01',
        status: 'active',
      },
    },
    {
      call: 'insert',
      action: 'schema#user',
      data: {
        id: employeeId,
        email,
        name: `${tag} 员工账号`,
        emailVerified: true,
      },
    },
    {
      action: 'member.save',
      data: { email, role: 'employee', personId: '{{person.id}}' },
    },
    {
      as: 'employee' as any,
      call: 'attendance#attendanceCommand',
      action: 'event.sync',
      data: {
        events: [
          event(s1, 'clock_in', day1, '08:00'),
          event(s1, 'clock_out', day1, '17:00'),
        ],
      },
    },
    {
      as: 'employee' as any,
      call: 'attendance#attendanceCommand',
      action: 'event.sync',
      data: {
        events: [
          event(s2, 'clock_in', day2, '08:00'),
          event(s2, 'clock_in', day2, '08:05'),
          event(s2, 'clock_out', day2, '17:00'),
        ],
      },
    },
  ]);
  return { person: r.person, site: r.site, fenceSite: r.fenceSite };
}

const main = (page: Page) => page.getByRole('main');
const nav = (page: Page) =>
  main(page).getByRole('navigation', { name: '考勤与补卡' });

async function openAttendance(page: Page, suite: Suite) {
  await page.goto(hrPath(suite, '/hr-attendance'));
  await expect(
    main(page).getByRole('heading', { name: '考勤与补卡', level: 1 })
  ).toBeVisible();
  // Under heavy parallel load the session read can fail transiently and the
  // page falls back to a 登录 link; reload instead of failing on that flake.
  await expect(async () => {
    if (await main(page).getByRole('link', { name: '登录' }).isVisible())
      await page.reload();
    await expect(
      nav(page).getByRole('button', { name: '原始打卡' })
    ).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 30_000 });
}

async function tab(page: Page, name: string) {
  await nav(page).getByRole('button', { name, exact: true }).click();
}

/**
 * Waits for `target`; if a read failed transiently (shared SQLite under
 * parallel load) and the panel shows the generic error, presses the page-level
 * 刷新 and tries again.
 */
async function recover(page: Page, target: Locator) {
  await expect(async () => {
    const failed = main(page)
      .getByRole('alert')
      .filter({ hasText: '暂时无法完成此操作' });
    if (await failed.first().isVisible())
      await main(page).getByRole('button', { name: '刷新' }).first().click();
    await expect(target.first()).toBeAttached({ timeout: 4000 });
    await expect(failed).toHaveCount(0);
  }).toPass({ timeout: 40_000 });
}

/**
 * Clicks a write button and waits for `done`. If the server answered with the
 * generic transient failure (shared SQLite under parallel load), the user
 * retries the same request, as the UI keeps it for retry.
 */
async function act(page: Page, button: Locator, done: Locator) {
  await button.click();
  await expect(async () => {
    const failed = main(page)
      .getByRole('alert')
      .filter({ hasText: '暂时无法完成此操作' });
    if ((await failed.first().isVisible()) && (await button.isEnabled()))
      await button.click();
    await expect(done.first()).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 40_000 });
}

/** Month + person filters shared by 原始打卡 / 每日考勤 / 异常待处理. */
async function choosePerson(page: Page, day: string) {
  await main(page).getByLabel('月份').fill(day.slice(0, 7));
  await main(page).getByLabel('搜索员工').fill(fx.person.fullName);
  const select = main(page).getByRole('combobox', { name: /^员工/ });
  await recover(
    page,
    select.locator('option', { hasText: fx.person.fullName })
  );
  await expect(
    select.locator('option', { hasText: fx.person.fullName })
  ).toHaveCount(1);
  await select.selectOption(fx.person.id);
  await recover(page, main(page).getByRole('table'));
}

function dayRow(page: Page, day: string) {
  return main(page)
    .getByRole('row')
    .filter({
      has: page.getByRole('cell', { name: zhDate(day), exact: true }),
    });
}

async function openDay(page: Page, day: string) {
  await tab(page, '每日考勤');
  await choosePerson(page, day);
  await dayRow(page, day).getByRole('button', { name: '查看当天详情' }).click();
  await expect(
    main(page).getByRole('heading', { name: /当天考勤详情/ })
  ).toBeVisible();
  await recover(
    page,
    main(page).getByRole('row').filter({ hasText: fx.site.name })
  );
}

function correctionPanel(page: Page) {
  return main(page)
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: /申请补卡或更正 ·/ }) })
    .last();
}

async function submitCorrection(
  page: Page,
  form: Locator,
  reason: string,
  withAttachment: boolean
) {
  await form.getByLabel('申请原因').fill(reason);
  if (withAttachment) {
    await form.getByLabel('添加证明附件').setInputFiles({
      name: 'e2e-evidence.pdf',
      mimeType: 'application/pdf',
      buffer: pdf,
    });
    const upload = page.waitForResponse(
      (r) =>
        r.url().includes('/api/hr/attendance-files') &&
        r.request().method() === 'POST'
    );
    await form.getByRole('button', { name: '上传', exact: true }).click();
    expect((await upload).status()).toBe(200);
    await expect(form.getByText('e2e-evidence.pdf')).toBeVisible();
  }
  await act(
    page,
    form.getByRole('button', { name: '提交申请' }),
    main(page).getByRole('heading', { name: '补卡申请详情' })
  );
  await expect(main(page).getByText(reason)).toBeVisible();
  await expect(main(page).getByText('待审核', { exact: true })).toBeVisible();
}

/** Opens a pending correction of the fixture person from the review queue. */
async function openPendingCorrection(page: Page, suite: Suite) {
  await openAttendance(page, suite);
  await tab(page, '补卡申请');
  await expect(
    main(page).getByRole('combobox', { name: /^查看范围/ })
  ).toHaveValue('review');
  // Tests run serially, so at most one request of this person is pending.
  const row = main(page)
    .getByRole('row')
    .filter({ hasText: fx.person.fullName })
    .filter({ hasText: '待审核' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '详情' }).click();
  await expect(
    main(page).getByRole('heading', { name: '补卡申请详情' })
  ).toBeVisible();
}

test.beforeAll(async ({ suite }) => {
  // Several spec files share the e2e SQLite file. seedOps retries a whole op
  // list after SQLITE_BUSY, which can then trip over rows a half-applied try
  // already wrote (e.g. the personnel code), so retry with fresh names.
  for (let attempt = 0; ; attempt++) {
    try {
      fx = seedAttendance(suite, attempt);
      return;
    } catch (e) {
      if (attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 2000 + attempt * 1000));
    }
  }
});

test('HR sees raw clock events and event detail', async ({ as, suite }) => {
  const page = await as('hr');
  await openAttendance(page, suite);
  await tab(page, '原始打卡');
  await choosePerson(page, day1);
  const table = main(page).getByRole('table');
  // 5 events across day1 and day2, all from the offline device sync.
  await expect(
    table.getByRole('row').filter({ hasText: fx.site.name })
  ).toHaveCount(5);
  await expect(table.getByText('离线手工打卡').first()).toBeVisible();
  // Narrow to day1: one clock-in and one clock-out.
  await main(page).getByLabel('指定日期（可选）').fill(day1);
  await expect(
    table.getByRole('row').filter({ hasText: fx.site.name })
  ).toHaveCount(2);
  const clockIn = table.getByRole('row').filter({ hasText: '签到' });
  await expect(clockIn).toContainText('08:00:00');
  await clockIn.getByRole('button', { name: '查看原始事件' }).click();
  await expect(
    main(page).getByRole('heading', { name: '原始事件详情' })
  ).toBeVisible();
  await expect(
    main(page).getByRole('heading', { name: '原始证据' })
  ).toBeVisible();
  await expect(
    main(page).getByRole('heading', { name: '当前有效记录' })
  ).toBeVisible();
  await expect(main(page).getByText('未经修正').first()).toBeVisible();
  await expect(
    main(page).getByRole('button', { name: '申请补卡或更正' })
  ).toBeVisible();
});

test('HR views attendance days and day detail', async ({ as, suite }) => {
  const page = await as('hr');
  await openAttendance(page, suite);
  await tab(page, '每日考勤');
  await choosePerson(page, day1);
  await expect(dayRow(page, day1)).toContainText('可计算');
  // The duplicate clock-in leaves day2 waiting for review.
  if (day2.slice(0, 7) === day1.slice(0, 7))
    await expect(dayRow(page, day2)).toContainText('待复核');
  await openDay(page, day1);
  await expect(
    main(page).getByRole('definition').filter({ hasText: fx.person.fullName })
  ).toBeVisible();
  await expect(
    main(page).getByRole('heading', { name: '工作与休息时间段' })
  ).toBeVisible();
  const period = main(page)
    .getByRole('row')
    .filter({ hasText: fx.site.name })
    .first();
  await expect(period).toContainText('08:00:00');
  await expect(period).toContainText('17:00:00');
  await expect(period).toContainText('已结束');
});

test('HR requests 补卡 (add missing break) with an attachment; admin approves', async ({
  as,
  suite,
}) => {
  const hr = await as('hr');
  await openAttendance(hr, suite);
  await openDay(hr, day1);
  await main(hr).getByRole('button', { name: '申请补卡或更正' }).click();
  const form = correctionPanel(hr);
  await expect(form.getByText('原始打卡保持不变')).toBeVisible();
  for (const [kind, time] of [
    ['开始休息', '12:00'],
    ['结束休息', '13:00'],
  ] as const) {
    if (kind === '结束休息')
      await form.getByRole('button', { name: '添加更正项' }).click();
    await form
      .getByRole('combobox', { name: /^更正类型/ })
      .selectOption({ label: '补充缺失打卡' });
    const period = form.getByRole('combobox', { name: /^工作段/ });
    await expect(period.locator('option')).not.toHaveCount(2);
    // The existing day1 session (listed by its start time).
    await period.selectOption({
      label: (await period
        .locator('option', { hasText: '08:00:00' })
        .first()
        .textContent())!,
    });
    await form
      .getByRole('combobox', { name: /^动作/ })
      .selectOption({ label: kind });
    await form.getByLabel('申请时间').fill(`${day1}T${time}`);
    await expect(form.getByRole('combobox', { name: /^工地/ })).toHaveValue(
      fx.site.id
    );
    await form.getByRole('button', { name: '加入申请' }).click();
  }
  await expect(form.getByText('补充缺失打卡')).toHaveCount(2);
  const reason = `E2E 补卡 午休 ${suite.runId}`;
  await submitCorrection(hr, form, reason, true);
  // Requester cannot review their own request.
  await expect(main(hr).getByRole('button', { name: '批准' })).toHaveCount(0);

  const admin = await as('admin');
  await openPendingCorrection(admin, suite);
  await expect(main(admin).getByText(reason)).toBeVisible();
  await expect(main(admin).getByText('e2e-evidence.pdf')).toBeVisible();
  await expect(main(admin).getByText('补充缺失打卡')).toHaveCount(2);
  const approve = main(admin).getByRole('button', { name: '批准' });
  await expect(approve).toBeDisabled(); // review reason is required
  await main(admin).getByLabel('审核说明（必填）').fill('E2E 已核对附件');
  await act(admin, approve, main(admin).getByText('已批准', { exact: true }));
  await expect(
    main(admin).getByText('审核说明（必填）: E2E 已核对附件')
  ).toBeVisible();

  // Effective view: approved correction events now show next to the raw ones.
  await main(admin).getByRole('button', { name: '查看当天详情' }).click();
  const period = main(admin)
    .getByRole('row')
    .filter({ hasText: fx.site.name })
    .first();
  await recover(admin, period);
  await expect(period).toContainText('12:00:00');
  await expect(period).toContainText('13:00:00');
  await tab(admin, '原始打卡');
  await choosePerson(admin, day1);
  await main(admin).getByLabel('指定日期（可选）').fill(day1);
  await expect(
    main(admin).getByRole('table').getByText('已批准的人工更正')
  ).toHaveCount(2);
});

test('HR requests 替换 (replace clock-out); admin rejects with a reason', async ({
  as,
  suite,
}) => {
  const hr = await as('hr');
  await openAttendance(hr, suite);
  await openDay(hr, day1);
  await main(hr).getByRole('button', { name: '申请补卡或更正' }).click();
  const form = correctionPanel(hr);
  await form
    .getByRole('combobox', { name: /^更正类型/ })
    .selectOption({ label: '更正有效时间或动作' });
  const target = form.getByRole('combobox', { name: /^选择原始事件/ });
  await target.selectOption({
    label: (await target
      .locator('option', { hasText: /签退 · .*17:00:00/ })
      .first()
      .textContent())!,
  });
  await expect(form.getByLabel('申请时间')).toHaveValue(`${day1}T17:00`);
  await form.getByLabel('申请时间').fill(`${day1}T18:00`);
  await form.getByRole('button', { name: '加入申请' }).click();
  await expect(form.getByText('更正有效时间或动作')).toBeVisible();
  await expect(form.getByText(/申请值: 签退 · .*18:00:00/)).toBeVisible();
  // Reason is required before submission.
  await form.getByRole('button', { name: '提交申请' }).click();
  // The browser blocks the empty required reason; nothing is submitted.
  expect(
    await form
      .getByLabel('申请原因')
      .evaluate((e) => (e as HTMLTextAreaElement).validity.valueMissing)
  ).toBe(true);
  await expect(
    main(hr).getByRole('heading', { name: '补卡申请详情' })
  ).toHaveCount(0);
  const reason = `E2E 替换 签退 ${suite.runId}`;
  await submitCorrection(hr, form, reason, false);

  const admin = await as('admin');
  await openPendingCorrection(admin, suite);
  await expect(main(admin).getByText(reason)).toBeVisible();
  const reject = main(admin).getByRole('button', { name: '驳回' });
  await expect(reject).toBeDisabled();
  await main(admin).getByLabel('审核说明（必填）').fill('E2E 无加班证明');
  await act(admin, reject, main(admin).getByText('已驳回', { exact: true }));
  await expect(
    main(admin).getByText('审核说明（必填）: E2E 无加班证明')
  ).toBeVisible();

  // The rejected change never became effective: clock-out stays 17:00.
  await main(admin).getByRole('button', { name: '查看当天详情' }).click();
  const period = main(admin)
    .getByRole('row')
    .filter({ hasText: fx.site.name })
    .first();
  await recover(admin, period);
  await expect(period).toContainText('17:00:00');
  await expect(period).not.toContainText('18:00:00');

  // HR sees the outcome under 我的申请.
  await openAttendance(hr, suite);
  await tab(hr, '补卡申请');
  await main(hr)
    .getByRole('combobox', { name: /^查看范围/ })
    .selectOption('mine');
  await main(hr)
    .getByRole('combobox', { name: /^状态/ })
    .selectOption('rejected');
  await expect(
    main(hr).getByRole('row').filter({ hasText: fx.person.fullName })
  ).toHaveCount(1);
});

test('HR requests 排除 (exclude duplicate clock-in); admin approves and effective view excludes it', async ({
  as,
  suite,
}) => {
  const hr = await as('hr');
  await openAttendance(hr, suite);
  await openDay(hr, day2);
  await main(hr).getByRole('button', { name: '申请补卡或更正' }).click();
  const form = correctionPanel(hr);
  await form
    .getByRole('combobox', { name: /^更正类型/ })
    .selectOption({ label: '排除误打记录' });
  const target = form.getByRole('combobox', { name: /^选择原始事件/ });
  await target.selectOption({
    label: (await target
      .locator('option', { hasText: /签到 · .*08:05:00/ })
      .first()
      .textContent())!,
  });
  await form.getByRole('button', { name: '加入申请' }).click();
  await expect(form.getByText('排除误打记录')).toBeVisible();
  const reason = `E2E 排除 重复签到 ${suite.runId}`;
  await submitCorrection(hr, form, reason, true);

  const admin = await as('admin');
  await openPendingCorrection(admin, suite);
  await expect(main(admin).getByText(reason)).toBeVisible();
  await main(admin).getByLabel('审核说明（必填）').fill('E2E 重复打卡');
  await act(
    admin,
    main(admin).getByRole('button', { name: '批准' }),
    main(admin).getByText('已批准', { exact: true })
  );

  // Raw event is kept; its effective record says it is excluded.
  await tab(admin, '原始打卡');
  await choosePerson(admin, day2);
  await main(admin).getByLabel('指定日期（可选）').fill(day2);
  const dup = main(admin)
    .getByRole('table')
    .getByRole('row')
    .filter({ hasText: '08:05:00' });
  await expect(dup).toHaveCount(1);
  await dup.getByRole('button', { name: '查看原始事件' }).click();
  await expect(main(admin).getByText('已通过修正排除')).toBeVisible();
});

test('HR saves and publishes a geofence rule', async ({ as, suite }) => {
  const page = await as('hr');
  await openAttendance(page, suite);
  await tab(page, '工地定位规则');
  await main(page).getByRole('button', { name: '新建定位规则' }).click();
  const editor = main(page)
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '编辑规则草稿' }) });
  await recover(page, editor.locator('option', { hasText: fx.fenceSite.name }));
  await editor.getByRole('combobox', { name: /^工地/ }).selectOption({
    label: fx.fenceSite.name,
  });
  const name = `E2E 围栏 ${suite.runId}`;
  await editor.getByLabel('规则名称').fill(name);
  // Out-of-range radius is rejected client-side.
  await editor.getByLabel('半径（米）').fill('5');
  await editor.getByLabel('定位最长有效时间（秒）').fill('300');
  await editor.getByLabel('允许的未来时间偏差（秒）').fill('60');
  await editor.getByRole('button', { name: '保存草稿' }).click();
  await expect(editor.getByText(/半径须为 10 至 5,000 米/)).toBeVisible();
  await editor.getByLabel('半径（米）').fill('150');
  await editor
    .getByRole('combobox', { name: /^定位无法确认时/ })
    .selectOption({ label: '需人工复核' });
  // Closing the editor switches the list to 草稿, where the new rule shows.
  const draft = main(page).getByRole('row').filter({ hasText: name });
  await act(page, editor.getByRole('button', { name: '保存草稿' }), draft);
  await expect(editor).toHaveCount(0);
  await expect(main(page).getByRole('combobox', { name: /^状态/ })).toHaveValue(
    'draft'
  );
  await expect(draft).toContainText('150');
  await expect(draft).toContainText('需人工复核');
  await draft.getByRole('button', { name: '发布' }).click();
  await expect(draft).toHaveCount(0);
  await main(page)
    .getByRole('combobox', { name: /^状态/ })
    .selectOption('published');
  const published = main(page).getByRole('row').filter({ hasText: name });
  await recover(page, published);
  await expect(published).toContainText('当前生效版');
  await expect(published).toContainText('1.2834');
});

test('HR saves face policy and per-employee allowed clock-in sites', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const policy = main(page)
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '人脸打卡复核' }) });
  const mode = policy.getByRole('combobox', { name: /^处理方式/ });
  const save = policy.getByRole('button', { name: '保存', exact: true });
  const openPolicy = async () => {
    await openAttendance(page, suite);
    await tab(page, '允许打卡地点');
    await recover(page, policy.locator('select:enabled'));
  };
  /** Saved = the editor re-mounted on the stored mode (nothing to save). */
  const saved = async (value: string) => {
    await expect(async () => {
      const failed = main(page)
        .getByRole('alert')
        .filter({ hasText: '暂时无法完成此操作' });
      if ((await failed.first().isVisible()) && (await save.isEnabled()))
        await save.click();
      await expect(mode).toBeEnabled({ timeout: 4000 });
      await expect(mode).toHaveValue(value);
      await expect(save).toBeDisabled();
    }).toPass({ timeout: 40_000 });
  };

  await openPolicy();
  await mode.selectOption('automatic');
  // Automatic mode needs a reason and an explicit risk acknowledgement.
  await expect(save).toBeDisabled();
  await policy.getByLabel('启用自动处理的原因').fill('E2E 风险已评估');
  await expect(save).toBeDisabled();
  await policy.getByLabel(/我了解上述限制/).check();
  await save.click();
  await saved('automatic');
  await mode.selectOption('review');
  await save.click();
  await saved('review');
  await openPolicy();
  await expect(mode).toHaveValue('review');
  await expect(save).toBeDisabled();

  // Restrict the worker to one selected site.
  const person = main(page).getByRole('combobox', { name: /^员工/ });
  const pick = async () => {
    await main(page).getByLabel('搜索员工').fill(fx.person.fullName);
    await recover(
      page,
      person.locator('option', { hasText: fx.person.fullName })
    );
    await person.selectOption(fx.person.id);
    await recover(
      page,
      main(page).getByRole('radio', { name: /指定打卡地点/ })
    );
  };
  await pick();
  await main(page)
    .getByRole('radio', { name: /指定打卡地点/ })
    .check();
  const siteBox = main(page).getByRole('checkbox', { name: fx.site.name });
  await recover(page, siteBox);
  await siteBox.check();
  await act(
    page,
    main(page).getByRole('button', { name: '保存打卡地点权限' }),
    main(page).getByText('打卡地点权限已保存。')
  );
  await openPolicy();
  await pick();
  await expect(
    main(page).getByRole('radio', { name: /指定打卡地点/ })
  ).toBeChecked();
  await recover(page, siteBox);
  await expect(siteBox).toBeChecked();
});
