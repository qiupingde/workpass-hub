// Application cases: create for a person, owner, preparation tasks on the
// overview, lifecycle transitions, official status verification, IPA / WP
// validity, IPA extension, receipts and the 办理中申请 dashboard counter.
import type { Locator, Page } from '@playwright/test';

import {
  chooseOption,
  seedPeople,
  sgDate,
  test,
} from '../support/core-helpers';
import { expect, hrPath, type Suite } from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

let person: { id: string; fullName: string };
const reference = (suite: Suite) => `E2E-REF-${suite.runId}`;

test.beforeAll(async ({ suite }) => {
  // Person onboarding is covered through the UI by people.spec.ts.
  [person] = seedPeople(suite, [
    {
      fullName: `E2E APPLICANT ${suite.runId.toUpperCase()}`,
      passportNumber: `A${suite.runId.toUpperCase()}1`,
      nationality: 'IND',
    },
  ]);
});

/** The number shown under a dashboard counter label. */
function counter(main: Locator, label: string) {
  return main
    .getByText(label, { exact: true })
    .first()
    .locator('xpath=following-sibling::*[1]');
}

async function openApplications(page: Page, suite: Suite) {
  await page.goto(hrPath(suite, '/hr', { tab: 'applications' }));
  await expect(
    page.getByRole('main').getByRole('heading', { name: '申请办理', level: 2 })
  ).toBeVisible();
}

function caseRow(page: Page) {
  return page
    .getByRole('main')
    .getByRole('table')
    .first()
    .getByRole('row')
    .filter({ hasText: person.fullName });
}

async function transition(
  page: Page,
  to: string,
  fill: Record<string, string> = {}
) {
  await caseRow(page).getByRole('button', { name: '更新办理阶段' }).click();
  const d = page.getByRole('dialog', { name: '更新办理阶段' });
  await d.getByRole('radio', { name: to, exact: true }).click();
  for (const [label, value] of Object.entries(fill))
    await d.getByRole('textbox', { name: new RegExp(label) }).fill(value);
  await d.getByRole('button', { name: '保存记录' }).click();
  await expect(d).toBeHidden();
  await expect(caseRow(page)).toContainText(to);
}

test('create an application case with an owner; 办理中申请 counts it', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await page.goto(hrPath(suite));
  const main = page.getByRole('main');
  await expect(counter(main, '办理中申请')).toHaveText('0');

  await openApplications(page, suite);
  await main.getByRole('button', { name: '新建申请' }).click();
  const d = page.getByRole('dialog', { name: '新建申请' });
  await chooseOption(d, '人员', new RegExp(person.fullName));
  await expect(d.getByRole('radio', { name: '工作准证新申请' })).toBeChecked();
  await expect(d.getByRole('radio', { name: '草稿' })).toBeChecked();
  await expect(d.getByRole('textbox', { name: '雇主名称 *' })).toHaveValue(
    suite.companyName
  );
  await d
    .getByRole('textbox', { name: '官方申请参考号' })
    .fill(reference(suite));
  await d
    .getByRole('textbox', { name: '主承包商' })
    .fill('E2E Main Con Pte Ltd');
  await d
    .getByRole('radiogroup', { name: '办理负责人' })
    .getByRole('radio', { name: suite.actors.caseworker.name })
    .click();
  await d.getByRole('button', { name: '保存记录' }).click();
  await expect(d).toBeHidden();

  const row = caseRow(page);
  await expect(row).toContainText(reference(suite));
  await expect(row).toContainText('工作准证新申请');
  await expect(row).toContainText('草稿');
  await expect(row).toContainText('E2E Main Con Pte Ltd');

  // Owner is stored on the case.
  await row.getByRole('button', { name: '编辑' }).click();
  const edit = page.getByRole('dialog', { name: '维护申请' });
  await expect(
    edit
      .getByRole('radiogroup', { name: '办理负责人' })
      .getByRole('radio', { name: suite.actors.caseworker.name })
  ).toBeChecked();
  await edit.getByRole('button', { name: '取消' }).click();

  await page.goto(hrPath(suite));
  await expect(counter(main, '办理中申请')).toHaveText('1');
});

test('preparation tasks (办理事项) on the overview: add, assign, complete', async ({
  as,
  suite,
}) => {
  const page = await as('hr');
  await page.goto(hrPath(suite));
  const main = page.getByRole('main');
  const title = `E2E collect medical ${suite.runId}`;
  await main.getByRole('button', { name: '添加办理事项' }).click();
  const d = page.getByRole('dialog', { name: '添加办理事项' });
  await chooseOption(d, '人员', new RegExp(person.fullName));
  await d.getByRole('textbox', { name: /办理事项/ }).fill(title);
  await d
    .getByRole('radiogroup', { name: '办理负责人' })
    .getByRole('radio', { name: suite.actors.caseworker.name })
    .click();
  await d.getByRole('textbox', { name: '截止日期' }).fill(sgDate(7));
  await d.getByRole('button', { name: '保存记录' }).click();
  await expect(d).toBeHidden();

  const task = main.getByRole('button', { name: new RegExp(title) });
  await expect(task).toBeVisible();
  await expect(task).toContainText(person.fullName);
  await expect(task).toContainText(sgDate(7));

  // The applications page lists it with owner and due date.
  await openApplications(page, suite);
  const taskRow = main.getByRole('row').filter({ hasText: title });
  await expect(taskRow).toContainText(suite.actors.caseworker.name);
  await expect(taskRow).toContainText(sgDate(7));
  await expect(taskRow).toContainText('待处理');

  // Completing it removes it from the overview's open items.
  await taskRow.getByRole('button', { name: '编辑' }).click();
  const edit = page.getByRole('dialog').last();
  await edit.getByRole('radio', { name: '已完成' }).click();
  await edit.getByRole('button', { name: '保存记录' }).click();
  await expect(edit).toBeHidden();
  await expect(taskRow).toContainText('已完成');
  await page.goto(hrPath(suite));
  await expect(main.getByRole('heading', { name: '待办事项' })).toBeVisible();
  await expect(
    main.getByRole('button', { name: new RegExp(title) })
  ).toHaveCount(0);
});

test('lifecycle: submitted → IPA approved → IPA extended → issued → closed', async ({
  as,
  suite,
}) => {
  const page = await as('caseworker');
  await openApplications(page, suite);
  const main = page.getByRole('main');
  const ipa = sgDate(30);
  const extended = sgDate(75);
  const permit = sgDate(50);

  await transition(page, '已提交', { 实际发生日期: sgDate(-10) });
  await transition(page, 'IPA 已获批', {
    实际发生日期: sgDate(-3),
    'IPA 有效截止日': ipa,
  });
  await expect(caseRow(page)).toContainText(ipa);

  // IPA extension from the case detail.
  await caseRow(page).getByRole('button', { name: '明细' }).click();
  const detail = page.getByRole('dialog').last();
  await detail.getByRole('button', { name: '登记 IPA 延期' }).click();
  const ext = page.getByRole('dialog', { name: '登记 IPA 延期' });
  // An earlier date is rejected.
  await ext
    .getByRole('textbox', { name: /延期后 IPA 截止日/ })
    .fill(sgDate(10));
  await ext
    .getByRole('textbox', { name: /延期获批参考号/ })
    .fill(`EXT-${suite.runId}`);
  await ext
    .getByRole('textbox', { name: /原因/ })
    .fill('E2E MOM granted extension');
  await ext.getByRole('button', { name: '保存记录' }).click();
  await expect(
    page.getByText('延期后的 IPA 到期日须晚于原到期日。').first()
  ).toBeVisible();
  await expect(ext).toBeVisible();
  await ext.getByRole('textbox', { name: /延期后 IPA 截止日/ }).fill(extended);
  await ext.getByRole('button', { name: '保存记录' }).click();
  await expect(ext).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(caseRow(page)).toContainText(extended);

  await transition(page, '准备签发', { 实际发生日期: sgDate(-1) });
  await transition(page, '准证已签发', {
    实际发生日期: sgDate(0),
    工作准证到期日: permit,
  });
  await expect(caseRow(page)).toContainText(permit);

  // Still open until the card is received.
  await page.goto(hrPath(suite));
  await expect(counter(main, '办理中申请')).toHaveText('1');

  // WP expiring within 60 days shows up in 到期提醒; the issued IPA does not.
  await page.goto(hrPath(suite, '/hr', { tab: 'expiry' }));
  const exp = main.getByRole('row').filter({ hasText: person.fullName });
  await expect(exp).toContainText('工作准证');
  await expect(exp).toContainText(permit);
  await expect(exp).not.toContainText('IPA');

  await openApplications(page, suite);
  await transition(page, '已收准证卡', { 实际发生日期: sgDate(0) });
  await page.goto(hrPath(suite));
  await expect(counter(main, '办理中申请')).toHaveText('0');
  await openApplications(page, suite);
  // Closing a case needs a reason (enforced by the server).
  await caseRow(page).getByRole('button', { name: '更新办理阶段' }).click();
  const close = page.getByRole('dialog', { name: '更新办理阶段' });
  await close.getByRole('radio', { name: '已结束', exact: true }).click();
  await close.getByRole('button', { name: '保存记录' }).click();
  await expect(page.getByText('请填写操作原因。').first()).toBeVisible();
  await close.getByRole('button', { name: '取消' }).click();
  await expect(caseRow(page)).toContainText('已收准证卡');
  await transition(page, '已结束', {
    实际发生日期: sgDate(0),
    原因: 'E2E case complete',
  });
  await expect(
    caseRow(page).getByRole('button', { name: '更新办理阶段' })
  ).toBeDisabled();

  // The person timeline records each stage.
  await caseRow(page).getByRole('button', { name: person.fullName }).click();
  await main.getByRole('button', { name: '人员时间线' }).click();
  await expect(
    main.getByRole('article').filter({ hasText: /IPA/ }).first()
  ).toBeVisible();
});

test('record the official status check and an application receipt', async ({
  as,
  suite,
}) => {
  const page = await as('caseworker');
  await openApplications(page, suite);
  await caseRow(page).getByRole('button', { name: '编辑' }).click();
  const d = page.getByRole('dialog').last();
  await d
    .getByRole('textbox', { name: '最近核实的官方状态' })
    .fill('Approved - card collected');
  await d.getByRole('textbox', { name: '官方状态核实日期' }).fill(sgDate(-1));
  await d
    .getByRole('textbox', { name: /本次修改原因/ })
    .fill('E2E WP Online check');
  await d.getByRole('button', { name: '保存记录' }).click();
  await expect(d).toBeHidden();

  await caseRow(page).getByRole('button', { name: '明细' }).click();
  const detail = page.getByRole('dialog').last();
  await expect(detail).toContainText('Approved - card collected');
  await expect(detail).toContainText(sgDate(-1));
  await page.keyboard.press('Escape');

  // Receipt: an application_receipt document linked to this case.
  await page.goto(hrPath(suite, '/hr', { tab: 'documents' }));
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '上传文件' }).click();
  const up = page.getByRole('dialog', { name: '上传文件' });
  await chooseOption(up, '人员', new RegExp(person.fullName), person.fullName);
  await chooseOption(up, '资料类型', '申请回执');
  await up
    .getByRole('radiogroup', { name: '关联申请' })
    .getByRole('radio', { name: new RegExp(reference(suite)) })
    .click();
  await up.locator('input[type=file]').setInputFiles({
    name: `receipt-${suite.runId}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%receipt\n%%EOF\n'),
  });
  await up.getByRole('button', { name: '上传文件' }).click();
  await expect(up).toBeHidden();
  await expect(
    main.getByRole('row').filter({ hasText: `receipt-${suite.runId}.pdf` })
  ).toContainText('申请回执');
});
