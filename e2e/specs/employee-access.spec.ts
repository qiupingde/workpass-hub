// Employee login lifecycle: company admin enables 工号登录, HR issues an
// employee number + one-time initial password, the employee signs in on the
// employee entry of /zh/sign-in, is forced to change the initial password,
// and then only sees their own workspace. Reset / cancel flows and a
// deactivated membership are covered at the end.
import type { Browser, Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import {
  changeInitialPasswordUi,
  createPeople,
  employeeContext,
  gotoReady,
  publicCodeFor,
  signInEmployeeUi,
  type CreatedPerson,
} from '../support/leave-helpers';

test.describe.configure({ mode: 'serial' });

let people: Record<string, CreatedPerson>;
let publicCode: string;
const login = { employeeNumber: '', initialPassword: '', password: '' };
let employeeState: Awaited<
  ReturnType<Awaited<ReturnType<Browser['newContext']>>['storageState']>
>;

function ensurePeople(suite: Suite) {
  people ??= createPeople(suite, [
    { key: 'alpha', fullName: `E2E Alpha Worker ${suite.runId}`, site: true },
    { key: 'beta', fullName: `E2E Beta Colleague ${suite.runId}`, site: true },
    { key: 'gamma', fullName: `E2E Gamma Joiner ${suite.runId}` },
  ]);
  return people;
}

async function openMembers(page: Page, suite: Suite) {
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }),
    main.getByRole('heading', { name: '发放员工工号' })
  );
  return main;
}

async function selectPerson(page: Page, fullName: string) {
  const main = page.getByRole('main');
  await main.getByRole('combobox', { name: '在职员工' }).fill(fullName);
  await page.getByRole('option', { name: new RegExp(fullName) }).click();
  await expect(main.getByRole('combobox', { name: '在职员工' })).toHaveValue(
    fullName
  );
}

test('company admin enables 工号登录 with a public company code', async ({
  as,
  suite,
}) => {
  ensurePeople(suite);
  publicCode = publicCodeFor(suite.companyId);
  const page = await as('admin');
  const main = await openMembers(page, suite);
  await expect(
    main.getByRole('heading', { name: '工号登录', level: 2 })
  ).toBeVisible();
  await main.getByLabel('公开公司代码').fill(publicCode.toLowerCase());
  await main.getByRole('checkbox', { name: /启用员工登录/ }).check();
  await main.getByRole('button', { name: '保存登录设置' }).click();
  await expect(main.getByRole('status')).toContainText('登录设置已保存。');
  // Normalised to upper case by the server.
  await page.reload();
  await expect(main.getByLabel('公开公司代码')).toHaveValue(publicCode);

  // HR cannot publish the directory, only sees that it is enabled.
  const hr = await as('hr');
  const hrMain = await openMembers(hr, suite);
  await expect(hrMain.getByText('公司已启用工号登录。')).toBeVisible();
  await expect(hrMain.getByLabel('公开公司代码')).toHaveCount(0);
});

test('HR issues an employee number and a one-time initial password', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  const main = await openMembers(page, suite);
  // Only active people are offered; the issue button waits for a selection.
  await expect(
    main.getByRole('button', { name: '生成／发放工号' })
  ).toBeDisabled();
  await selectPerson(page, people.alpha.fullName);
  await main.getByRole('button', { name: '生成／发放工号' }).click();
  const creds = main
    .getByRole('status')
    .filter({ hasText: '初始密码仅展示一次' });
  await expect(creds).toBeVisible();
  const number = (await creds
    .locator('p', { hasText: '员工工号：' })
    .locator('strong')
    .textContent())!.trim();
  const initial = (await creds
    .locator('p', { hasText: '初始密码：' })
    .locator('strong')
    .textContent())!.trim();
  expect(number).toMatch(/^EMP-[0-9A-F]{8}$/);
  expect(initial.length).toBeGreaterThanOrEqual(12);
  login.employeeNumber = number;
  login.initialPassword = initial;
  await creds.getByRole('button', { name: '关闭凭证展示' }).click();
  await expect(creds).toHaveCount(0);

  // Re-selecting shows the issued number but never the password again.
  await page.reload();
  await selectPerson(page, people.alpha.fullName);
  await expect(main.getByText('已发放工号：')).toContainText(number);
  await expect(main.getByText(initial)).toHaveCount(0);
  // The account shows up as an employee membership bound to the person.
  await expect(
    main.getByRole('row', { name: new RegExp(people.alpha.fullName) })
  ).toContainText('员工');
});

test('employee signs in with 工号 and must change the initial password', async ({
  browser,
  suite,
}) => {
  const ctx = await employeeContext(browser);
  const page = await ctx.newPage();
  await signInEmployeeUi(page, {
    publicCode,
    employeeNumber: login.employeeNumber,
    password: login.initialPassword,
  });
  await expect(page).toHaveURL(/employeePassword=1/);
  await expect(page.getByText('设置自己的密码')).toBeVisible();
  await expect(
    page.getByText('请先修改HR发放的初始密码，再打开公司资料。')
  ).toBeVisible();

  // Business data stays locked until the password is changed.
  const locked = await page.evaluate(
    (c) => fetch(`/api/hr/workspace?companyId=${c}`).then((r) => r.status),
    suite.companyId
  );
  expect(locked).toBe(403);

  // Too short a new password is rejected client-side.
  await page.getByLabel('当前密码').fill(login.initialPassword);
  await page
    .getByRole('textbox', { name: '新密码', exact: true })
    .fill('short');
  await page
    .getByRole('textbox', { name: '确认密码', exact: true })
    .fill('short');
  await page.getByRole('button', { name: '修改密码并继续' }).click();
  await expect(
    page.getByText('使用12–128个字符，并且不能与当前密码相同。').first()
  ).toBeVisible();
  await expect(page).toHaveURL(/employeePassword=1/);

  login.password = `E2e-Changed-${suite.runId}-Pw1`;
  await changeInitialPasswordUi(page, login.initialPassword, login.password);
  await expect(page).toHaveURL(new RegExp(`companyId=${suite.companyId}`));
  await expect(
    page.getByRole('main').getByRole('heading', {
      name: people.alpha.fullName,
      level: 1,
    })
  ).toBeVisible();
  await expect(page.getByRole('main').getByText('我的工作台')).toBeVisible();
  employeeState = await ctx.storageState();
  await ctx.close();
});

test('employee sees only their own workspace, never other people', async ({
  browser,
  suite,
}) => {
  const ctx = await employeeContext(browser, employeeState);
  const page = await ctx.newPage();
  await page.goto(hrPath(suite, '/hr', { tab: 'people' }));
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: people.alpha.fullName, level: 1 })
  ).toBeVisible();
  await expect(main.getByText('我的工作台')).toBeVisible();
  await expect(
    main.getByRole('navigation', { name: '员工自助' })
  ).toBeVisible();
  const nav = page.getByTestId('hr-sidebar-nav');
  await expect(nav.getByRole('button', { name: '人员档案' })).toHaveCount(0);
  await expect(nav.getByRole('button', { name: '团队与工地' })).toHaveCount(0);
  await expect(page.getByText(people.beta.fullName)).toHaveCount(0);

  const api = await page.evaluate(async (c) => {
    const ws = await (await fetch(`/api/hr/workspace?companyId=${c}`)).json();
    const access = await fetch(`/api/hr/employee-access?companyId=${c}`);
    return {
      people: ws.data.people.map((p: { fullName: string }) => p.fullName),
      members: ws.data.members.length,
      role: ws.data.membership.role,
      access: access.status,
    };
  }, suite.companyId);
  expect(api).toEqual({
    people: [people.alpha.fullName],
    members: 0,
    role: 'employee',
    access: 403,
  });
  await ctx.close();
});

test('a signed-in employee revisiting /sign-in is sent to the workspace', async ({
  browser,
  suite,
}) => {
  // Regression (fixed 2026-11-23): the "already signed in" effect pushed '/'
  // and bounced between /zh and /zh/hr forever; it now replaces to /zh/hr once.
  const ctx = await employeeContext(browser, employeeState);
  const page = await ctx.newPage();
  let navigations = 0;
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigations++;
  });
  try {
    await page.goto('/zh/sign-in');
    await page.waitForTimeout(2000);
    // Closing the page stops the loop before it floods the trace.
    const settledUrl = page.url();
    const count = navigations;
    await page.close();
    expect(count).toBeLessThan(10);
    expect(settledUrl).toContain('/zh/hr');
  } finally {
    await ctx.close();
  }
});

test('a wrong password is rejected with a generic message', async ({
  browser,
}) => {
  const ctx = await employeeContext(browser);
  const page = await ctx.newPage();
  await signInEmployeeUi(page, {
    publicCode,
    employeeNumber: login.employeeNumber,
    password: 'definitely-not-the-password',
  });
  await expect(page.getByText('公司、工号或密码不正确。')).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
  await ctx.close();
});

test('HR can cancel, then perform, a password reset that signs the employee out', async ({
  as,
  browser,
  suite,
}) => {
  const page = await as('hr');
  const main = await openMembers(page, suite);
  await selectPerson(page, people.alpha.fullName);
  await main.getByRole('button', { name: '重置密码' }).click();
  let dialog = page.getByRole('dialog', { name: '要重置该员工的密码吗？' });
  await expect(dialog).toContainText(login.employeeNumber);
  await expect(dialog.getByRole('button', { name: '重置密码' })).toBeDisabled();
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toHaveCount(0);

  // The cancelled dialog changed nothing: the employee session still works.
  const emp = await employeeContext(browser, employeeState);
  const empPage = await emp.newPage();
  await empPage.goto(hrPath(suite));
  await expect(
    empPage
      .getByRole('main')
      .getByRole('heading', { name: people.alpha.fullName, level: 1 })
  ).toBeVisible();

  await main.getByRole('button', { name: '重置密码' }).click();
  dialog = page.getByRole('dialog', { name: '要重置该员工的密码吗？' });
  await dialog
    .getByLabel('重置密码的原因')
    .fill(`E2E forgot password ${suite.runId}`);
  await dialog.getByRole('button', { name: '重置密码' }).click();
  const creds = main
    .getByRole('status')
    .filter({ hasText: '初始密码仅展示一次' });
  await expect(creds).toBeVisible();
  const resetPassword = (await creds
    .locator('p', { hasText: '初始密码：' })
    .locator('strong')
    .textContent())!.trim();
  expect(resetPassword).not.toBe(login.initialPassword);

  // Every existing session is revoked.
  const status = await empPage.evaluate(
    (c) => fetch(`/api/hr/workspace?companyId=${c}`).then((r) => r.status),
    suite.companyId
  );
  expect(status).toBe(401);
  await emp.close();

  // The old password no longer works; the new one forces another change.
  const fresh = await employeeContext(browser);
  const p2 = await fresh.newPage();
  await signInEmployeeUi(p2, {
    publicCode,
    employeeNumber: login.employeeNumber,
    password: login.password,
  });
  await expect(p2.getByText('公司、工号或密码不正确。')).toBeVisible();
  await signInEmployeeUi(p2, {
    publicCode,
    employeeNumber: login.employeeNumber,
    password: resetPassword,
  });
  await expect(p2).toHaveURL(/employeePassword=1/);
  login.password = `E2e-Reset-${suite.runId}-Pw2`;
  await changeInitialPasswordUi(p2, resetPassword, login.password);
  employeeState = await fresh.storageState();
  await fresh.close();
});

test('an unconfirmed issue request can be checked and cancelled', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openMembers(page, suite);
  await selectPerson(page, people.gamma.fullName);
  // Simulate a lost response: the request never reaches the server.
  let delayed: unknown;
  await page.route('**/api/hr/employee-access', async (route) => {
    const data = route.request().postDataJSON();
    if (data?.action !== 'issue') return route.continue();
    delayed = data;
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ code: -1, message: 'E2E simulated gateway' }),
    });
  });
  await page
    .getByRole('main')
    .getByRole('button', { name: '生成／发放工号' })
    .click();
  await expect.poll(() => delayed).toBeTruthy();
  await page.reload();
  const main = page.getByRole('main');
  await expect(
    main.getByText('待核实的员工账号', { exact: true })
  ).toBeVisible();
  await main.getByRole('button', { name: '核对状态', exact: true }).click();
  await expect(
    main.getByText('暂未找到回执，请求仍可能完成。', { exact: true })
  ).toBeVisible();
  await main
    .getByRole('button', { name: '取消未确认的请求', exact: true })
    .click();
  await page.unroute('**/api/hr/employee-access');
  await expect(
    main.getByText('请求已取消，使用该编号迟到的请求不能再创建账号。', {
      exact: true,
    })
  ).toBeVisible();
  // A late copy of the cancelled request can no longer create the account.
  const late = await page.evaluate(
    (body) =>
      fetch('/api/hr/employee-access', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.status),
    delayed
  );
  expect(late).toBe(409);
  await main.getByRole('button', { name: '我已知悉', exact: true }).click();
  await expect(main.getByText('待核实的员工账号', { exact: true })).toHaveCount(
    0
  );
  await selectPerson(page, people.gamma.fullName);
  await expect(main.getByText('尚未发放工号').first()).toBeVisible();
});

test('a deactivated employee is signed out and cannot sign in again', async ({
  as,
  browser,
  suite,
}) => {
  const page = await as('admin');
  const main = await openMembers(page, suite);
  await main
    .getByRole('row', { name: new RegExp(people.alpha.fullName) })
    .getByRole('button', { name: '编辑' })
    .click();
  const dialog = page.getByRole('dialog', { name: '维护权限' });
  // The role picker opens on focus; close it before using the rest.
  const roleList = dialog.getByRole('listbox', { name: '角色' });
  if (await roleList.isVisible()) await page.keyboard.press('Escape');
  await expect(roleList).toBeHidden();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: '已停用 / 非在职' }).click();
  await expect(
    dialog.getByRole('radio', { name: '已停用 / 非在职' })
  ).toBeChecked();
  await dialog
    .getByLabel('本次修改原因（可选）')
    .fill(`E2E left company ${suite.runId}`);
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    main.getByRole('row', { name: new RegExp(people.alpha.fullName) })
  ).toContainText('已停用');

  // The existing session no longer reaches company data.
  const emp = await employeeContext(browser, employeeState);
  const res = await emp.request.get(
    `/api/hr/workspace?companyId=${suite.companyId}`
  );
  expect(res.status()).toBe(403);
  expect((await res.json()).message).toContain('你没有访问这家公司的权限');
  await emp.close();

  const fresh = await employeeContext(browser);
  const p2 = await fresh.newPage();
  await signInEmployeeUi(p2, {
    publicCode,
    employeeNumber: login.employeeNumber,
    password: login.password,
  });
  await expect(p2.getByText('公司、工号或密码不正确。')).toBeVisible();
  await expect(p2).toHaveURL(/\/sign-in/);
  await fresh.close();
});
