// 计量与津贴 (/zh/hr-work-quantities): HR publishes an allowance policy with
// a worked example, builds a quantity statement from the hours the foreman
// recorded (approved by HR), and confirms it.
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';

import { expect, hrPath, test, type Suite } from '../support/fixtures';
import { seedOps, seedPeopleOnSite } from '../support/time-helpers';

test.describe.configure({ mode: 'serial' });

let person = { id: '', fullName: '' };

/** Opens the workspace. Under load the session read occasionally fails and
 * the page falls back to its 登录 link; reload instead of failing. */
async function openQuantities(page: Page, suite: Suite) {
  const nav = page
    .getByRole('main')
    .getByRole('navigation', { name: '计量工作台导航' });
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto(hrPath(suite, '/hr-work-quantities'));
    try {
      await expect(nav).toBeVisible({ timeout: 15_000 });
      return;
    } catch {}
  }
  await expect(nav).toBeVisible();
}
let policyName = '';

test('HR publishes an allowance policy only after a passing example', async ({
  as,
  suite,
}) => {
  const seeded = seedPeopleOnSite(suite, {
    prefix: `QTY ${suite.runId}`,
    count: 1,
    siteName: `QTY SITE ${suite.runId}`,
    employment: true,
  });
  person = seeded.people[0]!;
  // Prerequisite: the foreman records two days on site and HR approves them
  // (the foreman/HR time flow itself is covered by time.spec.ts).
  const ops = [];
  for (const [i, date] of ['2026-11-04', '2026-11-05'].entries()) {
    ops.push(
      {
        ref: `t${i}`,
        as: 'foreman' as const,
        call: 'ops',
        action: 'time.save',
        data: {
          personId: person.id,
          siteId: seeded.site.id,
          date,
          startTime: '08:00',
          endTime: '17:00',
          breakMinutes: 60,
          normalMinutes: 480,
          otMinutes: 0,
          idempotencyKey: randomUUID(),
        },
      },
      {
        as: 'foreman' as const,
        call: 'ops',
        action: 'time.submit',
        data: {
          id: `{{t${i}.id}}`,
          version: 1,
          idempotencyKey: randomUUID(),
        },
      },
      {
        as: 'hr' as const,
        call: 'ops',
        action: 'time.approve',
        data: {
          id: `{{t${i}.id}}`,
          version: 2,
          idempotencyKey: randomUUID(),
        },
      }
    );
  }
  seedOps(suite, ops);

  policyName = `E2E 出勤津贴 ${suite.runId}`;
  const page = await as('hr');
  await openQuantities(page, suite);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '计量与津贴', level: 1 })
  ).toBeVisible();
  await expect(main.getByText(/尚未配置已发布的计量规则/)).toBeVisible();

  await main.getByRole('button', { name: '津贴规则' }).click();
  await main.getByRole('button', { name: '新建规则草稿' }).click();
  const editor = main
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: '编辑草稿' }) });
  await editor
    .getByRole('textbox', { name: '规则代码' })
    .fill(`ATT${suite.runId}`.toUpperCase());
  await editor
    .getByRole('textbox', { name: '名称', exact: true })
    .fill(policyName);
  await editor.getByRole('textbox', { name: '生效日期' }).fill('2026-11-01');
  await editor
    .getByRole('textbox', { name: /^适用说明/ })
    .fill('E2E 合成规则：每个出勤日一次，不代表法规口径');
  await editor
    .getByRole('combobox', { name: '数量单位' })
    .selectOption({ label: '次' });
  await editor.getByRole('spinbutton', { name: '最低合格分钟' }).fill('60');
  await editor.getByRole('textbox', { name: /^叠加组/ }).fill('attendance');
  await editor.getByRole('textbox', { name: '币种代码' }).fill('SGD');
  await editor
    .getByRole('spinbutton', { name: /^费率（最小货币单位）/ })
    .fill('500');

  // Negative: publishing a draft with no worked example is refused.
  await editor.getByRole('button', { name: '保存规则草稿' }).click();
  const detail = main
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: new RegExp(policyName) }),
    })
    .last();
  await expect(detail).toContainText('草稿');
  await detail.getByRole('button', { name: '发布规则' }).click();
  await detail.getByRole('checkbox', { name: /我已核对适用范围/ }).check();
  await detail.getByRole('button', { name: '确认操作' }).click();
  await expect(detail.getByRole('alert')).toContainText('算例');
  await expect(detail.getByText('已发布')).toHaveCount(0);
  await detail.getByRole('button', { name: '关闭' }).click();

  // Add a worked example: one day with 480 normal minutes = 1 occurrence.
  await detail.getByRole('button', { name: '编辑草稿' }).click();
  const draftEditor = detail.locator('form').first();
  await draftEditor.getByRole('button', { name: '添加算例' }).click();
  const example = draftEditor.getByRole('group', { name: '算例 1' });
  await example.getByRole('textbox', { name: '名称' }).fill('一天八小时');
  await example.getByRole('textbox', { name: '开始日期' }).fill('2026-11-02');
  await example.getByRole('textbox', { name: '结束日期' }).fill('2026-11-02');
  await example.getByRole('button', { name: '添加来源日' }).click();
  const day = example.getByRole('group', { name: '来源日 1' });
  await day.getByRole('textbox', { name: '日期' }).fill('2026-11-02');
  await day.getByRole('button', { name: '添加合成工地' }).click();
  await day
    .getByRole('spinbutton', { name: '合成工地 1 · 正常分钟' })
    .fill('480');
  await example
    .getByRole('group', { name: '预期数量（精确分数）' })
    .getByRole('spinbutton', { name: '分子' })
    .fill('1');
  await draftEditor.getByRole('button', { name: '运行算例' }).click();
  await expect(draftEditor.getByText('当前算例通过')).toBeVisible();
  await draftEditor.getByRole('button', { name: '保存规则草稿' }).click();

  const saved = main
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: new RegExp(policyName) }),
    })
    .last();
  await saved.getByRole('button', { name: '发布规则' }).click();
  await saved.getByRole('checkbox', { name: /我已核对适用范围/ }).check();
  await saved.getByRole('button', { name: '确认操作' }).click();
  await expect(
    main.locator('article').filter({ hasText: policyName })
  ).toContainText('已发布');

  await openQuantities(page, suite);
  await expect(
    page.getByRole('main').getByText(/规则按发生日期采用有效版本/)
  ).toBeVisible();
});

test('HR builds a quantity statement from approved foreman hours and confirms it', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await openQuantities(page, suite);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '新建计量单' }).click();
  // The person picker opens by default while nobody is chosen.
  await main
    .getByRole('textbox', { name: '搜索姓名或编号' })
    .fill(person.fullName);
  await main
    .getByRole('button', { name: new RegExp(`^${person.fullName} ·`) })
    .click();
  await main.getByRole('textbox', { name: '开始日期' }).fill('2026-11-01');
  await main.getByRole('textbox', { name: '结束日期' }).fill('2026-11-30');
  await main.getByRole('button', { name: '预览数量' }).click();

  await expect(main.getByText('本次预览结果')).toBeVisible();
  // One occurrence per worked day, with the rate snapshot but no amount.
  for (const date of ['2026-11-04', '2026-11-05']) {
    const row = main.locator('article').filter({
      has: page.getByRole('heading', { name: `${policyName} · ${date}` }),
    });
    await expect(row).toContainText('1/1');
    await expect(row).toContainText('SGD 500');
    await expect(row).toContainText('尚未计算');
  }
  await expect(
    main.getByRole('heading', {
      name: new RegExp(`${policyName} · 2026-11-06`),
    })
  ).toHaveCount(0);
  await main.getByRole('button', { name: '保存计量草稿' }).click();

  const detail = main
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '计量单详情' }) });
  await expect(detail).toContainText('草稿');
  await expect(detail).toContainText(suite.actors.hr.name);
  await detail.getByRole('button', { name: '确认计量' }).click();
  await detail
    .getByRole('textbox', { name: '原因' })
    .fill('E2E 已核对工头记录');
  await detail.getByRole('checkbox', { name: /我已核对该员工/ }).check();
  await detail.getByRole('button', { name: '确认操作' }).click();
  await expect(detail.getByText('计量已确认').first()).toBeVisible();

  await page.reload();
  const reloaded = page
    .getByRole('main')
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '计量单详情' }) });
  // A read can transiently fail under parallel load; the page offers 刷新.
  await expect(async () => {
    const retry = page.getByRole('main').getByRole('button', { name: '刷新' });
    if (await page.getByRole('main').getByRole('alert').isVisible())
      await retry.first().click();
    await expect(reloaded).toContainText('计量已确认', { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(reloaded).toContainText('E2E 已核对工头记录');

  // The confirmed statement is listed for the team.
  await page
    .getByRole('main')
    .getByRole('button', { name: '计量单', exact: true })
    .click();
  const list = page
    .getByRole('main')
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '计量单', level: 2 }) });
  await list
    .getByRole('combobox', { name: '范围' })
    .selectOption({ label: '授权团队' });
  const item = list.locator('article').filter({ hasText: person.fullName });
  await expect(item).toContainText('2026-11-01 – 2026-11-30');
  await expect(item).toContainText('计量已确认');
});

test('the foreman sees the confirmed quantity sheet for their crew, read-only', async ({
  as,
  suite,
}) => {
  const page = await as('foreman');
  await openQuantities(page, suite);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: '计量与津贴', level: 1 })
  ).toBeVisible();
  await expect(main.getByRole('button', { name: '新建计量单' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: '津贴规则' })).toHaveCount(0);
  const list = main
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '计量单', level: 2 }) });
  await list
    .getByRole('combobox', { name: '范围' })
    .selectOption({ label: '授权团队' });
  const item = list.locator('article').filter({ hasText: person.fullName });
  await expect(item).toContainText('计量已确认');
  await item.getByRole('button', { name: '打开此记录' }).click();
  const detail = main
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '计量单详情' }) });
  await expect(detail).toContainText('计量已确认');
  await expect(detail).toContainText(suite.actors.hr.name);
  await expect(detail.getByRole('button', { name: '确认计量' })).toHaveCount(0);
  await expect(
    detail.getByRole('button', { name: '取消已确认计量' })
  ).toHaveCount(0);
});
