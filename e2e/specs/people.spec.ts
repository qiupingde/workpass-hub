// Personnel: step-by-step onboarding wizard (manual passport path), drafts,
// validation and 待补原因, duplicate passport/FIN, editing, tags, timeline,
// audit (变更日志) and expiry reminders (到期提醒).
import type { Locator, Page } from '@playwright/test';

import { sgDate, td3Mrz, test } from '../support/core-helpers';
import { expect, hrPath, type Suite } from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

const ids = (suite: Suite) => {
  const n = suite.runId.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return {
    name: `E2E WORKER ${n}`,
    passport: `P${n}01`.slice(0, 9),
    fin: `G${n
      .replace(/[^0-9]/g, '')
      .padEnd(7, '1')
      .slice(0, 7)}X`,
    tag: `E2E Tag ${suite.runId}`,
    mrzName: `MRZ WORKER ${n.replace(/[0-9]/g, 'X')}`,
    mrzPassport: `M${n}02`.slice(0, 9),
  };
};

async function openPeople(page: Page, suite: Suite) {
  await page.goto(hrPath(suite, '/hr', { tab: 'people' }));
  await expect(
    page.getByRole('main').getByRole('heading', { name: '人员档案', level: 2 })
  ).toBeVisible();
}

function wizard(page: Page) {
  return page.getByRole('dialog', { name: '建档向导' });
}

async function startWizard(page: Page) {
  await page
    .getByRole('main')
    .getByRole('button', { name: '建立人员档案' })
    .click();
  const d = wizard(page);
  await expect(d.getByRole('heading', { name: '登记护照资料' })).toBeVisible();
  return d;
}

async function step(d: Locator, name: string) {
  await d
    .getByRole('navigation', { name: '建档步骤' })
    .getByRole('button', { name })
    .click();
}

async function checklistItem(
  d: Locator,
  label: string,
  status: '已核对' | '后续补充' | '不适用',
  note?: string
) {
  await d
    .getByRole('group', { name: `${label} 核对状态` })
    .getByRole('button', { name: status })
    .click();
  if (note !== undefined)
    await d
      .getByRole('textbox', { name: `${label} 后续补充原因或核对备注` })
      .fill(note);
}

test('wizard: save an incomplete draft and continue it later', async ({
  as,
  suite,
}) => {
  const { name } = ids(suite);
  const page = await as('hr');
  await openPeople(page, suite);
  const d = await startWizard(page);
  await d.getByRole('button', { name: '下一步' }).click();
  await expect(d.getByRole('textbox', { name: '护照姓名' })).toBeVisible();
  // Required identity fields are flagged before anything is filled.
  await expect(d.getByText('正式建档前需要填写')).toHaveCount(3);
  await d.getByRole('textbox', { name: '护照姓名' }).fill(name);
  await d.getByRole('button', { name: '保存并退出' }).click();
  await expect(d.getByRole('textbox', { name: '护照姓名' })).toBeHidden();

  // Nothing official is created yet.
  await page.reload();
  await expect(
    page.getByRole('main').getByRole('row').filter({ hasText: name })
  ).toHaveCount(0);

  // Another account with onboarding rights resumes the draft.
  const other = await as('caseworker');
  await openPeople(other, suite);
  await other
    .getByRole('main')
    .getByRole('button', { name: '建档草稿' })
    .click();
  const list = wizard(other);
  await expect(list.getByText('继续未完成的建档')).toBeVisible();
  await list.getByRole('button', { name: new RegExp(name) }).click();
  await expect(list.getByRole('textbox', { name: '护照姓名' })).toHaveValue(
    name
  );
});

test('wizard: required fields and 待补原因 block confirmation until resolved', async ({
  as,
  suite,
}) => {
  const { name, passport } = ids(suite);
  const page = await as('hr');
  await openPeople(page, suite);
  await page
    .getByRole('main')
    .getByRole('button', { name: '建档草稿' })
    .click();
  const d = wizard(page);
  await d.getByRole('button', { name: new RegExp(name) }).click();
  await expect(d.getByRole('textbox', { name: '护照姓名' })).toHaveValue(name);

  // Jump straight to the checklist with passport number/nationality missing.
  await step(d, '04 完整性核对');
  await d.getByRole('button', { name: '确认完成建档' }).click();
  await expect(d.getByRole('alert')).toContainText(
    '仍有未核对或缺失的资料，请按提示补充，或先保存草稿。'
  );
  const issues = d.getByRole('list').last();
  await expect(issues).toContainText(
    '请补充出生日期，或明确标记待补并填写原因。'
  );
  await expect(issues).toContainText('请核对清单项目：来源原件。');
  await expect(issues).toContainText('请确认雇主与申请信息。');

  // Identity: fill the rest, passport expiring within 60 days.
  await step(d, '02 人员信息');
  await d.getByRole('textbox', { name: '护照号码' }).fill(passport);
  await d.getByRole('textbox', { name: '国籍' }).fill('BGD');
  await d
    .getByRole('group', { name: '性别' })
    .getByRole('button', { name: '男' })
    .click();
  await d.getByRole('textbox', { name: '护照到期日' }).fill(sgDate(40));
  await d.getByRole('textbox', { name: '职位' }).fill('Construction worker');
  await d.getByRole('textbox', { name: '联系电话' }).fill('+6581234567');
  await d
    .getByRole('checkbox', { name: '我已对照来源资料核对人员信息。' })
    .check();
  await d.getByRole('button', { name: '下一步' }).click();

  // Employer / application: prefilled from the company.
  await expect(d.getByRole('textbox', { name: '雇主名称' })).toHaveValue(
    suite.companyName
  );
  await d
    .getByRole('checkbox', { name: '我已核对雇主、申请及已填写的薪酬信息。' })
    .check();
  await d.getByRole('button', { name: '下一步' }).click();

  // Checklist: deferred / not-applicable items without a reason are rejected.
  await checklistItem(d, '护照到期日', '已核对');
  await checklistItem(d, '出生日期', '后续补充');
  await checklistItem(d, '学历', '不适用');
  await checklistItem(d, '来源原件', '后续补充', 'E2E passport copy to follow');
  const confirmAll = d.getByRole('checkbox', {
    name: '我已核对资料清单，并明确记录待补项目及原因。',
  });
  await confirmAll.check();
  await d.getByRole('button', { name: '确认完成建档' }).click();
  await expect(issues).toContainText('请为清单项目填写原因：出生日期。');
  await expect(issues).toContainText('请为清单项目填写原因：学历信息。');
  await expect(issues).not.toContainText('来源原件');
  await expect(d).toBeVisible();

  await checklistItem(d, '出生日期', '后续补充', 'E2E DOB awaiting birth cert');
  await checklistItem(d, '学历', '不适用', 'E2E no formal education record');
  // Changing the checklist clears the confirmation; confirm again.
  await expect(confirmAll).not.toBeChecked();
  await confirmAll.check();
  await d.getByRole('button', { name: '确认完成建档' }).click();
  await expect(d).toBeHidden();

  // The person exists, with the 待补 items turned into linked tasks.
  await openPeople(page, suite);
  const row = page.getByRole('main').getByRole('row').filter({ hasText: name });
  await expect(row).toContainText(passport);
  // Dashboard: deferred items are open tasks for this person; 不适用 is not.
  await page.goto(hrPath(suite));
  const main = page.getByRole('main');
  await expect(
    main.getByRole('button', { name: new RegExp(`^出生日期 ${name}`) })
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: new RegExp(`^来源原件 ${name}`) })
  ).toBeVisible();
  await expect(
    main.getByRole('button', { name: new RegExp(`^学历 ${name}`) })
  ).toHaveCount(0);
});

async function openPerson(page: Page, suite: Suite, name: string) {
  await openPeople(page, suite);
  await page
    .getByRole('main')
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('button', { name: '查看档案' })
    .click();
  await expect(
    page.getByRole('main').getByRole('heading', { name, level: 1 })
  ).toBeVisible();
}

test('edit person: changes are audited with before/after and reason', async ({
  as,
  suite,
}) => {
  const { name, fin } = ids(suite);
  const page = await as('hr');
  await openPerson(page, suite, name);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '维护人员资料' }).click();
  const d = page.getByRole('dialog', { name: '维护人员资料' });
  await expect(d.getByRole('textbox', { name: '职位' })).toHaveValue(
    'Construction worker'
  );
  await d.getByRole('textbox', { name: 'FIN' }).fill(fin);
  await d.getByRole('textbox', { name: '职位' }).fill('Steel fixer');
  await d
    .getByRole('textbox', { name: '本次修改原因（可选）' })
    .fill('E2E promoted after trade test');
  await d.getByRole('button', { name: '保存记录' }).click();
  await expect(d).toBeHidden();
  await expect(main.getByText('BGD · Steel fixer')).toBeVisible();

  await page.reload();
  await openPeople(page, suite);
  await expect(main.getByRole('row').filter({ hasText: name })).toContainText(
    fin
  );

  // Company audit log: operator, before → after and the reason.
  await page.goto(hrPath(suite, '/hr', { tab: 'audit' }));
  const entry = main
    .getByRole('row')
    .filter({ hasText: 'E2E promoted after trade test' })
    .first();
  await expect(entry).toContainText(name);
  await expect(entry).toContainText(suite.actors.hr.name);
  await entry.getByRole('button', { name: '查看修改前后' }).click();
  const diff = page.getByRole('dialog', { name: '查看修改前后' });
  await expect(diff).toContainText('E2E promoted after trade test');
  const occupation = diff.getByRole('row').filter({ hasText: '职位' });
  await expect(occupation.getByRole('cell').nth(1)).toHaveText(
    'Construction worker'
  );
  await expect(occupation.getByRole('cell').nth(2)).toHaveText('Steel fixer');
  const finRow = diff.getByRole('row').filter({ hasText: 'FIN' });
  await expect(finRow.getByRole('cell').nth(2)).toHaveText(fin);
});

test('MRZ paste prefills the wizard; duplicate passport and FIN are rejected', async ({
  as,
  suite,
}) => {
  const { passport, fin, mrzName, mrzPassport } = ids(suite);
  const page = await as('hr');
  await openPeople(page, suite);
  await page
    .getByRole('main')
    .getByRole('button', { name: '识别护照建档' })
    .click();
  const imp = page.getByRole('dialog', { name: '识别护照建档' });
  await imp.getByText('也可以直接粘贴机读码').click();
  const [surname, ...given] = mrzName.split(' ');
  // Same passport number as the existing profile.
  const mrz = td3Mrz({
    surname,
    given: given.join(' '),
    number: passport,
    nationality: 'IND',
    dob: '900115',
    sex: 'M',
    expiry: '310620',
  });
  await imp
    .getByRole('textbox', { name: '护照机读码文字' })
    .fill(mrz.join('\n'));
  await imp.getByRole('button', { name: '解析机读码并核对' }).click();
  const review = page.getByRole('dialog', { name: '核对护照资料' });
  await expect(review.getByText('机读码转录校验通过')).toBeVisible();
  await expect(review.getByRole('textbox', { name: '护照姓名' })).toHaveValue(
    mrzName
  );
  await expect(review.getByRole('textbox', { name: '护照号码' })).toHaveValue(
    passport
  );
  // Two-digit MRZ years are never guessed: the century must be chosen.
  await expect(review.getByRole('textbox', { name: '出生日期' })).toHaveValue(
    ''
  );
  await review.getByRole('button', { name: '1990-01-15' }).click();
  await review.getByRole('button', { name: '2031-06-20' }).click();
  await review.getByRole('checkbox').check();
  await review.getByRole('button', { name: '确认并继续建档' }).click();

  const d = wizard(page);
  await step(d, '02 人员信息');
  await expect(d.getByRole('textbox', { name: '护照姓名' })).toHaveValue(
    mrzName
  );
  await expect(d.getByRole('textbox', { name: '国籍' })).toHaveValue('IND');
  await expect(d.getByRole('textbox', { name: '出生日期' })).toHaveValue(
    '1990-01-15'
  );
  await expect(d.getByRole('textbox', { name: '护照到期日' })).toHaveValue(
    '2031-06-20'
  );
  await d
    .getByRole('checkbox', { name: '我已对照来源资料核对人员信息。' })
    .check();
  await d.getByRole('button', { name: '下一步' }).click();
  await d
    .getByRole('checkbox', { name: '我已核对雇主、申请及已填写的薪酬信息。' })
    .check();
  await d.getByRole('button', { name: '下一步' }).click();
  await checklistItem(d, '出生日期', '已核对');
  await checklistItem(d, '护照到期日', '已核对');
  await checklistItem(d, '学历', '不适用', 'E2E not required');
  await checklistItem(d, '来源原件', '后续补充', 'E2E photo later');
  const confirmAll = d.getByRole('checkbox', {
    name: '我已核对资料清单，并明确记录待补项目及原因。',
  });
  await confirmAll.check();
  await d.getByRole('button', { name: '确认完成建档' }).click();
  const duplicate = '当前公司已有相同护照号或 FIN 的人员';
  await expect(d.getByText(new RegExp(duplicate)).first()).toBeVisible();

  // Unique passport but the FIN of the existing profile: still rejected.
  await step(d, '02 人员信息');
  await d.getByRole('textbox', { name: '护照号码' }).fill(mrzPassport);
  await d.getByRole('textbox', { name: 'FIN' }).fill(fin);
  // Editing identity clears the identity confirmation.
  const identityOk = d.getByRole('checkbox', {
    name: '我已对照来源资料核对人员信息。',
  });
  await expect(identityOk).not.toBeChecked();
  await identityOk.check();
  await d.getByRole('button', { name: '保存草稿' }).click();
  await step(d, '04 完整性核对');
  if (!(await confirmAll.isChecked())) await confirmAll.check();
  await d.getByRole('button', { name: '确认完成建档' }).click();
  await expect(d.getByText(new RegExp(duplicate)).first()).toBeVisible();
  await expect(d).toBeVisible();

  // Without the clashing FIN the profile is created.
  await step(d, '02 人员信息');
  await d.getByRole('textbox', { name: 'FIN' }).fill('');
  if (!(await identityOk.isChecked())) await identityOk.check();
  await d.getByRole('button', { name: '保存草稿' }).click();
  await step(d, '04 完整性核对');
  if (!(await confirmAll.isChecked())) await confirmAll.check();
  await d.getByRole('button', { name: '确认完成建档' }).click();
  await expect(d).toBeHidden();
  await openPeople(page, suite);
  const rows = page.getByRole('main').getByRole('row');
  await expect(rows.filter({ hasText: mrzName })).toContainText(mrzPassport);
  await expect(rows.filter({ hasText: passport })).toHaveCount(1);
  await expect(rows.filter({ hasText: fin })).toHaveCount(1);
});

test('custom tags: create, assign to a person and filter the list', async ({
  as,
  suite,
}) => {
  const { name, tag, mrzName } = ids(suite);
  const page = await as('hr');
  await page.goto(hrPath(suite, '/hr', { tab: 'team', teamTab: 'tags' }));
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '创建标签' }).click();
  const td = page.getByRole('dialog').last();
  await td
    .getByRole('textbox', { name: /标签名称|分类名称|名称/ })
    .first()
    .fill(tag);
  await td.getByRole('textbox', { name: /说明|描述/ }).fill('E2E dormitory A');
  await td.getByRole('button', { name: '保存记录' }).click();
  await expect(td).toBeHidden();
  await expect(main.getByRole('row').filter({ hasText: tag })).toContainText(
    'E2E dormitory A'
  );

  await openPerson(page, suite, name);
  await main.getByRole('button', { name: '维护标签' }).click();
  const ed = page.getByRole('dialog', { name: `维护标签 · ${name}` });
  await ed.getByRole('checkbox', { name: tag }).check();
  await ed.getByRole('button', { name: '保存记录' }).click();
  await expect(ed).toBeHidden();
  await expect(main.getByText(tag).first()).toBeVisible();

  await openPeople(page, suite);
  const rows = main.getByRole('row');
  await expect(rows.filter({ hasText: mrzName })).toHaveCount(1);
  await main.getByRole('button', { name: tag, exact: true }).click();
  await expect(
    main.getByRole('button', { name: tag, exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.filter({ hasText: name })).toContainText(tag);
  await expect(rows.filter({ hasText: mrzName })).toHaveCount(0);
  await main.getByRole('button', { name: tag, exact: true }).click();
  await expect(rows.filter({ hasText: mrzName })).toHaveCount(1);
});

test('person timeline filters by type, keyword and date', async ({
  as,
  suite,
}) => {
  const { name } = ids(suite);
  const page = await as('hr');
  await openPerson(page, suite, name);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '人员时间线' }).click();
  const events = main.getByRole('article');
  await expect(events.filter({ hasText: '建立人员档案' })).toHaveCount(1);
  await expect(events.filter({ hasText: '建立申请' })).toHaveCount(1);
  const total = await events.count();
  expect(total).toBeGreaterThanOrEqual(2);

  await main
    .getByRole('button', { name: '申请办理', exact: true })
    .last()
    .click();
  await expect(events.filter({ hasText: '建立人员档案' })).toHaveCount(0);
  await expect(events.filter({ hasText: '建立申请' })).toHaveCount(1);
  await main.getByRole('button', { name: '重置' }).click();
  await expect(events).toHaveCount(total);

  await main.getByRole('textbox', { name: '搜索时间线…' }).fill('建立人员档案');
  await expect(events).toHaveCount(1);
  await main.getByRole('button', { name: '重置' }).click();

  await main.getByRole('textbox', { name: '起始' }).fill(sgDate(1));
  await expect(events).toHaveCount(0);
  await expect(main.getByText(/没有符合/).first()).toBeVisible();
  await main.getByRole('textbox', { name: '起始' }).fill(sgDate(-1));
  await expect(events).toHaveCount(total);
});

test('到期提醒 lists a passport expiring within 60 days', async ({
  as,
  suite,
}) => {
  const { name, mrzName } = ids(suite);
  const page = await as('hr');
  await page.goto(hrPath(suite, '/hr', { tab: 'expiry' }));
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: '60 天' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  const row = main.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('护照');
  await expect(row).toContainText(sgDate(40));
  await expect(row).toContainText('剩余 40 天');
  // The 2031 passport is outside every reminder window.
  await expect(main.getByRole('row').filter({ hasText: mrzName })).toHaveCount(
    0
  );

  await main.getByRole('button', { name: '30 天' }).click();
  await expect(row).toHaveCount(0);
  await main.getByRole('button', { name: '90 天' }).click();
  await expect(row).toHaveCount(1);
  await main
    .getByRole('textbox', { name: '搜索姓名、人员编号或资料名称' })
    .fill('nobody-xyz');
  await expect(row).toHaveCount(0);

  // Dashboard counter.
  await page.goto(hrPath(suite));
  await expect(
    main.getByRole('button', { name: new RegExp(`${name} 护照 剩余 40 天`) })
  ).toBeVisible();
});
