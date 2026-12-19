// /zh/hr-claims: HR publishes receipt and mileage category rules; an
// employee (issued 工号 login, active employment) sees the quota copy,
// hits date/amount validation, saves, edits, withdraws and submits receipt,
// mileage and foreign-currency claims; HR approves and rejects with a reason;
// finance gets the read-only pending list.
//
// Not covered: payments / partial payment (财务付款), OCR suggestions,
// duplicate-receipt acknowledgement, proxy claims filed by HR, pagination.
// Receipt files: the e2e env has no CONFIG_ENCRYPTION_KEY, so the server
// fails closed (503) on upload; the receipt test asserts that state and only
// links + submits the file when the server accepts it.
import zlib from 'node:zlib';
import type { Browser, Locator, Page } from '@playwright/test';

import { E2E_ORIGIN } from '../support/env';
import { expect, hrPath, test, type Suite } from '../support/fixtures';
import {
  createPeople,
  employeeContext,
  gotoReady,
  provisionEmployee,
  type CreatedPerson,
  type EmployeeLogin,
} from '../support/leave-helpers';

test.describe.configure({ mode: 'serial' });

const MEAL = 'E2E 餐费';
const TAXI = 'E2E 出租车';
const KM = 'E2E 交通里程';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date(Date.now() + 8 * 3600000); // SGT calendar date
const TODAY = iso(today);
const MONTH = TODAY.slice(0, 7);
const EMPLOYMENT_START = '2025-01-01';

let people: Record<string, CreatedPerson>;
let employee: EmployeeLogin;
let mileageClaim: { id: string; version: number };

async function setup(browser: Browser, suite: Suite) {
  if (people) return;
  people = createPeople(suite, [
    {
      key: 'w',
      fullName: `E2E Claim Worker ${suite.runId}`,
      employmentStartOn: EMPLOYMENT_START,
    },
  ]);
  employee = await provisionEmployee(browser, suite, people.w);
}

async function employeePage(browser: Browser) {
  const ctx = await employeeContext(browser, employee.storageState);
  return ctx.newPage();
}

async function openClaims(page: Page, suite: Suite) {
  const main = page.getByRole('main');
  await gotoReady(
    page,
    hrPath(suite, '/hr-claims'),
    main.getByRole('button', { name: '刷新', exact: true })
  );
  return main;
}

/** 1x1 RGB PNG generated in memory (valid signature, IHDR/IDAT/IEND, CRCs). */
function pngBuffer() {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let x = 0xffffffff;
    for (const v of bytes) x = table[(x ^ v) & 0xff] ^ (x >>> 8);
    return (x ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const newClaim = (main: Locator) =>
  main
    .locator('section, form, div')
    .filter({ has: main.page().getByRole('heading', { name: '新建报销' }) })
    .last();

async function fillReceipt(
  main: Locator,
  category: string,
  opts: { date?: string; amount: string; number: string; purpose?: string }
) {
  const form = newClaim(main);
  await form
    .getByRole('combobox', { name: '报销类别' })
    .selectOption({ label: `${category} (SGD)` });
  await form.getByLabel('费用日期').fill(opts.date ?? TODAY);
  await form.getByLabel('商户').fill('E2E Kopitiam');
  await form.getByLabel('收据编号').fill(opts.number);
  await form.getByRole('textbox', { name: '原币金额 (SGD)' }).fill(opts.amount);
  await form
    .getByLabel('用途')
    .fill(opts.purpose ?? `E2E 加班餐 ${opts.number}`);
  await form.getByRole('checkbox', { name: '确认收据信息无误' }).check();
  return form;
}

/** The "我的报销" / "待我审批" list row for a claim. */
function row(main: Locator, text: string | RegExp) {
  return main.getByText(text).first();
}

async function openRow(main: Locator, text: string | RegExp) {
  const item = row(main, text);
  await expect(item).toBeVisible();
  await item.locator('xpath=following-sibling::button[1]').click();
}

const detail = (main: Locator, category: string) =>
  main
    .locator('section')
    .filter({ has: main.page().getByRole('heading', { name: category }) })
    .last();

async function saveDraft(main: Locator, form: Locator) {
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(main.getByText(/状态: 草稿/)).toBeVisible();
}

/** The quota card ("本月 · YYYY-MM") value for a dt term. */
function quota(main: Locator, bucket: '本月' | '本年', name: string) {
  return main
    .getByRole('region', { name: '报销资格与额度' })
    .locator('p', { hasText: new RegExp(`^${bucket} · `) })
    .locator('xpath=..')
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .locator('xpath=following-sibling::dd[1]');
}

async function publishRule(
  main: Locator,
  rule: {
    code: string;
    name: string;
    mileageRate?: string;
    perClaim?: string;
    monthly?: string;
    receiptRequired?: boolean;
  }
) {
  await main
    .getByRole('combobox', { name: '报销类别规则' })
    .selectOption('新建类别');
  if (rule.mileageRate) {
    await main.getByRole('combobox', { name: '报销类型' }).selectOption('里程');
    await main
      .getByRole('textbox', { name: /每公里费率/ })
      .fill(rule.mileageRate);
  } else {
    await main.getByRole('combobox', { name: '报销类型' }).selectOption('收据');
  }
  await main.getByRole('textbox', { name: '类别代码' }).fill(rule.code);
  await main.getByRole('textbox', { name: '默认名称' }).fill(rule.name);
  const limit = async (label: string, cents?: string) => {
    const select = main.getByRole('combobox', { name: label });
    await select.selectOption(cents ? '指定限额' : '不限额');
    if (cents)
      await select
        .locator('xpath=ancestor::div[contains(@class,"space-y-2")][1]')
        .getByRole('spinbutton', { name: '限额（最小货币单位）' })
        .fill(cents);
  };
  await limit('单次限额', rule.perClaim);
  await limit('每月限额', rule.monthly);
  await limit('每年限额');
  const receipt = main.getByRole('checkbox', { name: '必须提供收据' });
  if (await receipt.count()) await receipt.setChecked(!!rule.receiptRequired);
  const published = main
    .page()
    .waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url().includes('/api/hr/claims') &&
        (r.request().postData() ?? '').includes(rule.code)
    );
  await main.getByRole('button', { name: '发布规则' }).click();
  expect((await published).status()).toBe(200);
  await expect(main.getByText('发布成功 · 规则版本 1')).toBeVisible();
}

test('HR publishes receipt and mileage category rules', async ({
  as,
  browser,
  suite,
}) => {
  await setup(browser, suite);
  const page = await as('hr');
  const main = await openClaims(page, suite);
  await expect(
    main.getByRole('heading', { name: '报销类别规则' })
  ).toBeVisible();
  await publishRule(main, {
    code: 'E2E_MEAL',
    name: MEAL,
    perClaim: '5000',
    monthly: '10000',
  });
  await publishRule(main, {
    code: 'E2E_TAXI',
    name: TAXI,
    receiptRequired: true,
  });
  await publishRule(main, { code: 'E2E_KM', name: KM, mileageRate: '60' });
  const rules = main.getByRole('combobox', { name: '报销类别规则' });
  for (const name of [MEAL, TAXI, KM])
    await expect(rules.locator('option', { hasText: name })).toHaveCount(1);
});

test('employee sees categories and the quota copy for the chosen date', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  // An employee cannot manage rules.
  await expect(main.getByRole('heading', { name: '报销类别规则' })).toHaveCount(
    0
  );
  const form = newClaim(main);
  const category = form.getByRole('combobox', { name: '报销类别' });
  for (const name of [MEAL, TAXI, KM])
    await expect(
      category.locator('option', { hasText: `${name} (SGD)` })
    ).toHaveCount(1);
  const region = main.getByRole('region', { name: '报销资格与额度' });
  await expect(region).toContainText('选择类别和日期后查看额度。');
  await category.selectOption({ label: `${MEAL} (SGD)` });
  await form.getByLabel('费用日期').fill(TODAY);
  await expect(region).toContainText('该日期符合资格');
  await expect(region).toContainText(/每次上限:\s*\S*50\.00/);
  await expect(region).toContainText(`本月 · ${MONTH}`);
  await expect(quota(main, '本月', '上限')).toContainText('100.00');
  await expect(quota(main, '本月', '可用')).toContainText('100.00');
  await expect(quota(main, '本年', '上限')).toHaveText('不限额');
  await expect(region).toContainText('额度仅供参考，提交时以服务端校验为准。');
  // Before the employment start date the employee is not eligible.
  await form.getByLabel('费用日期').fill('2024-12-31');
  await expect(region).toContainText('该日期不符合资格');
});

test('claim form validates amounts, the per-claim limit and FX confirmation', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  // Too many decimals for SGD: refused client-side, nothing is saved.
  let form = await fillReceipt(main, MEAL, { amount: '12.345', number: 'V-1' });
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(main.getByRole('alert').first()).toContainText(
    '操作失败，请检查信息后重试。'
  );
  await page.reload();
  // Zero is not a valid amount either.
  form = await fillReceipt(main, MEAL, { amount: '0', number: 'V-2' });
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(main.getByRole('alert').first()).toContainText('操作失败');
  await page.reload();
  // Above the SGD 50.00 per-claim limit: refused by the server.
  form = await fillReceipt(main, MEAL, { amount: '60.00', number: 'V-3' });
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(main.getByRole('alert').first()).toContainText(
    '报销限额未设置或已超出，请联系 HR 检查类别规则和余额。'
  );
  await page.reload();
  // Foreign currency: both amounts plus explicit rate confirmation.
  form = await fillReceipt(main, MEAL, { amount: '1', number: 'V-4' });
  await form.getByRole('combobox', { name: '收据币种' }).selectOption('MYR');
  const fx = form.getByRole('group', { name: '汇率换算' });
  await expect(fx).toBeVisible();
  await fx.getByRole('textbox', { name: '原币金额 (MYR)' }).fill('100.00');
  await fx.getByRole('textbox', { name: '报销币种金额 (SGD)' }).fill('30.00');
  await form.getByLabel('汇率依据').fill('E2E bank rate');
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(main.getByRole('alert').first()).toContainText(
    '请核对汇率及其依据，并勾选确认后再保存。'
  );
  await expect(main.getByText(/状态: 草稿/)).toHaveCount(0);
});

test('employee saves, edits and submits a receipt claim; quota reserves it', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  const form = await fillReceipt(main, MEAL, {
    amount: '35.50',
    number: 'R-1',
  });
  await saveDraft(main, form);
  const card = detail(main, MEAL);
  await expect(card).toContainText('服务端计算金额: SGD 35.50');
  await expect(row(main, `${MEAL} · SGD 35.50 · 草稿`)).toBeVisible();

  await card.getByRole('button', { name: '修改已保存草稿' }).click();
  const receipt = card.getByRole('group', { name: '收据 1' });
  await receipt.getByRole('textbox', { name: /原币金额/ }).fill('42.00');
  const confirm = receipt.getByRole('checkbox', { name: '确认此收据信息' });
  if (await confirm.count()) await confirm.check();
  await card.getByRole('button', { name: '保存修改' }).click();
  await expect(card).toContainText('服务端计算金额: SGD 42.00');

  await card.getByRole('button', { name: '提交', exact: true }).click();
  await expect(card).toContainText('状态: 待审批');
  await expect(row(main, `${MEAL} · SGD 42.00 · 待审批`)).toBeVisible();
  await expect(
    card.getByRole('button', { name: '修改已保存草稿' })
  ).toHaveCount(0);
  // Employees never get approve controls on their own claim.
  await expect(card.getByRole('button', { name: '批准' })).toHaveCount(0);

  await newClaim(main)
    .getByRole('combobox', { name: '报销类别' })
    .selectOption({ label: `${MEAL} (SGD)` });
  await newClaim(main).getByLabel('费用日期').fill(TODAY);
  await expect(quota(main, '本月', '待审批占用')).toContainText('42.00');
  await expect(quota(main, '本月', '可用')).toContainText('58.00');
});

test('HR approves the claim; finance only gets the read-only pending list', async ({
  as,
  browser,
  suite,
}) => {
  const finance = await as('finance');
  const fMain = await openClaims(finance, suite);
  await fMain.getByRole('button', { name: '待审报销（仅查看）' }).click();
  await openRow(fMain, `${people.w.fullName} · ${MEAL} · SGD 42.00`);
  await expect(detail(fMain, MEAL)).toContainText('状态: 待审批');
  await expect(fMain.getByRole('button', { name: '批准' })).toHaveCount(0);
  await expect(fMain.getByRole('textbox', { name: '审批意见' })).toHaveCount(0);

  const hr = await as('hr');
  const main = await openClaims(hr, suite);
  await main.getByRole('button', { name: '待我审批' }).click();
  await openRow(main, `${people.w.fullName} · ${MEAL} · SGD 42.00`);
  const card = detail(main, MEAL);
  const approve = card.getByRole('button', { name: '批准' });
  await expect(approve).toBeDisabled(); // a decision reason is required
  await card
    .getByRole('textbox', { name: '审批意见' })
    .fill('E2E 收据核对无误');
  await approve.click();
  await expect(card).toContainText('状态: 已批准');

  const page = await employeePage(browser);
  const own = await openClaims(page, suite);
  await expect(row(own, `${MEAL} · SGD 42.00 · 已批准`)).toBeVisible();
  await newClaim(own)
    .getByRole('combobox', { name: '报销类别' })
    .selectOption({ label: `${MEAL} (SGD)` });
  await newClaim(own).getByLabel('费用日期').fill(TODAY);
  await expect(quota(own, '本月', '已批准')).toContainText('42.00');
  await expect(quota(own, '本月', '待审批占用')).toContainText('0.00');
  await expect(quota(own, '本月', '可用')).toContainText('58.00');
});

test('HR rejects a claim with a reason and the reservation is released', async ({
  as,
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  const form = await fillReceipt(main, MEAL, {
    amount: '20.00',
    number: 'R-2',
  });
  await saveDraft(main, form);
  await detail(main, MEAL)
    .getByRole('button', { name: '提交', exact: true })
    .click();
  await expect(detail(main, MEAL)).toContainText('状态: 待审批');

  const hr = await as('hr');
  const hMain = await openClaims(hr, suite);
  await hMain.getByRole('button', { name: '待我审批' }).click();
  await openRow(hMain, `${people.w.fullName} · ${MEAL} · SGD 20.00`);
  const card = detail(hMain, MEAL);
  await card
    .getByRole('textbox', { name: '审批意见' })
    .fill('E2E 收据日期不符');
  await card.getByRole('button', { name: '拒绝' }).click();
  await expect(card).toContainText('状态: 已拒绝');

  const own = await openClaims(page, suite);
  await expect(row(own, `${MEAL} · SGD 20.00 · 已拒绝`)).toBeVisible();
  await newClaim(own)
    .getByRole('combobox', { name: '报销类别' })
    .selectOption({ label: `${MEAL} (SGD)` });
  await newClaim(own).getByLabel('费用日期').fill(TODAY);
  await expect(quota(own, '本月', '待审批占用')).toContainText('0.00');
  await expect(quota(own, '本月', '可用')).toContainText('58.00');
});

test('claimant sees why the claim was rejected', async ({ browser, suite }) => {
  // Regression: the reviewer's 审批意见 used to be stored but never shown.
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  await openRow(main, `${MEAL} · SGD 20.00 · 已拒绝`);
  await expect(detail(main, MEAL)).toContainText('状态: 已拒绝');
  await expect(
    detail(main, MEAL).getByTestId('claim-decision-reason')
  ).toHaveText('审批意见: E2E 收据日期不符');
});

test('employee withdraws a saved draft with a reason', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  const form = await fillReceipt(main, MEAL, {
    amount: '15.00',
    number: 'R-3',
  });
  await saveDraft(main, form);
  const card = detail(main, MEAL);
  const withdraw = card.getByRole('button', { name: '撤销草稿' });
  await card
    .getByRole('textbox', { name: '撤销草稿的原因' })
    .fill('E2E 重复录入');
  page.once('dialog', (d) => {
    expect(d.message()).toContain('确认撤销此草稿？');
    void d.accept();
  });
  await withdraw.click();
  await expect(card).toContainText('状态: 已撤回');
  await expect(row(main, `${MEAL} · SGD 15.00 · 已撤回`)).toBeVisible();
  await expect(
    card.getByRole('button', { name: '提交', exact: true })
  ).toHaveCount(0);
});

test('mileage claim: distance validation, server-computed amount, submit', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  const form = newClaim(main);
  await form
    .getByRole('combobox', { name: '报销类别' })
    .selectOption({ label: `${KM} (SGD)` });
  await expect(form.getByRole('textbox', { name: '商户' })).toHaveCount(0);
  await expect(form).toContainText('报销金额由服务端根据已发布费率计算。');
  await form.getByLabel('费用日期').fill(TODAY);
  await form.getByLabel('行程路线').fill('E2E Jurong → Tuas');
  await form.getByLabel('用途').fill('E2E 工地往返');
  await form.getByLabel('距离（公里）').fill('0');
  await form.getByRole('button', { name: '保存草稿' }).click();
  await expect(
    main.getByText('请输入 0.001–10,000 公里，最多三位小数。').first()
  ).toBeVisible();
  await form.getByLabel('距离（公里）').fill('12.5');
  await saveDraft(main, form);
  // 12.5 km × 60 cents/km = SGD 7.50, computed by the server.
  const card = detail(main, KM);
  await expect(card).toContainText('服务端计算金额: SGD 7.50');
  const submitted = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().includes('/api/hr/claims') &&
      (r.request().postData() ?? '').includes('"action":"submit"')
  );
  await card.getByRole('button', { name: '提交', exact: true }).click();
  mileageClaim = (await (await submitted).json()).data;
  await expect(card).toContainText('状态: 待审批');
  await expect(row(main, `${KM} · SGD 7.50 · 待审批`)).toBeVisible();
});

test('employee can withdraw a submitted claim from the claim page', async ({
  browser,
  suite,
}) => {
  // Regression: a submitted claim used to have no withdraw control. This test
  // only checks the control; the next test performs the withdrawal.
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  await openRow(main, `${KM} · SGD 7.50 · 待审批`);
  await expect(detail(main, KM)).toContainText('状态: 待审批');
  const card = detail(main, KM);
  const withdraw = card.getByRole('button', { name: '撤回报销' });
  await expect(withdraw).toBeDisabled();
  await card
    .getByRole('textbox', { name: '撤回报销的原因' })
    .fill('E2E 行程取消');
  await expect(withdraw).toBeEnabled();
});

test('submitted claim withdrawn through the API shows 已撤回', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const res = await page.request.post('/api/hr/claims', {
    headers: { Origin: E2E_ORIGIN },
    data: {
      companyId: suite.companyId,
      action: 'decide',
      input: {
        id: mileageClaim.id,
        version: mileageClaim.version,
        operationKey: crypto.randomUUID(),
        decision: 'withdraw',
        reason: 'E2E 行程取消',
      },
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  const main = await openClaims(page, suite);
  await expect(row(main, `${KM} · SGD 7.50 · 已撤回`)).toBeVisible();
});

test('foreign-currency claim is converted with the confirmed manual rate', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  const form = await fillReceipt(main, MEAL, { amount: '1', number: 'FX-1' });
  await form.getByRole('combobox', { name: '收据币种' }).selectOption('MYR');
  const fx = form.getByRole('group', { name: '汇率换算' });
  await expect(fx).toContainText('填写价值相等的两个金额；汇率由人工提供。');
  // The receipt amount field is relabelled to the receipt currency.
  await form
    .getByRole('textbox', { name: '原币金额 (MYR)' })
    .first()
    .fill('100.00');
  await fx.getByRole('textbox', { name: '原币金额 (MYR)' }).fill('100.00');
  await fx.getByRole('textbox', { name: '报销币种金额 (SGD)' }).fill('30.00');
  await form.getByLabel('汇率依据').fill('E2E bank rate 0.30');
  await form.getByRole('checkbox', { name: '我已核对汇率及其依据' }).check();
  await form.getByRole('checkbox', { name: '确认收据信息无误' }).check();
  await saveDraft(main, form);
  const card = detail(main, MEAL);
  await expect(card).toContainText('服务端计算金额: SGD 30.00');
  await expect(card).toContainText('MYR');
  await card.getByRole('button', { name: '提交', exact: true }).click();
  await expect(card).toContainText('状态: 待审批');
  await expect(row(main, `${MEAL} · SGD 30.00 · 待审批`)).toBeVisible();
});

test('receipt-required category blocks submit until a PNG receipt is linked', async ({
  browser,
  suite,
}) => {
  const page = await employeePage(browser);
  const main = await openClaims(page, suite);
  const form = await fillReceipt(main, TAXI, {
    amount: '18.40',
    number: 'T-1',
  });
  await saveDraft(main, form);
  const card = detail(main, TAXI);
  await card.getByRole('button', { name: '提交', exact: true }).click();
  await expect(main.getByRole('alert').first()).toContainText(
    '请先上传收据，将文件加入草稿并关联到收据后再提交。'
  );
  await expect(card).toContainText('状态: 草稿');

  const file = card.getByLabel('收据文件（PDF、PNG 或 JPEG，最大 3 MiB）');
  // A plain-text file is refused before anything is uploaded.
  let posted = false;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/hr/claim-receipts'))
      posted = true;
  });
  await file.setInputFiles({
    name: 'receipt.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not a receipt'),
  });
  await card.getByRole('button', { name: '上传收据' }).click();
  await expect(main.getByRole('alert').first()).toContainText('操作失败');
  expect(posted).toBe(false);

  await file.setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: pngBuffer(),
  });
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().includes('/api/hr/claim-receipts')
  );
  await card.getByRole('button', { name: '上传收据' }).click();
  const upload = await response;
  if (upload.status() === 503) {
    // Private receipt storage needs CONFIG_ENCRYPTION_KEY, which the e2e env
    // does not set: the server fails closed and the UI asks for a retry of
    // the same (idempotent) upload instead of guessing the outcome.
    test.info().annotations.push({
      type: 'gap',
      description:
        'receipt upload 503: CONFIG_ENCRYPTION_KEY not set in e2e env',
    });
    await expect(main.getByRole('alert').first()).toContainText(
      '操作结果不确定，请先重试同一操作。'
    );
    await expect(main.getByRole('button', { name: '重试' })).toBeVisible();
    await expect(
      card.getByRole('button', { name: '提交', exact: true })
    ).toBeDisabled();
    await page.reload();
    const again = await openClaims(page, suite);
    await expect(row(again, `${TAXI} · SGD 18.40 · 草稿`)).toBeVisible();
    return;
  }
  expect(upload.status()).toBe(200);
  await expect(card).toContainText('收据已上传，请先关联到报销单。');
  await card.getByRole('button', { name: '关联收据' }).first().click();
  await card.getByRole('button', { name: '关联收据' }).click();
  await card.getByRole('button', { name: '提交', exact: true }).click();
  await expect(card).toContainText('状态: 待审批');
});
