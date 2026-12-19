// Company workspace: no self-service creation, company settings, and
// switching between companies for a member of two.
import { addMembers, chooseOption, test } from '../support/core-helpers';
import { E2E_ORIGIN } from '../support/env';
import { expect, hrPath, seedSuite } from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

test('a company-less account cannot create a company workspace', async ({
  as,
  suite,
}) => {
  // Companies (and their first admin) are created by the platform super
  // admin in /admin/companies; see provisioning.spec.ts.
  const page = await as('loner');
  await page.goto('/zh/hr');
  const main = page.getByRole('main');
  await expect(
    page.getByRole('banner').getByRole('button', { name: '刷新' })
  ).toBeVisible();
  await expect(page.getByRole('banner').getByText('管理员')).toHaveCount(0);

  // The command API refuses company.create for an ordinary account.
  const res = await page.request.post('/api/hr/command', {
    headers: { Origin: E2E_ORIGIN, 'Content-Type': 'application/json' },
    data: {
      action: 'company.create',
      data: { name: `E2E Self-made Co ${suite.runId}`, uen: '202611111A' },
    },
  });
  const body = await res.json().catch(() => ({}));
  expect(
    !res.ok() || body.code !== 0,
    `company.create should be refused, got ${res.status()} ${JSON.stringify(body).slice(0, 200)}`
  ).toBe(true);
  const ws = await (await page.request.get('/api/hr/workspace')).json();
  expect(ws.data.companies).toHaveLength(0);

  // And the UI offers no way to do it.
  await page.reload();
  await expect(
    page.getByRole('button', { name: '创建公司工作空间' })
  ).toHaveCount(0);
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
});

test('admin edits company name, UEN and CPF Submission Number; changes persist', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  await page.goto(
    hrPath(suite, '/hr', { tab: 'team', teamTab: 'companySettings' })
  );
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '公司设置', level: 2 })
  ).toBeVisible();
  await main.getByRole('button', { name: '修改公司资料' }).click();
  const dialog = page.getByRole('dialog', { name: '修改公司资料' });
  const renamed = `${suite.companyName} Renamed`;
  await dialog.getByRole('textbox', { name: /公司名称/ }).fill(renamed);
  await dialog
    .getByRole('textbox', { name: '企业注册号 UEN' })
    .fill('202699999Z');
  await dialog
    .getByRole('textbox', { name: '雇主 CPF 编号' })
    .fill('202699999Z-PTE-09');
  await dialog
    .getByRole('textbox', { name: /修改原因/ })
    .fill('E2E company rename');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeHidden();

  await page.reload();
  const dd = main.getByRole('definition');
  await expect(dd.filter({ hasText: renamed })).toBeVisible();
  await expect(dd.filter({ hasText: /^202699999Z$/ })).toBeVisible();
  await expect(dd.filter({ hasText: '202699999Z-PTE-09' })).toBeVisible();
  await expect(page.getByRole('banner').getByText(renamed)).toBeVisible();

  // The company setup page reads the same saved identity.
  await page.goto(hrPath(suite, '/hr/setup'));
  await expect(
    page.getByRole('main').getByRole('heading', { name: renamed, level: 2 })
  ).toBeVisible();

  // The change is audited with the reason.
  await page.goto(hrPath(suite, '/hr', { tab: 'audit' }));
  await expect(main.getByText('E2E company rename').first()).toBeVisible();
});

test('a member of two companies switches company in the banner', async ({
  as,
  suite,
}) => {
  // A second, independently seeded company; the suite's hr account is added
  // to it as 管理员 server-side (company creation is not a UI flow).
  const second = seedSuite('company-onboarding-second');
  addMembers(second, [{ email: suite.actors.hr.email, role: 'admin' }]);

  const page = await as('hr');
  await page.goto(hrPath(suite));
  const banner = page.getByRole('banner');
  const switcher = banner.getByRole('combobox', { name: '选择公司' });
  await expect(switcher).toHaveValue(/E2E company-onboarding/);
  await expect(banner.getByText('人事', { exact: true })).toBeVisible();
  const main = page.getByRole('main');
  const nav = page.getByRole('complementary', { name: '工作空间' });
  // hr has no finance access in the suite company.
  await expect(nav.getByRole('button', { name: '工资与预支' })).toHaveCount(0);

  // Switch to the second company: role, navigation and data follow.
  await chooseOption(banner, '选择公司', second.companyName);
  await expect(switcher).toHaveValue(second.companyName);
  await expect(banner.getByText('管理员', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp('companyId=' + second.companyId));
  await expect(nav.getByRole('button', { name: '工资与预支' })).toBeVisible();
  await nav.getByRole('button', { name: '团队与工地' }).click();
  await nav.getByRole('button', { name: '团队成员' }).click();
  const members = main.getByRole('row');
  await expect(
    members.filter({ hasText: second.actors.finance.email })
  ).toBeVisible();
  await expect(
    members.filter({ hasText: suite.actors.finance.email })
  ).toHaveCount(0);

  // And back to the suite company.
  await chooseOption(banner, '选择公司', /E2E company-onboarding [0-9a-f]+/);
  await expect(switcher).toHaveValue(/E2E company-onboarding [0-9a-f]+/);
  await expect(banner.getByText('人事', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp('companyId=' + suite.companyId));
  await expect(nav.getByRole('button', { name: '工资与预支' })).toHaveCount(0);
  await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'members' }));
  await expect(
    members.filter({ hasText: suite.actors.finance.email })
  ).toBeVisible();
  await expect(
    members.filter({ hasText: second.actors.finance.email })
  ).toHaveCount(0);
});
