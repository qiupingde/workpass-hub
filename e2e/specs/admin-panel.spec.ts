// Platform admin panel (/admin/*), signed in as the rbac:init super admin:
// every page renders, cheap CRUD (role + permissions, category, post,
// invite codes, ticket reply), and company admins are kept out.
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';

import { expect, test, trackPageErrors } from '../support/fixtures';
import {
  anonContext,
  appMain,
  gotoApp,
  signInPlatformAdmin,
} from '../support/platform-helpers';

test.describe.configure({ mode: 'serial' });

const tag = randomUUID().slice(0, 6);
let admin: BrowserContext;

test.beforeAll(async ({ browser }) => {
  admin = await anonContext(browser);
  await signInPlatformAdmin(admin);
});
test.afterAll(async () => {
  await admin?.close();
});

async function adminPage(path: string) {
  const page = await admin.newPage();
  const errors = trackPageErrors(page);
  await gotoApp(page, path);
  return { page, errors, main: appMain(page) };
}

async function expectHeading(page: Page, name: string) {
  await expect(
    appMain(page).getByRole('heading', { name, level: 1 })
  ).toBeVisible();
}

const PAGES = [
  ['/zh/admin', '管理后台', '总用户数'],
  ['/zh/admin/users', '用户管理', '注册时间'],
  ['/zh/admin/roles', '角色管理', 'super_admin'],
  ['/zh/admin/permissions', '权限管理', 'admin.access'],
  ['/zh/admin/posts', '文章管理', '标识'],
  ['/zh/admin/categories', '分类管理', '标识'],
  ['/zh/admin/credits', '积分管理', '交易单号'],
  ['/zh/admin/payments', '支付管理', '订单号'],
  ['/zh/admin/subscriptions', '订阅管理', '订阅号'],
  ['/zh/admin/invite-codes', '邀请码', '邀请码'],
  ['/zh/admin/tickets', '工单管理', '最新回复'],
  ['/zh/admin/settings', '系统设置', '应用名称'],
  ['/zh/admin/agent', '智能体接入', '新建智能体'],
] as const;

for (const [path, heading, marker] of PAGES)
  test(`${path} renders for the platform admin`, async () => {
    const { page, errors, main } = await adminPage(path);
    await expect(page).toHaveURL(new RegExp(path.replace(/\//g, '\\/') + '$'));
    await expectHeading(page, heading);
    await expect(main.getByText(marker, { exact: true }).first()).toBeVisible();
    expect(errors).toEqual([]);
    await page.close();
  });

test('sidebar groups link every admin section', async () => {
  const { page, errors } = await adminPage('/zh/admin');
  const sidebar = page.locator('[data-sidebar="sidebar"]').first();
  for (const [group, items] of [
    ['权限管理', ['用户', '邀请码', '角色', '权限']],
    ['支付与积分', ['支付', '订阅', '积分']],
    ['内容管理', ['分类', '文章', '工单管理']],
  ] as const) {
    const button = sidebar.getByRole('button', { name: group });
    if ((await button.getAttribute('aria-expanded')) !== 'true')
      await button.click();
    for (const item of items)
      await expect(
        sidebar.getByRole('link', { name: item, exact: true })
      ).toBeVisible();
  }
  await sidebar.getByRole('link', { name: '分类', exact: true }).click();
  await expect(page).toHaveURL(/\/zh\/admin\/categories$/);
  await sidebar.getByRole('link', { name: '设置', exact: true }).click();
  await expect(page).toHaveURL(/\/zh\/admin\/settings$/);
  expect(errors).toEqual([]);
  await page.close();
});

test('users: search a seeded account and open its detail page', async ({
  suite,
}) => {
  const { page, errors, main } = await adminPage('/zh/admin/users');
  const loner = suite.loner;
  await main.getByPlaceholder('邮箱 / 姓名 / 用户编号').fill(loner.email);
  const link = main.getByRole('link', { name: new RegExp(loner.email) });
  await expect(link).toBeVisible();
  await expect(main.getByRole('row')).toHaveCount(2); // header + match
  await link.click();
  await expect(page).toHaveURL(`/zh/admin/users/${loner.id}`);
  await expectHeading(page, loner.name);
  await expect(appMain(page).getByText(loner.email).first()).toBeVisible();
  await expect(appMain(page).getByText('积分余额')).toBeVisible();
  await expect(appMain(page).getByText('注册来源')).toBeVisible();
  await appMain(page).getByRole('link', { name: '返回用户列表' }).click();
  await expect(page).toHaveURL(/\/zh\/admin\/users$/);
  expect(errors).toEqual([]);
  await page.close();
});

test('users/$id for an unknown id does not crash', async () => {
  const { page, errors } = await adminPage('/zh/admin/users/no-such-user-e2e');
  await expect(appMain(page)).toBeVisible();
  await expect(
    appMain(page).getByRole('heading', { name: 'E2E', level: 1 })
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.close();
});

test('roles: create a role, grant it a permission, then delete it', async () => {
  const { page, errors, main } = await adminPage('/zh/admin/roles');
  const name = `e2e_role_${tag}`;
  await main.getByRole('button', { name: '创建角色' }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByText('创建新角色')).toBeVisible();
  await dialog.getByLabel('名称').fill(name);
  await dialog.getByLabel('标题').fill(`E2E Role ${tag}`);
  await dialog.getByLabel('描述').fill('Created by admin-panel.spec');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('角色已创建')).toBeVisible();

  const row = main.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText(`E2E Role ${tag}`);

  // Permissions dialog (first action button): grant "Read Users".
  await row.getByRole('button').nth(0).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('管理角色权限')).toBeVisible();
  const readUsers = dialog
    .locator('label')
    .filter({ hasText: 'admin.users.read' });
  await expect(readUsers.getByRole('checkbox')).not.toBeChecked();
  await readUsers.getByRole('checkbox').click();
  await expect(readUsers.getByRole('checkbox')).toBeChecked();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('权限已更新')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Reopen: the grant persisted, and nothing else was ticked.
  await row.getByRole('button').nth(0).click();
  dialog = page.getByRole('dialog');
  await expect(readUsers.getByRole('checkbox')).toBeChecked();
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await dialog.getByRole('button', { name: '取消' }).click();

  // Delete (clean up).
  await row.getByRole('button').nth(2).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('删除角色')).toBeVisible();
  await dialog.getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('角色已删除')).toBeVisible();
  await expect(main.getByRole('row').filter({ hasText: name })).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.close();
});

test('permissions: search filters the list', async () => {
  const { page, errors, main } = await adminPage('/zh/admin/permissions');
  await main.getByPlaceholder('搜索...').fill('admin.users.read');
  await expect(
    main.getByRole('row').filter({ hasText: 'admin.users.read' })
  ).toBeVisible();
  await expect(
    main.getByRole('row').filter({ hasText: 'admin.access' })
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.close();
});

const categorySlug = `e2e-cat-${tag}`;
const categoryTitle = `E2E 分类 ${tag}`;

test('categories: create a category', async () => {
  const { page, errors, main } = await adminPage('/zh/admin/categories');
  await main.getByRole('button', { name: '创建分类' }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByText('创建新分类')).toBeVisible();
  await dialog.getByLabel('标识').fill(categorySlug);
  await dialog.getByLabel('标题').fill(categoryTitle);
  await dialog.getByLabel('描述').fill('Created by admin-panel.spec');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('分类已创建')).toBeVisible();

  const row = main.getByRole('row').filter({ hasText: categorySlug });
  await expect(row).toContainText(categoryTitle);
  await expect(row).toContainText('Created by admin-panel.spec');
  expect(errors).toEqual([]);
  await page.close();
});

for (const [path, rowText, fieldLabel, expected] of [
  ['/zh/admin/roles', 'viewer', '名称', 'viewer'],
  ['/zh/admin/categories', categorySlug, '标识', categorySlug],
] as const)
  test(`${path}: the edit dialog opens prefilled`, async () => {
    // Regression (fixed 2026-11-23): edit dialogs on /admin/roles,
    // /admin/categories, /admin/posts and /admin/payments opened empty:
    // editForm.reset({...row}) also replaced the form defaults, so the next
    // render's useForm update wiped the values. Now reset keeps defaults.
    const { page, main } = await adminPage(path);
    const row = main.getByRole('row').filter({ hasText: rowText }).first();
    // Edit is the pencil button: 2nd of 3 on roles, 1st of 2 on categories.
    await row
      .getByRole('button')
      .nth(path.endsWith('roles') ? 1 : 0)
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/编辑/).first()).toBeVisible();
    try {
      await expect(dialog.getByLabel(fieldLabel)).toHaveValue(expected, {
        timeout: 3000,
      });
    } finally {
      await dialog.getByRole('button', { name: '取消' }).click();
      await page.close();
    }
  });

test('posts: create a published post, see it on the blog, then delete', async ({
  browser,
}) => {
  const { page, errors, main } = await adminPage('/zh/admin/posts');
  const slug = `e2e-post-${tag}`;
  const title = `E2E 文章 ${tag}`;
  await main.getByRole('button', { name: '创建文章' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('创建新文章')).toBeVisible();
  await dialog.getByLabel('标识').fill(slug);
  await dialog.getByLabel('标题').fill(title);
  await dialog.getByLabel('描述').fill('An e2e post.');
  await dialog.getByLabel('作者').fill('E2E Bot');
  // Category and status are the two selects, in that order.
  await dialog.getByRole('combobox').nth(0).click();
  await page.getByRole('option', { name: categoryTitle }).click();
  await dialog.getByRole('combobox').nth(1).click();
  await page.getByRole('option', { name: '已发布' }).click();
  await dialog.locator('[contenteditable="true"]').fill('Hello from e2e.');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('文章已创建')).toBeVisible();

  const row = main.getByRole('row').filter({ hasText: slug });
  await expect(row).toContainText(title);
  // The status badge shows the raw value ("published"), not the localised
  // label (已发布) used by the filter tabs; accept either.
  await expect(row).toContainText(/已发布|published/);
  await main.getByRole('button', { name: '草稿', exact: true }).click();
  await expect(main.getByRole('row').filter({ hasText: slug })).toHaveCount(0);
  await main.getByRole('button', { name: '已发布', exact: true }).click();
  await expect(row).toBeVisible();

  // Visible to anonymous readers.
  const anon = await anonContext(browser);
  const reader = await anon.newPage();
  const res = await gotoApp(reader, `/zh/blog/${slug}`);
  expect(res?.status()).toBe(200);
  await expect(
    reader.getByRole('article').getByRole('heading', { name: title })
  ).toBeVisible();
  await expect(reader.getByText('Hello from e2e.')).toBeVisible();

  // Delete it again so the public blog is unchanged.
  await main.getByRole('button', { name: '全部', exact: true }).click();
  await main
    .getByRole('row')
    .filter({ hasText: slug })
    .getByRole('button')
    .last()
    .click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText('删除文章')).toBeVisible();
  await confirm.getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('文章已删除')).toBeVisible();
  const gone = await gotoApp(reader, `/zh/blog/${slug}`);
  expect(gone?.status()).toBe(404);
  await anon.close();
  expect(errors).toEqual([]);
  await page.close();
});

test('categories: delete the e2e category', async () => {
  const { page, errors, main } = await adminPage('/zh/admin/categories');
  const row = main.getByRole('row').filter({ hasText: categorySlug });
  await row.getByRole('button').last().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('确定要删除此分类吗？')).toBeVisible();
  await dialog.getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('分类已删除')).toBeVisible();
  await expect(
    main.getByRole('row').filter({ hasText: categorySlug })
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.close();
});

test('invite codes: generate a batch, validate one, delete one', async ({
  request,
}) => {
  const { page, errors, main } = await adminPage('/zh/admin/invite-codes');
  const note = `e2e-invite-${tag}`;
  await main.getByRole('button', { name: '新建邀请码' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('创建邀请码')).toBeVisible();
  await dialog.getByRole('spinbutton').nth(0).fill('2'); // count
  await dialog.getByPlaceholder('用于内部参考的备注信息').fill(note);
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await expect(page.getByText('邀请码创建成功')).toBeVisible();

  await main.getByPlaceholder('邀请码 / 备注 / 使用者邮箱').fill(note);
  const rows = main.getByRole('row').filter({ hasText: note });
  await expect(rows).toHaveCount(2);

  const code = (await rows.first().getByRole('cell').first().innerText())
    .split('\n')[0]
    .trim();
  expect(code).toMatch(/^[A-Za-z0-9-]{6,}$/);
  const valid = await request.post('/api/invite-codes/validate', {
    data: { code },
  });
  expect((await valid.json()).code).toBe(0);
  const bogus = await request.post('/api/invite-codes/validate', {
    data: { code: `NOPE${tag}` },
  });
  expect((await bogus.json()).code).not.toBe(0);

  await main.getByRole('button', { name: '可用', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await rows.first().getByRole('button').last().click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText('确认删除邀请码?')).toBeVisible();
  await confirm.getByRole('button', { name: '删除' }).click();
  await expect(page.getByText('邀请码已删除')).toBeVisible();
  await expect(rows).toHaveCount(1);
  expect(errors).toEqual([]);
  await page.close();
});

test('tickets: a user ticket shows up and the admin replies', async ({
  as,
  suite,
}) => {
  const user = await as('hr');
  const title = `E2E admin ticket ${tag}`;
  const created = await user.request.post('/api/tickets', {
    data: { title, content: 'Cannot download my payslip.', attachments: [] },
  });
  expect((await created.json()).code).toBe(0);

  const { page, errors, main } = await adminPage('/zh/admin/tickets');
  await main.getByPlaceholder('标题 / 邮箱 / 姓名 / 编号').fill(title);
  const row = main.getByRole('row').filter({ hasText: title });
  await expect(row).toContainText('待处理');
  await expect(row).toContainText(suite.actors.hr.email);
  await row.getByRole('button', { name: title }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Cannot download my payslip.');
  await dialog
    .getByPlaceholder('输入回复内容…')
    .fill('Please try again from the payslip tab.');
  await dialog.getByRole('button', { name: '发送回复' }).click();
  await expect(page.getByText('回复已发送')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toContainText('处理中');

  // The user sees the reply in their own ticket list.
  await gotoApp(user, '/zh/settings/tickets');
  const mine = appMain(user).getByRole('row').filter({ hasText: title });
  await expect(mine).toContainText('处理中');
  await expect(mine).toContainText('Please try again from the payslip tab.');
  expect(errors).toEqual([]);
  await page.close();
});

test('settings: every configuration tab renders (no save)', async () => {
  const { page, errors, main } = await adminPage('/zh/admin/settings');
  await expect(main.getByLabel('应用名称')).toHaveValue('WorkPass Hub');
  const nav = main.getByRole('navigation');
  for (const tab of [
    '认证',
    '支付',
    '邮件',
    '存储',
    'AI',
    '统计',
    '广告',
    '客服',
    '通知',
    '自定义',
    '常规',
  ]) {
    await nav.getByRole('button', { name: tab, exact: true }).click();
    await expect(main.getByRole('button', { name: '保存' })).toBeVisible();
  }
  await expect(main.getByLabel('应用名称')).toBeVisible();
  expect(errors).toEqual([]);
  await page.close();
});

test('agent: accounts, connection and audit tabs render', async () => {
  const { page, errors, main } = await adminPage('/zh/admin/agent');
  await expect(main.getByRole('link', { name: '管理角色 →' })).toHaveAttribute(
    'href',
    '/zh/admin/roles'
  );
  await main.getByRole('button', { name: '接入方式' }).click();
  await expect(page).toHaveURL(/\/zh\/admin\/agent\?tab=connect$/);
  await expect(main.getByText('快速开始')).toBeVisible();
  await main.getByRole('tab', { name: 'MCP' }).click();
  await expect(main.getByText('MCP 地址（Streamable HTTP）：')).toBeVisible();
  await expect(main.getByRole('button', { name: '新建智能体' })).toHaveCount(0);
  await main.getByRole('button', { name: '操作日志' }).click();
  await expect(page).toHaveURL(/\?tab=logs$/);
  await main.getByRole('button', { name: '智能体账号' }).click();
  await expect(page).toHaveURL(/\/zh\/admin\/agent$/);
  await expect(main.getByRole('button', { name: '新建智能体' })).toBeVisible();
  expect(errors).toEqual([]);
  await page.close();
});

test.describe('access control', () => {
  for (const role of ['admin', 'hr'] as const)
    test(`company ${role} (no platform role) is denied /admin`, async ({
      as,
    }) => {
      const page = await as(role);
      for (const path of [
        '/zh/admin',
        '/zh/admin/users',
        '/zh/admin/settings',
      ]) {
        await gotoApp(page, path);
        await expect(page).toHaveURL(/\/zh\/settings$/);
        await expect(
          appMain(page).getByRole('heading', { name: '设置', level: 1 })
        ).toBeVisible();
        await expect(page.getByText('管理后台')).toHaveCount(0);
      }
      for (const api of [
        '/api/admin/users',
        '/api/admin/roles',
        '/api/admin/config',
        '/api/admin/invite-codes',
      ]) {
        const res = await page.request.get(api);
        expect(res.status(), api).toBe(403);
      }
    });
});
