// 团队与工地: sites, 人员安排 (assignments with effective dates), 团队成员,
// 人员分类 (tags) and 公司设置. People are seeded server-side (people.spec
// covers creating them through the UI); everything else goes through the UI.
import type { Locator, Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import { openPage, saveDialog, seedOps } from '../support/time-helpers';

test.describe.configure({ mode: 'serial' });

let worker: { id: string; fullName: string };
let siteName = '';

const teamUrl = (suite: Suite, teamTab: string) =>
  hrPath(suite, '/hr', { tab: 'team', teamTab });
const errorToast = (page: Page) =>
  page.locator('[data-sonner-toast][data-type="error"]');
const successToast = (page: Page) =>
  page.locator('[data-sonner-toast][data-type="success"]');

async function save(page: Page) {
  await saveDialog(page);
  await expect(successToast(page).first()).toBeVisible();
}

/** Open a team sub-page and wait for its level-1 heading. */
async function openTeam(page: Page, suite: Suite, tab: string, h1: string) {
  await openPage(
    page,
    teamUrl(suite, tab),
    page.getByRole('main').getByRole('heading', { name: h1, level: 1 })
  );
}

function rowWith(scope: Locator, ...texts: string[]) {
  let row = scope.getByRole('row');
  for (const text of texts) row = row.filter({ hasText: text });
  return row;
}

test.beforeAll(async ({ suite }) => {
  const r = seedOps(suite, [
    {
      ref: 'p',
      action: 'person.save',
      data: {
        fullName: `TEAM WORKER ${suite.runId}`,
        personnelCode: `TW-${suite.runId}`,
        status: 'active',
      },
    },
  ]);
  worker = r.p;
});

test('sidebar team sub-menu reaches every 团队与工地 page', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const side = page.getByRole('complementary', { name: '工作空间' });
  await openPage(
    page,
    hrPath(suite),
    side.getByRole('button', { name: '团队与工地', exact: true })
  );
  await side.getByRole('button', { name: '团队与工地', exact: true }).click();
  const team = side.getByRole('navigation', { name: '团队与工地' });
  const main = page.getByRole('main');
  for (const [item, heading] of [
    ['工地列表', '工地'],
    ['人员安排', '人员工地分配'],
    ['团队成员', '成员权限'],
    ['人员分类', '人员标签'],
    ['公司设置', '公司设置'],
  ]) {
    await team.getByRole('button', { name: item, exact: true }).click();
    await expect(
      main.getByRole('heading', { name: heading, level: 1 })
    ).toBeVisible();
  }
});

test('HR creates a site with location and foreman, then edits it', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openTeam(page, suite, 'sites', '工地');
  const main = page.getByRole('main');
  siteName = `E2E SITE ${suite.runId}`;

  await main.getByRole('button', { name: '添加工地' }).click();
  let dialog = page.getByRole('dialog', { name: '添加工地' });
  await dialog.getByRole('textbox', { name: '工地名称' }).fill(siteName);
  await dialog.getByRole('textbox', { name: '地址' }).fill('1 Jurong West St');
  // Negative: a latitude without a longitude is refused and nothing is saved.
  await dialog.getByRole('textbox', { name: '纬度' }).fill('1.3401');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeVisible();
  await expect(rowWith(main, siteName)).toHaveCount(0);

  await dialog.getByRole('textbox', { name: '经度' }).fill('103.7090');
  await dialog
    .getByRole('radiogroup', { name: '负责工头' })
    .getByRole('radio', { name: suite.actors.foreman.name })
    .check();
  await save(page);
  const row = rowWith(main, siteName);
  await expect(row).toContainText('1 Jurong West St');
  await expect(row).toContainText('1.3401, 103.709');
  await expect(row).toContainText(suite.actors.foreman.name);
  await expect(row).toContainText('有效 / 在职');

  // Edit: rename and mark inactive, then reactivate.
  await row.getByRole('button', { name: '编辑' }).click();
  dialog = page.getByRole('dialog', { name: '维护工地' });
  await expect(dialog.getByRole('textbox', { name: '工地名称' })).toHaveValue(
    siteName
  );
  siteName = `${siteName} B`;
  await dialog.getByRole('textbox', { name: '工地名称' }).fill(siteName);
  await dialog
    .getByRole('radiogroup', { name: '状态' })
    .getByRole('radio', { name: '已停用 / 非在职' })
    .check();
  await save(page);
  await expect(rowWith(main, siteName)).toContainText('已停用 / 非在职');

  await rowWith(main, siteName).getByRole('button', { name: '编辑' }).click();
  dialog = page.getByRole('dialog', { name: '维护工地' });
  await dialog
    .getByRole('radiogroup', { name: '状态' })
    .getByRole('radio', { name: '有效 / 在职' })
    .check();
  await save(page);
  await openPage(
    page,
    page.url(),
    page.getByRole('main').getByRole('heading', { level: 2 })
  );
  await expect(rowWith(main, siteName)).toContainText('有效 / 在职');
});

test('HR assigns a person to the site with effective dates', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openTeam(page, suite, 'assignments', '人员工地分配');
  const main = page.getByRole('main');

  await main.getByRole('button', { name: '分配人员工地' }).click();
  const dialog = page.getByRole('dialog', { name: '分配人员工地' });
  const person = dialog.getByRole('combobox', { name: '人员' });
  await person.click();
  await person.fill(worker.fullName);
  await dialog.getByRole('option', { name: worker.fullName }).click();
  await dialog
    .getByRole('radiogroup', { name: '工地' })
    .getByRole('radio', { name: siteName })
    .check();
  await dialog
    .getByRole('radiogroup', { name: '负责工头' })
    .getByRole('radio', { name: suite.actors.foreman.name })
    .check();
  await dialog
    .getByRole('textbox', { name: '开始 / 生效日期' })
    .fill('2026-11-01');
  // Negative: an end date before the start date is refused.
  await dialog
    .getByRole('textbox', { name: '结束 / 到期日期' })
    .fill('2026-10-15');
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(errorToast(page).first()).toBeVisible();
  await expect(dialog).toBeVisible();

  await dialog
    .getByRole('textbox', { name: '结束 / 到期日期' })
    .fill('2026-11-15');
  await dialog.getByRole('textbox', { name: '备注' }).fill('E2E first period');
  await save(page);
  const row = rowWith(main, worker.fullName, siteName);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(suite.actors.foreman.name);
  await expect(row).toContainText('2026-11-01');
  await expect(row).toContainText('2026-11-15');

  // Extend the period; person, site and start are fixed after creation.
  await row.getByRole('button', { name: '编辑' }).click();
  const edit = page.getByRole('dialog', { name: '维护工地分配' });
  await expect(edit.getByRole('combobox', { name: '人员' })).toHaveCount(0);
  await edit
    .getByRole('textbox', { name: '结束 / 到期日期' })
    .fill('2026-11-30');
  await save(page);
  await openPage(
    page,
    page.url(),
    page.getByRole('main').getByRole('heading', { level: 2 })
  );
  await expect(rowWith(main, worker.fullName, siteName)).toContainText(
    '2026-11-30'
  );
});

test('foreman only sees the person inside the assignment dates', async ({
  as,
  suite,
}) => {
  const page = await as('foreman');
  await page.setViewportSize({ width: 390, height: 844 });
  const main = page.getByRole('main');
  await openPage(
    page,
    hrPath(suite),
    main.getByRole('heading', { name: '今天的工时' })
  );
  const date = main.getByRole('textbox', { name: '出勤日期' });
  const card = main.getByRole('article').filter({ hasText: worker.fullName });

  await date.fill('2026-11-20');
  await main
    .getByRole('radiogroup', { name: '工地' })
    .getByRole('radio', { name: siteName })
    .check();
  await expect(card).toBeVisible();
  await expect(card).toContainText(siteName);

  await date.fill('2026-12-05');
  await expect(main.getByRole('heading', { name: '今天的工时' })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('team members view lists every company role', async ({ as, suite }) => {
  const page = await as('hr');
  await openTeam(page, suite, 'members', '成员权限');
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '成员权限', level: 2 })
  ).toBeVisible();
  for (const [role, label] of [
    ['admin', '管理员'],
    ['hr', '人事'],
    ['caseworker', '办理人员'],
    ['finance', '财务'],
    ['foreman', '工头'],
  ] as const) {
    const row = rowWith(main, suite.actors[role].email);
    await expect(row).toContainText(suite.actors[role].name);
    await expect(row).toContainText(label);
    await expect(row).toContainText('有效 / 在职');
  }
  // HR can read members but not add or edit them.
  await expect(main.getByRole('button', { name: '添加已有账号' })).toHaveCount(
    0
  );
  await expect(main.getByRole('button', { name: '新建账号' })).toHaveCount(0);
  await expect(
    rowWith(main, suite.actors.finance.email).getByRole('button', {
      name: '编辑',
    })
  ).toHaveCount(0);
});

test('HR creates, edits and archives a 人员分类 tag', async ({ as, suite }) => {
  const page = await as('hr');
  await openTeam(page, suite, 'tags', '人员标签');
  const main = page.getByRole('main');
  const tag = `E2E 焊工 ${suite.runId}`;

  await main.getByRole('button', { name: '创建标签' }).click();
  let dialog = page.getByRole('dialog', { name: '创建标签' });
  // Negative: the name is required.
  await dialog.getByRole('button', { name: '保存记录' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: '标签名称' }).fill(tag);
  await dialog.getByRole('textbox', { name: '标签说明' }).fill('持证焊工');
  await save(page);
  await expect(rowWith(main, tag)).toContainText('持证焊工');
  await expect(rowWith(main, tag)).toContainText('有效 / 在职');

  await rowWith(main, tag).getByRole('button', { name: '编辑' }).click();
  dialog = page.getByRole('dialog', { name: '维护标签' });
  await dialog.getByRole('textbox', { name: '标签说明' }).fill('持证焊工 L2');
  await dialog
    .getByRole('radiogroup', { name: '已停用' })
    .getByRole('radio', { name: '已归档' })
    .check();
  await save(page);
  await openPage(
    page,
    page.url(),
    page.getByRole('main').getByRole('heading', { level: 2 })
  );
  await expect(rowWith(main, tag)).toContainText('持证焊工 L2');
  await expect(rowWith(main, tag)).toContainText('已归档');
});

test('公司设置 shows company details to admin only and saves edits', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  await openTeam(page, suite, 'companySettings', '公司设置');
  const main = page.getByRole('main');
  const panel = main.locator('dl');
  await expect(panel).toContainText(suite.companyName);
  await expect(panel).toContainText('202600001E');
  await expect(panel).toContainText('SGD · S$');
  await expect(panel).toContainText('Asia/Singapore');

  await main.getByRole('button', { name: '修改公司资料' }).click();
  const dialog = page.getByRole('dialog', { name: '修改公司资料' });
  const cpf = `202600001E-PTE-${suite.runId.slice(0, 2).toUpperCase()}`;
  await dialog.getByRole('textbox', { name: '雇主 CPF 编号' }).fill(cpf);
  await dialog
    .getByRole('textbox', { name: '本次修改原因（可选）' })
    .fill('E2E CPF number update');
  await save(page);
  await openPage(
    page,
    page.url(),
    page.getByRole('main').getByRole('heading', { level: 2 })
  );
  await expect(main.locator('dl')).toContainText(cpf);

  // HR has no 公司设置 entry in the team menu and the panel is not rendered.
  const hr = await as('hr');
  await openTeam(hr, suite, 'sites', '工地');
  const side = hr.getByRole('complementary', { name: '工作空间' });
  const team = side.getByRole('navigation', { name: '团队与工地' });
  if (!(await team.isVisible()))
    await side.getByRole('button', { name: '团队与工地', exact: true }).click();
  await expect(team.getByRole('button', { name: '人员分类' })).toBeVisible();
  await expect(team.getByRole('button', { name: '公司设置' })).toHaveCount(0);
  await openPage(
    hr,
    teamUrl(suite, 'companySettings'),
    hr.getByRole('main').getByRole('heading', { level: 1 })
  );
  await expect(
    hr.getByRole('main').getByRole('button', { name: '修改公司资料' })
  ).toHaveCount(0);
  await expect(hr.getByRole('main')).not.toContainText('雇主 CPF 编号');
});
