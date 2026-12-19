// Account provisioning without public sign-up:
// platform super admin -> company + first admin (one-time initial password)
// -> admin must change it at first sign-in -> admin creates staff accounts in
// the members tab -> each new staff member changes their password too.
// Also: self-service company creation and sign-up are refused everywhere.
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';

import { E2E_ORIGIN } from '../support/env';
import { expect, hrPath, test, trackPageErrors } from '../support/fixtures';
import {
  anonContext,
  appMain,
  gotoApp,
  postSignIn,
  retryRateLimited,
  signInPlatformAdmin,
  submitAuthForm,
} from '../support/platform-helpers';

test.describe.configure({ mode: 'serial' });

const id = randomUUID().slice(0, 8);
const companyName = `E2E Provisioned Co ${id}`;
const adminEmail = `e2e-prov-${id}-admin@example.test`;
const hrEmail = `e2e-prov-${id}-hr@example.test`;
const adminNewPassword = `Admin-New-Pass-${id}-01`;
const hrNewPassword = `Hr-New-Pass-${id}-0001`;
let adminInitial = '';
let hrInitial = '';
let companyId = '';

async function openEmailSignIn(page: Page) {
  const summary = page.getByText('邮箱或其他登录方式');
  await expect(summary).toBeVisible();
  const card = page.locator('details');
  if (!(await card.evaluate((d) => (d as HTMLDetailsElement).open)))
    await summary.click();
  await expect(card.getByLabel('邮箱')).toBeEnabled();
  return card;
}

async function signInByUi(page: Page, email: string, password: string) {
  await page.goto('/zh/sign-in');
  const card = await openEmailSignIn(page);
  await card.getByLabel('邮箱').fill(email);
  await card.getByLabel('密码').fill(password);
  const res = await submitAuthForm(
    page,
    card.getByRole('button', { name: '登录' }),
    '/sign-in/email'
  );
  expect(res.status()).toBe(200);
}

/** Forced first-sign-in password change, reached from any HR page. */
async function changeInitialPassword(
  page: Page,
  current: string,
  next: string
) {
  await page.waitForURL(/\/zh\/change-password/);
  await expect(page.getByText('设置自己的密码')).toBeVisible();
  await page.getByLabel('当前密码').fill(current);
  await page.getByLabel('新密码', { exact: true }).fill(next);
  await page.getByLabel('确认密码').fill(next);
  await page.getByRole('button', { name: '修改密码并继续' }).click();
  await page.waitForURL((u) => u.pathname === '/zh/hr');
}

async function newContext(ctx: BrowserContext | null, browser: any) {
  if (ctx) await ctx.close();
  return anonContext(browser);
}

test('public sign-up is gone: no link, /sign-up redirects, API refuses', async ({
  page,
  request,
}) => {
  await page.goto('/zh/sign-up');
  await page.waitForURL(/\/zh\/sign-in/);
  await expect(page.getByRole('link', { name: /注册/ })).toHaveCount(0);
  const card = await openEmailSignIn(page);
  await expect(
    card.getByText('账号由公司管理员开通，如需账号请联系管理员。')
  ).toBeVisible();

  const res = await retryRateLimited(() =>
    request.post('/api/auth/sign-up/email', {
      headers: { Origin: E2E_ORIGIN },
      data: {
        name: 'Nobody',
        email: `e2e-prov-${id}-nobody@example.test`,
        password: 'Nobody-Password-001',
      },
    })
  );
  expect(res.status()).toBeGreaterThanOrEqual(400);
  expect(res.status()).toBeLessThan(500);
});

test('a company admin cannot create another company', async ({ as, suite }) => {
  const page = await as('admin');
  // The app sends its locale with HR API calls; errors come back localized.
  const res = await page.request.post('/api/hr/command', {
    headers: { Origin: E2E_ORIGIN, 'X-HR-Locale': 'zh' },
    data: { action: 'company.create', data: { name: `E2E Self-made ${id}` } },
  });
  expect(res.status()).toBe(403);
  const body = await res.json();
  expect(body.message).toBe('公司由平台管理员开通。');

  // The workspace never offers it either.
  await page.goto(
    hrPath(suite, '/hr', { tab: 'team', teamTab: 'companySettings' })
  );
  await expect(
    appMain(page).getByRole('heading', { name: '公司设置', level: 2 })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '创建公司工作空间' })
  ).toHaveCount(0);
});

test('platform super admin creates a company and its first admin', async ({
  browser,
}) => {
  const ctx = await anonContext(browser);
  await signInPlatformAdmin(ctx);
  const page = await ctx.newPage();
  const errors = trackPageErrors(page);
  await gotoApp(page, '/zh/admin/companies');
  await expect(
    appMain(page).getByRole('heading', { name: '公司开通', level: 1 })
  ).toBeVisible();
  await page.getByRole('button', { name: '开通公司' }).click();
  const dialog = page.getByRole('dialog');
  // Required fields gate the submit button.
  await expect(dialog.getByRole('button', { name: '开通' })).toBeDisabled();
  await dialog.getByLabel('公司名称').fill(companyName);
  await dialog.getByLabel('UEN').fill(`2026${id.slice(0, 5)}A`);
  await dialog.getByLabel('管理员姓名').fill('E2E Provisioned Admin');
  await dialog.getByLabel('管理员邮箱').fill(adminEmail);
  const created = page.waitForResponse(
    (r) =>
      r.url().includes('/api/admin/companies') &&
      r.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: '开通' }).click();
  const response = await created;
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  companyId = (await response.json()).data.companyId;
  await expect(dialog.getByText('公司已开通')).toBeVisible();
  adminInitial = (
    await dialog.getByTestId('company-initial-password').innerText()
  ).trim();
  expect(adminInitial.length).toBeGreaterThanOrEqual(12);
  await dialog.getByRole('button', { name: '完成' }).click();

  // Listed with its admin.
  const row = appMain(page).getByRole('row', { name: new RegExp(companyName) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(adminEmail);

  // Creating a second company for the same new email reuses the account
  // (no second password is issued).
  const again = await ctx.request.post('/api/admin/companies', {
    headers: { Origin: E2E_ORIGIN },
    data: {
      name: `${companyName} B`,
      admin: { name: 'E2E Provisioned Admin', email: adminEmail },
    },
  });
  expect(again.status()).toBe(200);
  const second = (await again.json()).data;
  expect(second.admin.created).toBe(false);
  expect(second.admin.initialPassword).toBeNull();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the admin endpoint is refused to non-platform users', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const res = await page.request.post('/api/admin/companies', {
    headers: { Origin: E2E_ORIGIN },
    data: { name: 'Nope', admin: { name: 'x', email: 'x@example.test' } },
  });
  expect(res.status()).toBe(403);
  void suite;
});

test('the new admin must change the initial password before using HR', async ({
  browser,
}) => {
  expect(adminInitial, 'previous test provisions the admin').not.toBe('');
  const ctx = await anonContext(browser);
  const page = await ctx.newPage();
  const errors = trackPageErrors(page);
  await signInByUi(page, adminEmail, adminInitial);

  // HR APIs answer 403 until the password is changed.
  const blocked = await page.request.get(
    `/api/hr/workspace?companyId=${companyId}`
  );
  expect(blocked.status()).toBe(403);
  expect((await blocked.json()).reasonCode).toBe(
    'staff_password_change_required'
  );

  await page.goto(`/zh/hr?companyId=${companyId}`);
  // Wrong current password is refused with a clear message.
  await page.waitForURL(/\/zh\/change-password/);
  await page.getByLabel('当前密码').fill('Not-The-Password-01');
  await page.getByLabel('新密码', { exact: true }).fill(adminNewPassword);
  await page.getByLabel('确认密码').fill(adminNewPassword);
  await page.getByRole('button', { name: '修改密码并继续' }).click();
  await expect(page.getByRole('alert')).toHaveText('当前密码不正确。');
  // Too short.
  await page.getByLabel('当前密码').fill(adminInitial);
  await page.getByLabel('新密码', { exact: true }).fill('short');
  await page.getByLabel('确认密码').fill('short');
  await page.getByRole('button', { name: '修改密码并继续' }).click();
  await expect(page.getByRole('alert')).toContainText('12');

  // The endpoint allows one attempt per 500 ms per IP; a person never
  // retypes that fast, the test does.
  await page.waitForTimeout(1_000);
  await page.getByLabel('新密码', { exact: true }).fill(adminNewPassword);
  await page.getByLabel('确认密码').fill(adminNewPassword);
  await page.getByRole('button', { name: '修改密码并继续' }).click();
  await page.waitForURL((u) => u.pathname === '/zh/hr');
  // Admin of both provisioned companies (the header shows a switcher).
  await expect(page.getByRole('banner').getByText('管理员')).toBeVisible();
  const ws = await page.request.get(`/api/hr/workspace?companyId=${companyId}`);
  expect(ws.status()).toBe(200);
  const workspace = (await ws.json()).data;
  expect(workspace.company.name).toBe(companyName);
  expect(workspace.membership.role).toBe('admin');
  expect(workspace.canCreateCompany).toBe(false);

  // The initial password no longer works; the new one does.
  expect(
    (await postSignIn(ctx.request, adminEmail, adminInitial)).status()
  ).toBe(401);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the company admin creates an HR account; HR changes password and works', async ({
  browser,
}) => {
  let ctx = await anonContext(browser);
  const admin = await ctx.newPage();
  await signInByUi(admin, adminEmail, adminNewPassword);
  await admin.goto(`/zh/hr?companyId=${companyId}&tab=team&teamTab=members`);
  const main = appMain(admin);
  await expect(
    main.getByRole('heading', { name: '成员权限', level: 2 })
  ).toBeVisible();

  // Adding a never-registered email as an "existing account" explains why.
  await main.getByRole('button', { name: '添加已有账号' }).click();
  let dialog = admin.getByRole('dialog');
  await dialog
    .getByLabel('已注册邮箱')
    .fill(`e2e-prov-${id}-ghost@example.test`);
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(
    admin.getByText('没有账号使用这个邮箱，请改为新建账号。')
  ).toBeVisible();
  await admin.keyboard.press('Escape');

  await main.getByRole('button', { name: '新建账号' }).click();
  dialog = admin.getByRole('dialog');
  await dialog.getByLabel('姓名', { exact: true }).fill('E2E Provisioned HR');
  await dialog.getByLabel('邮箱', { exact: true }).fill(hrEmail);
  await dialog.getByLabel('角色').selectOption('hr');
  await dialog.getByRole('button', { name: '创建账号' }).click();
  await expect(dialog.getByText('账号已创建')).toBeVisible();
  hrInitial = (
    await dialog.getByTestId('staff-initial-password').innerText()
  ).trim();
  expect(hrInitial.length).toBeGreaterThanOrEqual(12);
  await dialog.getByRole('button', { name: '完成' }).click();
  await expect(main.getByText(hrEmail)).toBeVisible();

  // The same email cannot be created twice.
  await main.getByRole('button', { name: '新建账号' }).click();
  dialog = admin.getByRole('dialog');
  await dialog.getByLabel('姓名', { exact: true }).fill('Duplicate');
  await dialog.getByLabel('邮箱', { exact: true }).fill(hrEmail);
  await dialog.getByRole('button', { name: '创建账号' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    '该邮箱已有账号，请改用“添加已有账号”。'
  );
  await admin.keyboard.press('Escape');

  // HR signs in in a fresh browser and is forced to change the password.
  ctx = await newContext(ctx, browser);
  const hr = await ctx.newPage();
  await signInByUi(hr, hrEmail, hrInitial);
  await hr.goto(`/zh/hr?companyId=${companyId}`);
  await changeInitialPassword(hr, hrInitial, hrNewPassword);
  await expect(hr.getByRole('banner')).toContainText(companyName);
  await expect(hr.getByRole('banner').getByText('人事')).toBeVisible();
  await ctx.close();
});

test('employee login emails cannot use the email sign-in', async ({
  request,
}) => {
  const res = await retryRateLimited(() =>
    request.post('/api/auth/sign-in/email', {
      headers: { Origin: E2E_ORIGIN },
      data: {
        email: `someone-${id}@employee.workpass.invalid`,
        password: 'Whatever-Password-01',
      },
    })
  );
  expect(res.status()).toBe(403);
});
