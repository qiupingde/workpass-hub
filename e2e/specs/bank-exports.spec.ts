// 工资银行批量导出 (/hr/bank-exports): page structure, approved payroll as a
// batch candidate, internal review XLSX download, bank-data encryption guard
// on profile and beneficiary save, and role permission denials.
//
// GAP: the e2e environment (e2e/support/env.ts) sets no CONFIG_ENCRYPTION_KEY,
// so the server correctly refuses to store any bank account data. Profiles,
// beneficiary slots, batch create/export/download/submit/cancel/reconcile all
// depend on a saved profile + beneficiary and cannot run here; see the fixme.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

import { financeSeed, gotoReady } from '../support/finance-helpers';
import {
  expect,
  hrPath,
  test,
  trackPageErrors,
  type Suite,
} from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

let paid = '';
let unpaid = '';

async function open(page: Page, suite: Suite) {
  // Ready once the tabs (allowed) or the permission alert (denied) render.
  await gotoReady(page, hrPath(suite, '/hr/bank-exports'), (p) =>
    p
      .getByRole('main')
      .getByRole('tablist')
      .or(p.getByRole('main').getByText('你没有执行此操作的权限'))
  );
  const main = page.getByRole('main');
  return main;
}

test.beforeAll(async ({ suite }) => {
  paid = `Bank Worker ${suite.runId}`;
  unpaid = `Bank Idle ${suite.runId}`;
  financeSeed(suite, {
    people: [
      {
        fullName: paid,
        personnelCode: `BNK-${suite.runId}`,
        approvedPayroll: { period: '2026-10', grossCents: 123400 },
      },
      { fullName: unpaid, personnelCode: `BNI-${suite.runId}` },
    ],
  });
});

test('admin sees the export workflow with the approved payroll as a candidate', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const errors = trackPageErrors(page);
  const main = await open(page, suite);
  const tabs = main.getByRole('tablist', { name: '工资银行批量导出' });
  for (const name of [
    '创建付款批次',
    '内部付款核对',
    '批次历史与银行结果',
    '账户及付款规范',
  ])
    await expect(tabs.getByRole('tab', { name })).toBeVisible();
  await expect(main.getByText('1 · 工资已批准')).toBeVisible();

  await tabs.getByRole('tab', { name: '创建付款批次' }).click();
  const panel = main.getByRole('tabpanel', { name: '创建付款批次' });
  await expect(
    panel.getByRole('heading', { name: '创建付款批次', level: 2 })
  ).toBeVisible();
  // No enabled profile yet: creation is blocked with an explanation.
  await expect(
    panel.getByText('创建批次前，请配置并启用经银行确认的付款规范及付款账户。')
  ).toBeVisible();
  const candidate = panel.getByRole('row').filter({ hasText: paid });
  await expect(candidate).toContainText('2026-10');
  await expect(candidate).toContainText('1,234.00');
  // No beneficiary account on file: the row cannot be selected.
  const pick = candidate.getByRole('checkbox');
  if (await pick.count()) await expect(pick).toBeDisabled();
  await expect(panel.getByRole('row').filter({ hasText: unpaid })).toHaveCount(
    0
  );

  await tabs.getByRole('tab', { name: '批次历史与银行结果' }).click();
  await expect(main.getByText(/暂无付款批次/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('internal review downloads an XLSX workbook', async ({ as, suite }) => {
  const page = await as('admin');
  const main = await open(page, suite);
  await main.getByRole('tab', { name: '内部付款核对' }).click();
  const panel = main.getByRole('tabpanel', { name: '内部付款核对' });
  await expect(panel.getByText('待付工资记录：1 条')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: '下载 Excel (XLSX)' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const bytes = readFileSync((await download.path())!);
  // XLSX is a ZIP container: local file header "PK\x03\x04".
  expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  expect(bytes.includes(Buffer.from('xl/worksheets/'))).toBe(true);
  expect(bytes.length).toBeGreaterThan(500);
});

test('bank account data is never stored without the encryption key', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const main = await open(page, suite);
  const panel = main.getByRole('tabpanel', { name: '账户及付款规范' });
  await panel.getByRole('textbox', { name: '配置名称' }).fill('E2E DBS');
  await panel.getByRole('textbox', { name: '付款户名' }).fill('E2E Employer');
  await panel
    .getByRole('textbox', { name: '付款银行 BIC' })
    .fill('DBSSSGSGXXX');
  await panel.getByRole('textbox', { name: '付款账号' }).fill('001234567890');
  await panel.getByRole('textbox', { name: '公司核准的银行规范 JSON' }).fill(
    JSON.stringify({
      templateId: 'synthetic-e2e-only',
      specVersion: 'TEST-1',
      bankId: 'DBS',
      companyApproved: true,
      approval: {
        approvedBy: 'E2E Finance',
        approvedAt: '2026-10-26T00:00:00.000Z',
        source: 'Synthetic e2e fixture; not bank compatible',
      },
      format: {
        kind: 'csv',
        encoding: 'ascii',
        lineEnding: 'CRLF',
        bom: false,
        finalNewline: true,
        fileNamePattern: 'E2E_{batchId}.csv',
        delimiter: ',',
        quote: 'rfc4180',
        itemFields: [
          { source: 'item.instructionId' },
          { source: 'item.bankAccount' },
          { source: 'item.amountCents', format: 'amount-decimal' },
        ],
      },
    })
  );
  await panel
    .getByRole('textbox', { name: '公司确认记录编号（必填）' })
    .fill('E2E-EVIDENCE');
  await panel.getByRole('checkbox', { name: /我确认本公司已核对/ }).check();
  await panel
    .getByRole('checkbox', { name: '启用此经本公司确认的导出配置' })
    .check();
  await panel.getByRole('button', { name: '保存付款配置' }).click();
  await expect(panel.getByRole('alert').first()).toContainText(
    '银行资料加密服务尚未配置'
  );
  await page.reload();
  await expect(
    main.getByRole('combobox', { name: '选择付款规范配置' }).getByRole('option')
  ).toHaveText(['新建付款配置']);

  // Beneficiary slots: account 1 / account 2, both guarded the same way.
  const employee = main.getByRole('combobox', { name: '员工' }).first();
  await employee.selectOption({ label: `${paid} · BNK-${suite.runId}` });
  const slot = main.getByRole('combobox', { name: '账户 1' });
  await expect(slot.getByRole('option')).toHaveText(['账户 1', '账户 2']);
  await slot.selectOption({ label: '账户 2' });
  await main.getByRole('textbox', { name: '收款户名' }).fill(paid);
  await main.getByRole('textbox', { name: '收款银行 BIC' }).fill('OCBCSGSGXXX');
  await main.getByRole('textbox', { name: '收款账号' }).fill('5012345678');
  await main.getByRole('button', { name: '保存收款账户' }).click();
  await expect(
    main.getByRole('alert').filter({ hasText: '银行资料加密服务尚未配置' })
  ).toBeVisible();
});

test('finance holds bankExport permissions and can open the page', async ({
  as,
  suite,
}) => {
  const page = await as('finance');
  const main = await open(page, suite);
  await expect(main.getByRole('tab', { name: '创建付款批次' })).toBeVisible();
  await expect(main.getByRole('tab', { name: '账户及付款规范' })).toBeVisible();
  // The HR finance tab links here for finance.
  await gotoReady(page, hrPath(suite, '/hr', { tab: 'finance' }), (p) =>
    p.getByRole('main').getByRole('button', { name: '全部' })
  );
  await expect(
    page.getByRole('main').getByRole('link', { name: '工资银行批量导出' })
  ).toBeVisible();
});

for (const role of ['hr', 'caseworker', 'foreman'] as const)
  test(`${role} is denied bank exports`, async ({ as, suite }) => {
    const page = await as(role);
    const main = await open(page, suite);
    await expect(main.getByRole('alert')).toContainText(
      '你没有执行此操作的权限'
    );
    await expect(main.getByRole('tab')).toHaveCount(0);
    await expect(main.getByText(paid)).toHaveCount(0);
    const read = await page.request.get(
      `/api/hr/bank-exports?companyId=${suite.companyId}`
    );
    expect(read.status()).toBe(403);
    const write = await page.request.post('/api/hr/bank-exports', {
      data: {
        companyId: suite.companyId,
        action: 'profile.save',
        bankId: 'DBS',
        label: 'denied',
      },
    });
    expect(write.status()).toBeGreaterThanOrEqual(400);
    expect(write.status()).toBeLessThan(500);
    expect(await write.text()).not.toContain('"id"');
  });

test.fixme('profile → beneficiary → batch → export → submit → cancel → reconcile', async () => {
  // Needs CONFIG_ENCRYPTION_KEY (>= 32 chars) in e2e/support/env.ts e2eEnv and
  // a server restart. Then: save profile (synthetic CSV template), save and
  // confirm a beneficiary (maker-checker: a second admin/finance confirms),
  // create a batch from the approved payroll, export, download and check the
  // CSV bytes (ASCII, CRLF), record submission, reconcile one item, cancel
  // another batch, and verify payroll paid/bankReserved amounts.
});
