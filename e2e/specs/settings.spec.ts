// User settings area (/settings/*) for a seeded company account: overview,
// profile edit, API keys, billing, credits, payments and support tickets.
import { expect, test, trackPageErrors } from '../support/fixtures';
import { appMain, gotoApp } from '../support/platform-helpers';

test.describe.configure({ mode: 'serial' });

const NAV = [
  ['概览', '/zh/settings', '设置'],
  ['账单', '/zh/settings/billing', '账单'],
  ['付款记录', '/zh/settings/payments', '付款记录'],
  ['额度明细', '/zh/settings/credits', '额度明细'],
  ['API 密钥', '/zh/settings/apikeys', 'API 密钥'],
  ['工单支持', '/zh/settings/tickets', '工单支持'],
  ['个人资料', '/zh/settings/profile', '个人资料'],
] as const;

test('overview greets the user and the sidebar reaches every page', async ({
  as,
  suite,
}) => {
  const page = await as('caseworker');
  const errors = trackPageErrors(page);
  await gotoApp(page, '/zh/settings');
  const main = appMain(page);
  await expect(
    main.getByRole('heading', { name: '设置', level: 1 })
  ).toBeVisible();
  await expect(
    main.getByText(`欢迎回来，${suite.actors.caseworker.name}`)
  ).toBeVisible();
  await expect(main.getByText('免费版')).toBeVisible();

  const sidebar = page.locator('[data-sidebar="sidebar"]').first();
  for (const [label, url, heading] of NAV) {
    await sidebar.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(url.replace(/\//g, '\\/') + '$'));
    await expect(
      appMain(page).getByRole('heading', { name: heading, level: 1 })
    ).toBeVisible();
  }
  // Signed-in user identity is shown in the sidebar footer.
  await expect(
    page.getByRole('button', {
      name: new RegExp(suite.actors.caseworker.email),
    })
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('profile: edit the display name and save', async ({ as, suite }) => {
  const page = await as('caseworker');
  const errors = trackPageErrors(page);
  await gotoApp(page, '/zh/settings/profile');
  const main = appMain(page);
  await expect(
    main.getByRole('heading', { name: '个人资料', level: 1 })
  ).toBeVisible();
  const name = main.getByLabel('姓名');
  await expect(name).toHaveValue(suite.actors.caseworker.name);
  // Email is read-only.
  await expect(main.getByLabel('邮箱')).toBeDisabled();
  await expect(main.getByLabel('邮箱')).toHaveValue(
    suite.actors.caseworker.email
  );

  const renamed = `E2E Renamed ${suite.runId}`;
  await name.fill(renamed);
  await main.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('设置已保存')).toBeVisible();

  // Persisted server-side and reflected after a reload.
  await gotoApp(page, '/zh/settings/profile');
  await expect(appMain(page).getByLabel('姓名')).toHaveValue(renamed);
  const info = await (await page.request.get('/api/user/info')).json();
  expect(info.data.name).toBe(renamed);

  // Restore the seeded name for the rest of the file.
  await appMain(page).getByLabel('姓名').fill(suite.actors.caseworker.name);
  await appMain(page).getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('设置已保存')).toBeVisible();
  expect(errors).toEqual([]);
});

test('API keys: create, list, then delete', async ({ as, suite }) => {
  const page = await as('caseworker');
  const errors = trackPageErrors(page);
  await gotoApp(page, '/zh/settings/apikeys');
  const main = appMain(page);
  await expect(
    main.getByText('还没有 API 密钥，创建一个开始使用。')
  ).toBeVisible();

  const title = `e2e-key-${suite.runId}`;
  await main.getByRole('button', { name: '创建密钥' }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByText('创建 API 密钥')).toBeVisible();
  await dialog.getByLabel('密钥名称').fill(title);
  await dialog.getByRole('button', { name: '创建', exact: true }).click();

  // The secret is shown exactly once.
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('API 密钥已创建')).toBeVisible();
  await expect(
    dialog.getByText('请立即复制你的密钥，关闭后将无法再次查看。')
  ).toBeVisible();
  const secret = await dialog.getByRole('textbox').inputValue();
  expect(secret.length).toBeGreaterThan(16);
  await dialog.getByRole('button', { name: '完成' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const row = main.getByRole('row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText('从未使用');
  await expect(main.getByText('共 1 条记录')).toBeVisible();

  // Delete it.
  await row.getByRole('button').last().click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('删除 API 密钥？')).toBeVisible();
  await expect(dialog).toContainText(title);
  await dialog.getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('密钥已删除')).toBeVisible();
  await expect(main.getByRole('row').filter({ hasText: title })).toHaveCount(0);
  await expect(
    appMain(page).getByText('还没有 API 密钥，创建一个开始使用。')
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('overview counts the active API keys', async ({ as, suite }) => {
  // Regression (fixed 2026-11-23): the card read `.length` of the paged
  // `{ items, total }` response and always showed "—".
  const page = await as('hr');
  const created = await page.request.post('/api/apikeys', {
    data: { title: `e2e-count-${suite.runId}` },
  });
  const key = (await created.json()).data;
  try {
    await gotoApp(page, '/zh/settings');
    const card = appMain(page).getByText('活跃密钥').locator('..');
    await expect(card.locator('.text-2xl')).toHaveText('1', { timeout: 5000 });
  } finally {
    await page.request.delete(`/api/apikeys?id=${key.id}`);
  }
});

test('API keys are private to their owner', async ({ as, suite, request }) => {
  const owner = await as('finance');
  const title = `e2e-private-${suite.runId}`;
  const created = await owner.request.post('/api/apikeys', {
    data: { title },
  });
  expect((await created.json()).code).toBe(0);

  const other = await as('caseworker');
  await gotoApp(other, '/zh/settings/apikeys');
  await expect(appMain(other).getByRole('table')).toBeVisible();
  await expect(appMain(other).getByText(title)).toHaveCount(0);
  const list = await (await other.request.get('/api/apikeys')).json();
  expect(JSON.stringify(list)).not.toContain(title);

  const anon = await request.get('/api/apikeys');
  expect(JSON.stringify(await anon.json())).not.toContain(title);
});

test('billing, credits and payments render empty states', async ({ as }) => {
  const page = await as('caseworker');
  const errors = trackPageErrors(page);

  await gotoApp(page, '/zh/settings/billing');
  let main = appMain(page);
  await expect(
    main.getByRole('heading', { name: '账单', level: 1 })
  ).toBeVisible();
  await expect(main.getByText('当前订阅')).toBeVisible();
  await expect(main.getByRole('link', { name: '调整套餐' })).toHaveAttribute(
    'href',
    /\/zh\/pricing/
  );
  await expect(main.getByText('暂无活跃订阅')).toBeVisible();
  for (const tab of ['活跃', '已取消', '全部'])
    await main.getByRole('button', { name: tab, exact: true }).click();
  await expect(main.getByText('共 0 条记录')).toBeVisible();

  await gotoApp(page, '/zh/settings/credits');
  main = appMain(page);
  await expect(
    main.getByRole('heading', { name: '额度明细', level: 1 })
  ).toBeVisible();
  await expect(main.getByText('余额', { exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: '购买额度' })).toBeVisible();
  await main.getByRole('button', { name: '获得', exact: true }).click();
  await main.getByRole('button', { name: '消耗', exact: true }).click();
  await expect(main.getByText('暂无额度记录')).toBeVisible();

  await gotoApp(page, '/zh/settings/payments');
  main = appMain(page);
  await expect(
    main.getByRole('heading', { name: '付款记录', level: 1 })
  ).toBeVisible();
  for (const tab of ['单次购买', '订阅', '续订', '全部'])
    await main.getByRole('button', { name: tab, exact: true }).click();
  await expect(main.getByText('暂无付款记录')).toBeVisible();
  await expect(
    main.getByRole('columnheader', { name: '订单号' })
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('tickets: submit a support ticket and see it listed', async ({
  as,
  suite,
}) => {
  const page = await as('caseworker');
  const errors = trackPageErrors(page);
  await gotoApp(page, '/zh/settings/tickets');
  const main = appMain(page);
  await expect(main.getByText('暂无工单')).toBeVisible();

  // Empty form is rejected client-side.
  await main.getByRole('button', { name: '提交工单' }).click();
  let dialog = page.getByRole('dialog');
  await expect(
    dialog.getByText('描述你遇到的问题,我们会尽快回复')
  ).toBeVisible();
  await dialog.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.getByText('请填写标题和问题描述')).toBeVisible();

  const title = `E2E ticket ${suite.runId}`;
  await dialog.getByLabel('标题').fill(title);
  await dialog
    .getByLabel('问题描述')
    .fill('Payslip PDF does not open on my phone.');
  await dialog.getByRole('button', { name: '提交', exact: true }).click();
  await expect(page.getByText('工单已提交')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const row = main.getByRole('row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText('待处理');

  // Open the conversation.
  await row.getByRole('button', { name: title }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(title);
  await expect(dialog).toContainText('Payslip PDF does not open on my phone.');
  await expect(dialog.getByPlaceholder('输入回复内容…')).toBeVisible();
  await page.keyboard.press('Escape');

  // Another user does not see it.
  const other = await as('finance');
  await gotoApp(other, '/zh/settings/tickets');
  await expect(appMain(other).getByRole('table')).toBeVisible();
  await expect(appMain(other).getByText(title)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('contact support widget is available in settings', async ({ as }) => {
  const page = await as('caseworker');
  await gotoApp(page, '/zh/settings');
  await expect(page.getByRole('button', { name: '联系客服' })).toBeVisible();
});
