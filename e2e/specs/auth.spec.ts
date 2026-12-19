// Email/password auth pages (better-auth): no self sign-up, sign-in, sign-out,
// password recovery pages, invite redemption and email verification pages,
// and the client-side guards on protected areas.
import { randomUUID } from 'node:crypto';
import { chromium, type Page } from '@playwright/test';

import { E2E_ORIGIN, PLATFORM_ADMIN } from '../support/env';
import { expect, test, trackPageErrors } from '../support/fixtures';
import {
  anonContext,
  appMain,
  gotoApp,
  landSignedIn,
  postSignIn,
  retryRateLimited,
  signInPlatformAdmin,
  submitAuthForm,
  watchSessionChecks,
} from '../support/platform-helpers';

/** The email form sits in a collapsed <details> under the employee login. */
async function openEmailSignIn(page: Page) {
  const summary = page.getByText('邮箱或其他登录方式');
  await expect(summary).toBeVisible();
  const card = page.locator('details');
  if (!(await card.evaluate((d) => (d as HTMLDetailsElement).open)))
    await summary.click();
  const email = card.getByLabel('邮箱');
  await expect(email).toBeEnabled();
  return card;
}

async function signOutFromMenu(page: Page, email: string) {
  await page.getByRole('button', { name: new RegExp(email) }).click();
  await page.getByRole('menuitem', { name: '退出登录' }).click();
}

test.describe('sign-up (removed: accounts are provisioned, not self-registered)', () => {
  test('anonymous visitors cannot create an account, in the UI or the API', async ({
    page,
    request,
  }) => {
    const id = randomUUID().slice(0, 8);
    const email = `e2e-nosignup-${id}@example.test`;
    const password = 'E2e-nosignup-pass-1';

    // UI: /zh/sign-up offers no registration form.
    await page.goto('/zh/sign-up');
    await expect(page.getByLabel('确认密码')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '注册' })).toHaveCount(0);

    // API: better-auth's email sign-up endpoint is refused server-side.
    const res = await retryRateLimited(() =>
      request.post('/api/auth/sign-up/email', {
        headers: { Origin: E2E_ORIGIN },
        data: { name: `E2E No Signup ${id}`, email, password },
      })
    );
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
    const setCookie = res
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value)
      .join('\n');
    expect(setCookie).not.toMatch(/session_token=[^;]+/);

    // No user was created: those credentials cannot sign in.
    const signIn = await postSignIn(request, email, password);
    expect(signIn.status()).toBe(401);
  });
});

test.describe('sign-in', () => {
  test('platform admin signs in with email and password, then out', async ({
    browser,
  }) => {
    const ctx = await anonContext(browser);
    const page = await ctx.newPage();
    const errors = trackPageErrors(page);
    const watch = watchSessionChecks(page);
    await page.goto('/zh/sign-in?callbackUrl=%2Fadmin');
    const card = await openEmailSignIn(page);
    await card.getByLabel('邮箱').fill(PLATFORM_ADMIN.email);
    await card.getByLabel('密码').fill(PLATFORM_ADMIN.password);
    await submitAuthForm(
      page,
      card.getByRole('button', { name: '登录' }),
      '/sign-in/email'
    );

    await landSignedIn(page, '/zh/admin', watch);
    await expect(page).toHaveURL(/\/zh\/admin$/);
    await expect(
      appMain(page).getByRole('heading', { name: '管理后台', level: 1 })
    ).toBeVisible();

    // Sign out from the sidebar user menu.
    await gotoApp(page, '/zh/settings');
    await signOutFromMenu(page, PLATFORM_ADMIN.email);
    // UserMenu pushes "/" while the settings guard, seeing the session
    // vanish, replaces to /sign-in: whichever wins, the user ends signed out
    // on a public page (home gate or sign-in).
    await expect(page).toHaveURL(/\/zh(\/hr)?$|\/zh\/sign-in/);
    await expect(
      page.getByRole('button', { name: new RegExp(PLATFORM_ADMIN.email) })
    ).toHaveCount(0);
    const session = await ctx.request.get('/api/auth/get-session');
    expect(await session.json()).toBeNull();

    // The session is gone: protected pages redirect to sign-in again.
    await page.goto('/zh/settings');
    await expect(page).toHaveURL(/\/zh\/sign-in\?callbackUrl=%2Fsettings/);
    expect(errors).toEqual([]);
    await ctx.close();
  });

  for (const path of ['/zh/sign-in'])
    test(`signed-in user opening ${path} is sent home once`, async () => {
      // Regression (fixed 2026-11-23): the "already signed in → go home"
      // effect client-pushed '/', which bounced between /zh and /zh/hr
      // forever (~700 navigations in 2 s). It now replaces to /zh/hr once.
      // A separate, untraced browser: the loop would flood the trace file.
      const browser = await chromium.launch();
      try {
        const ctx = await anonContext(browser);
        await signInPlatformAdmin(ctx);
        const page = await ctx.newPage();
        let navigations = 0;
        page.on('framenavigated', (f) => {
          if (f === page.mainFrame()) navigations++;
        });
        await page.goto(path);
        await page.waitForTimeout(2500);
        const settled = navigations;
        await page.waitForTimeout(1000);
        const url = page.url();
        const after = navigations;
        expect(url).not.toContain('/sign-');
        expect(after - settled).toBe(0);
        expect(settled).toBeLessThan(10);
      } finally {
        await browser.close();
      }
    });

  test('wrong password shows an error and keeps the user signed out', async ({
    page,
  }) => {
    await page.goto('/zh/sign-in');
    const card = await openEmailSignIn(page);
    await card.getByLabel('邮箱').fill(PLATFORM_ADMIN.email);
    await card.getByLabel('密码').fill('definitely-not-the-password');
    await submitAuthForm(
      page,
      card.getByRole('button', { name: '登录' }),
      '/sign-in/email'
    );
    await expect(card.locator('.bg-destructive\\/10')).toHaveText(
      'Invalid email or password'
    );
    await expect(page).toHaveURL(/\/zh\/sign-in/);
    const session = await page.request.get('/api/auth/get-session');
    expect(await session.json()).toBeNull();
  });

  test('unknown email shows the same error (no account enumeration)', async ({
    page,
  }) => {
    await page.goto('/zh/sign-in');
    const card = await openEmailSignIn(page);
    await card.getByLabel('邮箱').fill(PLATFORM_ADMIN.email);
    await card.getByLabel('密码').fill('definitely-not-the-password');
    await submitAuthForm(
      page,
      card.getByRole('button', { name: '登录' }),
      '/sign-in/email'
    );
    const wrongPassword = await card
      .locator('.bg-destructive\\/10')
      .innerText();

    await page.reload();
    const again = await openEmailSignIn(page);
    await again
      .getByLabel('邮箱')
      .fill(`nobody-${randomUUID().slice(0, 8)}@example.test`);
    await again.getByLabel('密码').fill('definitely-not-the-password');
    await submitAuthForm(
      page,
      again.getByRole('button', { name: '登录' }),
      '/sign-in/email'
    );
    await expect(again.locator('.bg-destructive\\/10')).toHaveText(
      wrongPassword
    );
  });

  test('requires a valid email and a password', async ({ page }) => {
    await page.goto('/zh/sign-in');
    const card = await openEmailSignIn(page);
    await card
      .locator('form')
      .evaluate((f) => f.setAttribute('novalidate', ''));
    await card.getByLabel('邮箱').fill('nope');
    let posted = false;
    page.on('request', (r) => {
      if (r.url().includes('/sign-in/email')) posted = true;
    });
    await card.getByRole('button', { name: '登录' }).click();
    await expect(card.getByText('输入邮箱地址', { exact: true })).toBeVisible();
    await expect(card.getByLabel('密码')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    await expect(page).toHaveURL(/\/zh\/sign-in/);
    expect(posted).toBe(false);
  });
});

test.describe('password recovery and verification pages', () => {
  test('forgot-password explains that reset is unavailable without email', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    const res = await page.goto('/zh/forgot-password');
    expect(res?.status()).toBe(200);
    // The e2e env has no mail provider, so password_reset_enabled is false.
    const cfg = await (await page.request.get('/api/config/public')).json();
    expect(cfg.data.password_reset_enabled).toBe('false');
    await expect(page.getByText('找回密码', { exact: true })).toBeVisible();
    await expect(page.getByText('暂无法找回密码')).toBeVisible();
    await expect(
      page.getByText('管理员尚未配置邮件服务，无法发送重置链接，请联系客服。')
    ).toBeVisible();
    await expect(page.getByLabel('邮箱')).toHaveCount(0);
    await page.getByRole('link', { name: '返回登录' }).click();
    await expect(page).toHaveURL(/\/zh\/sign-in$/);
    expect(errors).toEqual([]);
  });

  test('reset-password without a token shows the invalid-link state', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto('/zh/reset-password');
    await expect(page.getByText('重置密码', { exact: true })).toBeVisible();
    await expect(
      page.getByText('重置链接无效或已过期，请重新申请。')
    ).toBeVisible();
    await expect(page.getByRole('link', { name: '找回密码' })).toHaveAttribute(
      'href',
      '/zh/forgot-password'
    );
    await page.goto('/zh/reset-password?token=abc&error=INVALID_TOKEN');
    await expect(
      page.getByText('重置链接无效或已过期，请重新申请。')
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('reset-password validates the form and rejects a bogus token', async ({
    page,
  }) => {
    await page.goto('/zh/reset-password?token=e2e-bogus-token');
    await expect(page.getByText('为你的账号设置新密码。')).toBeVisible();
    await page.getByLabel('新密码').fill('E2e-new-pass-1');
    await page.getByLabel('确认密码').fill('E2e-new-pass-2');
    await page.getByRole('button', { name: '重置密码' }).click();
    await expect(page.getByText('两次输入的密码不一致')).toBeVisible();

    await page.getByLabel('确认密码').fill('E2e-new-pass-1');
    await page.getByRole('button', { name: '重置密码' }).click();
    await expect(page.locator('.bg-destructive\\/10')).toBeVisible();
    await expect(page.getByText('密码已重置')).toHaveCount(0);
    // The platform admin password is untouched.
    const ok = await postSignIn(
      page.request,
      PLATFORM_ADMIN.email,
      PLATFORM_ADMIN.password
    );
    expect(ok.status()).toBe(200);
  });

  test('verify-email shows the address and needs a real verification', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto(
      '/zh/verify-email?email=' +
        encodeURIComponent('pending-e2e@example.test') +
        '&callbackUrl=%2Fsettings'
    );
    await expect(page.getByText('请查收邮件')).toBeVisible();
    await expect(page.getByText('pending-e2e@example.test')).toBeVisible();
    await expect(
      page.getByRole('button', { name: '重新发送验证邮件' })
    ).toBeVisible();
    await page.getByRole('button', { name: '继续' }).click();
    await expect(
      page.getByText('尚未完成验证，请先前往邮箱点击验证链接。')
    ).toBeVisible();
    await page.getByRole('button', { name: '返回登录' }).click();
    await expect(page).toHaveURL(/\/zh\/sign-in/);
    expect(errors).toEqual([]);
  });

  test('verify-email without parameters goes to sign-in', async ({ page }) => {
    await page.goto('/zh/verify-email');
    await expect(page).toHaveURL(/\/zh\/sign-in/);
  });

  test('redeem-invite sends anonymous users to sign-in', async ({ page }) => {
    await page.goto('/zh/redeem-invite');
    await expect(page).toHaveURL(/\/zh\/sign-in/);
  });

  test('redeem-invite lets a member who needs no invite through', async ({
    as,
  }) => {
    // invite_code_required is off in the e2e env, so nobody needs an invite.
    const page = await as('loner');
    await gotoApp(page, '/zh/redeem-invite');
    await expect(page).toHaveURL(/\/zh\/settings$/);
    await expect(
      appMain(page).getByRole('heading', { name: '设置', level: 1 })
    ).toBeVisible();
  });
});

test.describe('guards', () => {
  for (const area of ['settings', 'settings/apikeys', 'admin', 'admin/users'])
    test(`anonymous /zh/${area} redirects to sign-in`, async ({ page }) => {
      await page.goto(`/zh/${area}`);
      await expect(page).toHaveURL(
        `/zh/sign-in?callbackUrl=${encodeURIComponent('/' + area)}`
      );
      await expect(page.getByText('邮箱或其他登录方式')).toBeVisible();
    });

  test('anonymous /zh/hr shows the sign-in gate and no workspace', async ({
    page,
  }) => {
    // /hr is also the public landing page, so it renders a sign-in gate
    // in place instead of redirecting.
    let workspaceCalls = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/hr/workspace')) workspaceCalls++;
    });
    await page.goto('/zh/hr?companyId=anything');
    await expect(
      page.getByRole('heading', { name: '每一步，都有迹可循。' })
    ).toBeVisible();
    const signIn = page.getByRole('link', { name: '登录', exact: true });
    const href = (await signIn.getAttribute('href'))!;
    expect(href).toMatch(/^\/zh\/sign-in\?callbackUrl=/);
    expect(new URL(href, 'http://x').searchParams.get('callbackUrl')).toMatch(
      /\/hr\?companyId=anything$/
    );
    await expect(page.getByRole('heading', { name: '工作台' })).toHaveCount(0);
    expect(workspaceCalls).toBe(0);
  });

  test('sign-in returns the user to the page they were headed to', async ({
    browser,
  }) => {
    const ctx = await anonContext(browser);
    const page = await ctx.newPage();
    const watch = watchSessionChecks(page);
    await page.goto('/zh/settings/apikeys');
    await expect(page).toHaveURL(/callbackUrl=%2Fsettings%2Fapikeys/);
    const card = await openEmailSignIn(page);
    await card.getByLabel('邮箱').fill(PLATFORM_ADMIN.email);
    await card.getByLabel('密码').fill(PLATFORM_ADMIN.password);
    await submitAuthForm(
      page,
      card.getByRole('button', { name: '登录' }),
      '/sign-in/email'
    );
    await landSignedIn(page, '/zh/settings/apikeys', watch);
    await expect(page).toHaveURL(/\/zh\/settings\/apikeys$/);
    await expect(
      appMain(page).getByRole('heading', { name: 'API 密钥', level: 1 })
    ).toBeVisible();
    await ctx.close();
  });

  test('an external callbackUrl is ignored after sign-in', async ({
    browser,
  }) => {
    const ctx = await anonContext(browser);
    const page = await ctx.newPage();
    const watch = watchSessionChecks(page);
    await page.goto(
      '/zh/sign-in?callbackUrl=' + encodeURIComponent('https://evil.example/')
    );
    const card = await openEmailSignIn(page);
    await card.getByLabel('邮箱').fill(PLATFORM_ADMIN.email);
    await card.getByLabel('密码').fill(PLATFORM_ADMIN.password);
    await submitAuthForm(
      page,
      card.getByRole('button', { name: '登录' }),
      '/sign-in/email'
    );
    await landSignedIn(page, '/zh/settings', watch);
    await expect(page).toHaveURL(/^http:\/\/localhost:\d+\/zh\/settings$/);
    await ctx.close();
  });
});
