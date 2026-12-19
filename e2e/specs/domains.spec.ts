// 公司域名 (/hr/domains): add a tenant domain, pending-verification state with
// its TXT record, invalid input, remove, and denial for non-admin roles.
// "检查所有权" performs a live DNS lookup, so it is not exercised here.
import type { Page } from '@playwright/test';

import { gotoReady } from '../support/finance-helpers';
import { expect, hrPath, test, trackPageErrors } from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

let hostname = '';

async function open(page: Page, companyId: string) {
  // Ready once the add form (admin) or the permission notice renders.
  await gotoReady(page, hrPath({ companyId }, '/hr/domains'), (p) =>
    p
      .getByRole('main')
      .getByRole('region', { name: '添加域名' })
      .or(p.getByRole('main').getByText('你需要管理此公司域名的权限。'))
  );
}

test('admin adds a domain and sees it pending verification', async ({
  as,
  suite,
}) => {
  hostname = `people-${suite.runId}.e2e-example.com`;
  const page = await as('admin');
  const errors = trackPageErrors(page);
  await open(page, suite.companyId);
  const main = page.getByRole('main');
  const form = main.getByRole('region', { name: '添加域名' });
  await form.getByRole('textbox', { name: '域名' }).fill(hostname);
  await form.getByRole('button', { name: '添加域名' }).click();

  const card = main.getByRole('article', { name: hostname });
  await expect(card).toBeVisible();
  await expect(card.getByText('待验证', { exact: true })).toBeVisible();
  await expect(card.getByText('所有权验证记录')).toBeVisible();
  await expect(card.getByText('TXT', { exact: true })).toBeVisible();
  // Not verified yet: cannot be enabled.
  await expect(card.getByRole('button', { name: '启用' })).toBeDisabled();
  await expect(card.getByRole('button', { name: '检查所有权' })).toBeEnabled();
  await expect(main.getByText('尚未添加域名。')).toHaveCount(0);

  // Survives a reload.
  await page.reload();
  await expect(main.getByRole('article', { name: hostname })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an invalid hostname is rejected and nothing is added', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  await open(page, suite.companyId);
  const main = page.getByRole('main');
  const form = main.getByRole('region', { name: '添加域名' });
  await form
    .getByRole('textbox', { name: '域名' })
    .fill('https://bad host/path');
  await form.getByRole('button', { name: '添加域名' }).click();
  await expect(main.getByRole('alert')).toContainText('请输入公开域名');
  await expect(main.getByRole('article')).toHaveCount(1);
});

test('admin removes the domain after confirming; audit history stays', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  await open(page, suite.companyId);
  const main = page.getByRole('main');
  const card = main.getByRole('article', { name: hostname });
  await card.getByRole('button', { name: '移除' }).click();
  const dialog = page.getByRole('dialog', { name: '移除此公司地址？' });
  await expect(dialog.getByText(hostname)).toBeVisible();
  // Cancel first: nothing changes.
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(card).toBeVisible();

  await card.getByRole('button', { name: '移除' }).click();
  await page
    .getByRole('dialog', { name: '移除此公司地址？' })
    .getByRole('button', { name: '确认' })
    .click();
  await expect(card).toHaveCount(0);
  await expect(main.getByText(/尚未添加域名/)).toBeVisible();

  await main.getByText('域名操作记录').click();
  await expect(main.getByText('已添加域名')).toBeVisible();
  await expect(main.getByText('已移除域名')).toBeVisible();
});

for (const role of ['hr', 'finance', 'caseworker'] as const)
  test(`${role} is denied domain management`, async ({ as, suite }) => {
    const page = await as(role);
    await open(page, suite.companyId);
    const main = page.getByRole('main');
    await expect(
      main
        .getByRole('status')
        .filter({ hasText: '你需要管理此公司域名的权限。' })
    ).toBeVisible();
    await expect(main.getByRole('region', { name: '添加域名' })).toHaveCount(0);
    const res = await page.request.post('/api/hr/tenant-domains', {
      data: {
        companyId: suite.companyId,
        action: 'add',
        hostname: `denied-${role}-${suite.runId}.e2e-example.com`,
      },
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);
  });
