// HR side of /zh/hr-face with no face service configured (FACE_SERVICE_URL
// is empty in e2e, liveness required). An enrollment cannot be created
// without the recognition service — even HR-assisted capture is refused with
// 503 — so this covers the "service unavailable" messaging, the empty and
// disabled states, the person-profile 人脸档案 panel, and the one review flow
// that works without a camera: a failed (service unavailable) clock-in
// attempt lands in 待复核的人脸验证 and HR resolves it.
//
// Not covered (needs a recognition/liveness service): enrollment approval /
// rejection, revoke, void, recapture comparison, open clock sessions.
import type { Browser, Page } from '@playwright/test';

import { E2E_ORIGIN } from '../support/env';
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
let employee: EmployeeLogin;
// Server messages follow the account locale (zh for seeded staff).
const UNAVAILABLE =
  /人脸识别服务暂不可用|Face verification is temporarily unavailable/;

async function setup(browser: Browser, suite: Suite) {
  if (people) return;
  people = createPeople(suite, [
    {
      key: 'w',
      fullName: `E2E Face Worker ${suite.runId}`,
      site: true,
      employmentStartOn: '2025-01-01',
    },
    {
      key: 'i',
      fullName: `E2E Face Inactive ${suite.runId}`,
      status: 'inactive',
    },
  ]);
  employee = await provisionEmployee(browser, suite, people.w);
}

async function openFace(page: Page, suite: Suite) {
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr-face'),
    main.getByRole('heading', { name: /^识别服务/ })
  );
  return main;
}

async function openPerson(page: Page, suite: Suite, name: string) {
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr', { tab: 'people' }),
    main.getByRole('heading', { name: '人员档案', level: 2 })
  );
  await main
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('button', { name: '查看档案' })
    .click();
  await expect(main.getByRole('heading', { name, level: 1 })).toBeVisible();
  await main.getByRole('button', { name: '基本资料', exact: true }).click();
  return main
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '人脸档案' }) });
}

const section = (page: Page, title: string) =>
  page
    .getByRole('main')
    .locator('section, div')
    .filter({ has: page.getByRole('heading', { name: title, level: 2 }) })
    .last();

test('HR sees the service-unavailable banner and three empty review lists', async ({
  as,
  browser,
  suite,
}) => {
  await setup(browser, suite);
  const page = await as('hr');
  const main = await openFace(page, suite);
  await expect(
    main.getByRole('heading', { name: '人脸考勤', level: 1 })
  ).toBeVisible();
  await expect(
    main.getByRole('heading', { name: '识别服务: 暂不可用' })
  ).toBeVisible();
  await expect(main).toContainText('单帧活体检测可能漏过照片或屏幕翻拍。');
  await expect(main).toContainText('审核人不能审批自己的登记。');

  const profiles = main.getByRole('combobox', { name: '登记状态' });
  await expect(profiles.locator('option:checked')).toHaveText('待审核');
  await expect(profiles.locator('option')).toHaveText([
    '待审核',
    '已批准',
    '已驳回',
    '已撤销',
    '已作废',
    '已撤回同意',
    '已被重新采集替换',
    '全部状态',
  ]);
  await expect(
    main.getByRole('combobox', { name: '复核状态' }).locator('option')
  ).toHaveText(['待复核', '已处理', '全部状态']);
  await expect(
    main.getByRole('combobox', { name: '打卡记录状态' }).locator('option')
  ).toHaveText(['待签退', '已签退', '人事已关闭', '全部状态']);
  await expect(main.getByText('当前状态下暂无记录。')).toHaveCount(3);
  await expect(main.getByText('总数 0 · 页码 1 / 1')).toHaveCount(3);
  for (const name of ['上一页', '下一页'])
    for (const button of await main.getByRole('button', { name }).all())
      await expect(button).toBeDisabled();
  // Every enrollment status is empty: nothing can be enrolled without the
  // recognition service.
  await profiles.selectOption('全部状态');
  await expect(
    section(page, '人脸登记').getByText('当前状态下暂无记录。')
  ).toBeVisible();
  await expect(main.getByRole('button', { name: '批准登记' })).toHaveCount(0);

  // The admin read model says why.
  const res = await page.request.get(
    `/api/hr/face?view=admin&companyId=${suite.companyId}`
  );
  expect(res.status()).toBe(200);
  const caps = (await res.json()).data.capabilities;
  expect(caps).toMatchObject({
    configured: false,
    recognitionReady: false,
    livenessAvailable: false,
    requireLiveness: true,
    legacyClockInAllowed: false,
  });
});

test('person profile: 人脸档案 capture is disabled while the service is down', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  let face = await openPerson(page, suite, people.w.fullName);
  await expect(face).toContainText('须由另一位人事审核通过后才能用于打卡。');
  await expect(face.getByRole('button', { name: '采集人脸' })).toBeDisabled();
  await expect(face).toContainText('识别服务: 暂不可用');
  await expect(face).toContainText('尚无人脸档案。');

  face = await openPerson(page, suite, people.i.fullName);
  await expect(face.getByRole('button', { name: '采集人脸' })).toBeDisabled();
  await expect(face).toContainText('该人员档案已停用，请先恢复后再采集人脸。');

  // Bypassing the disabled button: HR-assisted enrollment is refused too.
  const res = await page.request.post('/api/hr/face', {
    headers: { Origin: E2E_ORIGIN },
    data: {
      companyId: suite.companyId,
      action: 'session',
      purpose: 'enroll',
      personId: people.w.id,
    },
  });
  expect(res.status()).toBe(503);
  expect((await res.json()).message).toMatch(UNAVAILABLE);
});

test('employee face sessions fail closed and are queued for HR review', async ({
  browser,
  suite,
}) => {
  const ctx = await employeeContext(browser, employee.storageState);
  const post = (data: Record<string, unknown>) =>
    ctx.request.post('/api/hr/face', {
      headers: { Origin: E2E_ORIGIN },
      data: { companyId: suite.companyId, action: 'session', ...data },
    });
  let res = await post({ purpose: 'enroll' });
  expect(res.status()).toBe(503);
  expect((await res.json()).message).toMatch(UNAVAILABLE);
  // A clock-in without location evidence (legacy client) is refused first.
  res = await post({ purpose: 'clock_in' });
  expect(res.status()).toBe(409);
  expect((await res.json()).message).toMatch(
    /请更新应用后再进行人脸上班打卡|Update the app/
  );
  res = await post({ purpose: 'clock_in', attendanceEvidence: {} });
  expect(res.status()).toBe(503);
  // The employee's own read model shows no profile and no open session.
  const own = await ctx.request.get(
    `/api/hr/face?companyId=${suite.companyId}`
  );
  expect(own.status()).toBe(200);
  const data = (await own.json()).data;
  expect(data.capabilities.recognitionReady).toBe(false);
  expect(data.profile).toBeNull();
  expect(data.clock.openSession).toBeNull();
  // The HR admin view is not available to an employee.
  const admin = await ctx.request.get(
    `/api/hr/face?view=admin&companyId=${suite.companyId}`
  );
  expect(admin.status()).toBe(403);
  await ctx.close();
});

test('HR resolves the service-unavailable attempt with a reason', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openFace(page, suite);
  const attempts = section(page, '待复核的人脸验证');
  const attempt = attempts
    .locator('article')
    .filter({ hasText: people.w.fullName })
    .filter({ hasText: '签到 · 识别服务不可用' });
  await expect(attempt).toHaveCount(1);
  await expect(attempt).toContainText('待复核');
  await expect(attempt).toContainText(/EMP-[0-9A-F]{8}/);
  await expect(
    attempt.getByRole('combobox', { name: '处理结论' }).locator('option')
  ).toHaveText([
    '确为本人，已人工处理考勤',
    '技术问题，无需处理',
    '疑似冒用，已上报',
  ]);
  const resolve = attempt.getByRole('button', { name: '标记已处理' });
  await expect(resolve).toBeDisabled(); // a reason is required
  await attempt
    .getByRole('combobox', { name: '处理结论' })
    .selectOption('技术问题，无需处理');
  await attempt
    .getByRole('textbox', { name: '审核说明（必填）' })
    .fill('E2E 识别服务未配置');
  await resolve.click();
  await expect(attempt).toHaveCount(0);

  await main.getByRole('combobox', { name: '复核状态' }).selectOption('已处理');
  const done = attempts
    .locator('article')
    .filter({ hasText: people.w.fullName })
    .filter({ hasText: '签到 · 识别服务不可用' });
  await expect(done).toHaveCount(1);
  await expect(done).toContainText('已处理');
  await expect(done.getByRole('button', { name: '标记已处理' })).toHaveCount(0);
});

test('roles without face review permission get no admin view', async ({
  as,
  suite,
}) => {
  for (const role of ['finance', 'foreman'] as const) {
    const page = await as(role);
    const res = await page.request.get(
      `/api/hr/face?view=admin&companyId=${suite.companyId}`
    );
    expect(res.status(), role).toBe(403);
    await page.goto(hrPath(suite, '/hr-face'));
    await expect(
      page.getByRole('main').getByText('请选择你具有人脸审核权限的公司。')
    ).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('heading', { name: '人脸登记' })
    ).toHaveCount(0);
  }
});
