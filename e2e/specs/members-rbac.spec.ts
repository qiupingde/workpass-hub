// Company members (add / change role / deactivate) and the role → sidebar
// matrix. Expectations are derived from src/config/hr/permissions.ts and
// sidebarLinkVisible() in src/blocks/hr/hr-shell-routing.ts for members
// that are not linked to a personnel profile (personId = null, so no
// "self" links), plus the workspace nav in workspace/navigation.tsx
// (foreman/employee only keep 工作台 there).
import { chooseOption, sidebar, test } from '../support/core-helpers';
import { expect, hrPath, type CompanyRole } from '../support/fixtures';

const TABS = [
  '工作台',
  '到期提醒',
  '人员档案',
  '申请办理',
  '工时管理',
  '工资与预支',
  '文件资料',
  '团队与工地',
  '变更日志',
] as const;
const LINKS = [
  '批量工时', // time.write
  '考勤与补卡', // time.read | time.write
  '工时上限与例外', // time.read | work_limits.*
  '计量与津贴', // work_quantities.manage | foreman
  '自动排班与计划工时', // schedule.manage | foreman
  '休假权益与账户', // leave.entitlement
  '个人公假日期', // holiday.manage
  '工资结算', // finance.read
  '排班计划与团队', // schedule.manage
  '工资更正', // finance.read
  '排班与工时模拟', // schedule.manage | foreman
  '请假申请与审批', // leave.approve
  '费用报销', // admin/hr/foreman + leave.approve, finance + finance.read
  '人脸考勤', // face.manage
  '工资银行批量导出', // bankExport.read
  '公司域名', // company.domains.manage
  '公司设置', // tenant.* | organization.manage
] as const;

const VISIBLE: Record<
  CompanyRole,
  { tabs: readonly string[]; links: readonly string[] }
> = {
  admin: { tabs: TABS, links: LINKS },
  hr: {
    tabs: TABS.filter((t) => t !== '工资与预支'),
    links: [
      '批量工时',
      '考勤与补卡',
      '工时上限与例外',
      '计量与津贴',
      '自动排班与计划工时',
      '休假权益与账户',
      '个人公假日期',
      '排班计划与团队',
      '排班与工时模拟',
      '请假申请与审批',
      '费用报销',
      '人脸考勤',
      '公司设置',
    ],
  },
  caseworker: {
    // team stays visible through member.read / tag.read.
    tabs: TABS.filter((t) => !['工时管理', '工资与预支'].includes(t)),
    links: ['请假申请与审批'],
  },
  finance: {
    // team stays visible through tag.read.
    tabs: TABS.filter((t) => !['到期提醒', '申请办理', '文件资料'].includes(t)),
    links: [
      '考勤与补卡',
      '工时上限与例外',
      '工资结算',
      '工资更正',
      '请假申请与审批',
      '费用报销',
      '工资银行批量导出',
    ],
  },
  foreman: {
    tabs: ['工作台'],
    links: [
      '批量工时',
      '考勤与补卡',
      '工时上限与例外',
      '计量与津贴',
      '自动排班与计划工时',
      '排班与工时模拟',
      '请假申请与审批',
      '费用报销',
    ],
  },
};

/** Pages a role may not use, opened directly by URL, and the state shown. */
const DENIED: Record<
  Exclude<CompanyRole, 'admin'>,
  { path: string; message: string }[]
> = {
  hr: [
    { path: '/hr-payroll-settlement', message: '当前账号无权查看此页面。' },
    {
      path: '/hr/bank-exports',
      message: '你没有执行此操作的权限，请联系公司管理员。',
    },
    { path: '/hr/domains', message: '你需要管理此公司域名的权限。' },
  ],
  caseworker: [
    { path: '/hr-payroll-settlement', message: '当前账号无权查看此页面。' },
    { path: '/hr/setup', message: '你没有管理公司配置的权限。' },
    {
      path: '/hr/bank-exports',
      message: '你没有执行此操作的权限，请联系公司管理员。',
    },
  ],
  finance: [
    { path: '/hr/setup', message: '你没有管理公司配置的权限。' },
    { path: '/hr/domains', message: '你需要管理此公司域名的权限。' },
    { path: '/hr-face', message: '请选择你具有人脸审核权限的公司。' },
  ],
  foreman: [
    { path: '/hr/setup', message: '你没有管理公司配置的权限。' },
    { path: '/hr-payroll-settlement', message: '当前账号无权查看此页面。' },
    {
      path: '/hr/bank-exports',
      message: '你没有执行此操作的权限，请联系公司管理员。',
    },
  ],
};

test.describe('company members', () => {
  test.describe.configure({ mode: 'serial' });

  test('admin adds a registered account by email with a role', async ({
    as,
    suite,
  }) => {
    const page = await as('admin');
    await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }));
    const main = page.getByRole('main');
    await main.getByRole('button', { name: '添加已有账号' }).click();
    const dialog = page.getByRole('dialog', { name: '添加已有账号' });

    // An email without an account is rejected.
    await dialog
      .getByRole('textbox', { name: '已注册邮箱 *' })
      .fill(`nobody-${suite.runId}@example.test`);
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(
      page.getByText('没有账号使用这个邮箱，请改为新建账号。').first()
    ).toBeVisible();
    await expect(dialog).toBeVisible();

    await dialog
      .getByRole('textbox', { name: '已注册邮箱 *' })
      .fill(suite.loner.email);
    await chooseOption(dialog, '角色', '申请办理人员');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    const row = main.getByRole('row').filter({ hasText: suite.loner.email });
    await expect(row).toContainText('申请办理人员');
    await expect(row).toContainText('有效 / 在职');

    // The added account now works in this company with that role.
    const member = await as('loner');
    await member.goto(hrPath(suite));
    const banner = member.getByRole('banner');
    await expect(banner.getByText(suite.companyName)).toBeVisible();
    await expect(
      banner.getByText('申请办理人员', { exact: true })
    ).toBeVisible();
    await expect(
      sidebar(member).getByRole('button', { name: '工资与预支' })
    ).toHaveCount(0);
  });

  test('admin changes the member role', async ({ as, suite }) => {
    const page = await as('admin');
    await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }));
    const main = page.getByRole('main');
    const row = main.getByRole('row').filter({ hasText: suite.loner.email });
    await row.getByRole('button', { name: '编辑' }).click();
    const dialog = page.getByRole('dialog', { name: '维护权限' });
    await expect(
      dialog.getByRole('textbox', { name: /已注册邮箱/ })
    ).toBeDisabled();
    await chooseOption(dialog, '角色', '财务');
    await dialog
      .getByRole('textbox', { name: /本次修改原因/ })
      .fill('E2E move to finance');
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('财务');

    const member = await as('loner');
    await member.goto(hrPath(suite));
    await expect(
      member.getByRole('banner').getByText('财务', { exact: true })
    ).toBeVisible();
    const nav = sidebar(member);
    await expect(nav.getByRole('button', { name: '工资与预支' })).toBeVisible();
    await expect(nav.getByRole('button', { name: '申请办理' })).toHaveCount(0);

    // The role change is in the audit log with its reason.
    await page.goto(hrPath(suite, '/hr', { tab: 'audit' }));
    await expect(main.getByText('E2E move to finance').first()).toBeVisible();
  });

  test('admin deactivates the member, who then loses company access', async ({
    as,
    suite,
  }) => {
    const page = await as('admin');
    await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }));
    const main = page.getByRole('main');
    const row = main.getByRole('row').filter({ hasText: suite.loner.email });
    await row.getByRole('button', { name: '编辑' }).click();
    const dialog = page.getByRole('dialog', { name: '维护权限' });
    // The role combobox takes focus and opens its list; close it first.
    await dialog.getByRole('combobox', { name: '角色' }).press('Escape');
    await dialog.getByRole('radio', { name: '已停用 / 非在职' }).click();
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('已停用 / 非在职');

    const member = await as('loner');
    await member.goto(hrPath(suite));
    await expect(
      member.getByRole('banner').getByText(suite.companyName)
    ).toHaveCount(0);
    await expect(member.getByRole('main').getByText('人员档案')).toHaveCount(0);
    await expect(
      sidebar(member).getByRole('button', { name: '变更日志' })
    ).toHaveCount(0);
  });

  test('non-admins cannot manage members', async ({ as, suite }) => {
    const page = await as('hr');
    await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }));
    const main = page.getByRole('main');
    await expect(
      main.getByRole('row').filter({ hasText: suite.actors.admin.email })
    ).toBeVisible();
    await expect(
      main.getByRole('button', { name: '添加已有账号' })
    ).toHaveCount(0);
    await expect(main.getByRole('button', { name: '新建账号' })).toHaveCount(0);
    await expect(main.getByRole('button', { name: '编辑' })).toHaveCount(0);
  });
});

test.describe('RBAC matrix', () => {
  for (const role of Object.keys(VISIBLE) as CompanyRole[]) {
    test(`${role}: sidebar entries follow the role permissions`, async ({
      as,
      suite,
    }) => {
      const page = await as(role);
      await page.goto(hrPath(suite));
      const nav = sidebar(page);
      await expect(nav.getByRole('button', { name: '工作台' })).toBeVisible();
      const expected = VISIBLE[role];
      for (const tab of TABS)
        await expect(
          nav.getByRole('button', { name: tab, exact: true }),
          `${role} tab ${tab}`
        ).toHaveCount(expected.tabs.includes(tab) ? 1 : 0);
      for (const link of LINKS)
        await expect(
          nav.getByRole('link', { name: link, exact: true }),
          `${role} link ${link}`
        ).toHaveCount(expected.links.includes(link) ? 1 : 0);
      // Exact set: nothing beyond the matrix is offered.
      await expect(nav.getByRole('link')).toHaveCount(expected.links.length);
    });
  }

  for (const [role, pages] of Object.entries(DENIED) as [
    Exclude<CompanyRole, 'admin'>,
    { path: string; message: string }[],
  ][]) {
    test(`${role}: pages outside the role show a no-permission state`, async ({
      as,
      suite,
    }) => {
      const page = await as(role);
      for (const { path, message } of pages) {
        await page.goto(hrPath(suite, path));
        await expect(
          page.getByRole('main').getByText(message),
          `${role} ${path}`
        ).toBeVisible();
      }
    });
  }

  test('workspace tabs opened by URL show no data the role cannot read', async ({
    as,
    suite,
  }) => {
    // finance has neither member.read nor site.read.
    const page = await as('finance');
    await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }));
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(main.getByText(suite.actors.admin.email)).toHaveCount(0);
    await expect(main.getByRole('table')).toHaveCount(0);
    await expect(
      main.getByRole('button', { name: '添加已有账号' })
    ).toHaveCount(0);
    await expect(main.getByRole('button', { name: '新建账号' })).toHaveCount(0);
    // The members list is not even in the workspace payload.
    const ws = await page.request.get(
      `/api/hr/workspace?companyId=${suite.companyId}`
    );
    const body = await ws.text();
    expect(body).not.toContain(suite.actors.admin.email);

    // caseworker cannot see sites.
    const cw = await as('caseworker');
    await cw.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'sites' }));
    await expect(
      cw.getByRole('main').getByRole('button', { name: /新建工地|添加工地/ })
    ).toHaveCount(0);
    await expect(cw.getByRole('main').getByRole('table')).toHaveCount(0);
  });
});
