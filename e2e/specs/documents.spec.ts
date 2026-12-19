// 文件资料: upload attachments linked to a person (and an application), list
// and filter them, download through the permission-checked link, and make
// sure roles without documents.read cannot download.
import type { Page } from '@playwright/test';

import {
  chooseOption,
  pdfBuffer,
  pngBuffer,
  seedCore,
  sgDate,
  test,
} from '../support/core-helpers';
import { E2E_ORIGIN } from '../support/env';
import { expect, hrPath, type Suite } from '../support/fixtures';

test.describe.configure({ mode: 'serial' });

let seeded: ReturnType<typeof seedCore>;
const files = (suite: Suite) => ({
  pdf: {
    name: `passport-${suite.runId}.pdf`,
    mimeType: 'application/pdf',
    buffer: pdfBuffer(`E2E passport ${suite.runId}`),
  },
  png: {
    name: `permit-${suite.runId}.png`,
    mimeType: 'image/png',
    buffer: pngBuffer(),
  },
});
/** Download URLs captured from the UI, shared between serial tests. */
const links: Record<string, string> = {};

test.beforeAll(async ({ suite }) => {
  // People / applications themselves are covered by people & applications specs.
  const id = suite.runId.toUpperCase();
  seeded = seedCore(suite, {
    people: [
      {
        fullName: `E2E DOC ALPHA ${id}`,
        passportNumber: `DA${id}`,
        nationality: 'BGD',
      },
      {
        fullName: `E2E DOC BETA ${id}`,
        passportNumber: `DB${id}`,
        nationality: 'MMR',
      },
    ],
    applications: [{ person: 0, reference: `DOC-REF-${suite.runId}` }],
  });
});

async function openDocuments(page: Page, suite: Suite) {
  await page.goto(hrPath(suite, '/hr', { tab: 'documents' }));
  await expect(
    page.getByRole('main').getByRole('heading', { name: '文件资料', level: 2 })
  ).toBeVisible();
}

async function upload(
  page: Page,
  person: string,
  kind: string,
  file: { name: string; mimeType: string; buffer: Buffer },
  opts: { application?: string; expiresOn?: string } = {}
) {
  await page
    .getByRole('main')
    .getByRole('button', { name: '上传文件' })
    .click();
  const d = page.getByRole('dialog', { name: '上传文件' });
  await chooseOption(d, '人员', new RegExp(person), person);
  await chooseOption(d, '资料类型', kind);
  if (opts.application)
    await d
      .getByRole('radiogroup', { name: '关联申请' })
      .getByRole('radio', { name: new RegExp(opts.application) })
      .click();
  if (opts.expiresOn)
    await d.getByRole('textbox', { name: '有效截止日' }).fill(opts.expiresOn);
  await d.locator('input[type=file]').setInputFiles(file);
  await expect(d.getByText(file.name)).toBeVisible();
  await d.getByRole('button', { name: '上传文件' }).click();
  await expect(d).toBeHidden();
}

test('upload attachments linked to a person and an application', async ({
  as,
  suite,
}) => {
  const [alpha, beta] = seeded.people;
  const f = files(suite);
  const page = await as('caseworker');
  await openDocuments(page, suite);
  const main = page.getByRole('main');

  // Nothing can be uploaded without choosing a file.
  await main.getByRole('button', { name: '上传文件' }).click();
  const d = page.getByRole('dialog', { name: '上传文件' });
  await expect(d.getByRole('button', { name: '上传文件' })).toBeDisabled();
  await d.getByRole('button', { name: '取消' }).click();

  await upload(page, alpha.fullName, '护照', f.pdf, {
    application: `DOC-REF-${suite.runId}`,
    expiresOn: sgDate(400),
  });
  await upload(page, beta.fullName, '工作准证', f.png);

  const pdfRow = main.getByRole('row').filter({ hasText: f.pdf.name });
  await expect(pdfRow).toContainText(alpha.fullName);
  await expect(pdfRow).toContainText('护照');
  await expect(pdfRow).toContainText(sgDate(400));
  const pngRow = main.getByRole('row').filter({ hasText: f.png.name });
  await expect(pngRow).toContainText(beta.fullName);
  await expect(pngRow).toContainText('工作准证');

  links.pdf = (await pdfRow
    .getByRole('link', { name: '查看文件' })
    .getAttribute('href'))!;
  links.png = (await pngRow
    .getByRole('link', { name: '查看文件' })
    .getAttribute('href'))!;
  expect(links.pdf).toContain('/api/hr/documents?companyId=');

  // Links are stored: person + application on the PDF, person only on the PNG.
  const ws = await (
    await page.request.get(`/api/hr/workspace?companyId=${suite.companyId}`)
  ).json();
  const docs = ws.data.documents as {
    filename: string;
    personId: string;
    applicationId: string | null;
  }[];
  expect(docs.find((x) => x.filename === f.pdf.name)).toMatchObject({
    personId: alpha.id,
    applicationId: seeded.applications[0].id,
  });
  expect(docs.find((x) => x.filename === f.png.name)).toMatchObject({
    personId: beta.id,
    applicationId: null,
  });

  // The person's dossier lists only that person's files.
  await pdfRow.getByRole('button', { name: alpha.fullName }).click();
  await main
    .getByRole('button', { name: '文件资料', exact: true })
    .first()
    .click();
  await expect(
    main.getByRole('row').filter({ hasText: f.pdf.name })
  ).toBeVisible();
  await expect(
    main.getByRole('row').filter({ hasText: f.png.name })
  ).toHaveCount(0);
});

test('list and filter files in 文件资料', async ({ as, suite }) => {
  const [alpha, beta] = seeded.people;
  const f = files(suite);
  const page = await as('hr');
  await openDocuments(page, suite);
  const main = page.getByRole('main');
  const rows = main.getByRole('row');
  await expect(rows.filter({ hasText: f.pdf.name })).toBeVisible();
  await expect(rows.filter({ hasText: f.png.name })).toBeVisible();

  const search = main.getByRole('textbox', { name: '搜索当前列表…' });
  await search.fill(`permit-${suite.runId}`);
  await expect(rows.filter({ hasText: f.png.name })).toBeVisible();
  await expect(rows.filter({ hasText: f.pdf.name })).toHaveCount(0);
  await search.fill(alpha.fullName);
  await expect(rows.filter({ hasText: f.pdf.name })).toBeVisible();
  await expect(rows.filter({ hasText: beta.fullName })).toHaveCount(0);
  await search.fill('');
  await expect(rows.filter({ hasText: f.png.name })).toBeVisible();
});

test('download through the permission-checked link returns the same bytes', async ({
  as,
  suite,
}) => {
  const f = files(suite);
  const page = await as('hr');
  await openDocuments(page, suite);

  // Clicking the link opens the file in a new tab.
  const row = page
    .getByRole('main')
    .getByRole('row')
    .filter({ hasText: f.png.name });
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    row.getByRole('link', { name: '查看文件' }).click(),
  ]);
  await expect(popup).toHaveURL(/\/api\/hr\/documents\?companyId=/);
  await popup.close();

  for (const [key, file] of [
    ['pdf', f.pdf],
    ['png', f.png],
  ] as const) {
    const res = await page.request.get(links[key]);
    expect(res.status(), key).toBe(200);
    expect(res.headers()['content-type']).toContain(file.mimeType);
    expect(res.headers()['content-disposition']).toContain(
      encodeURIComponent(file.name)
    );
    expect(res.headers()['cache-control']).toContain('no-store');
    expect(Buffer.compare(await res.body(), file.buffer), key).toBe(0);
  }
});

test('roles without documents.read cannot list or download files', async ({
  as,
  suite,
  playwright,
}) => {
  const f = files(suite);
  for (const role of ['finance', 'foreman'] as const) {
    const page = await as(role);
    // Direct download by URL is refused.
    const res = await page.request.get(links.pdf);
    expect(res.status(), role).toBeGreaterThanOrEqual(400);
    expect(Buffer.compare(await res.body(), f.pdf.buffer)).not.toBe(0);
    // Not part of the workspace payload either.
    const ws = await page.request.get(
      `/api/hr/workspace?companyId=${suite.companyId}`
    );
    expect(await ws.text()).not.toContain(f.pdf.name);
  }

  // finance opening the tab by URL sees no files and cannot upload.
  const finance = await as('finance');
  await finance.goto(hrPath(suite, '/hr', { tab: 'documents' }));
  const main = finance.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(main.getByText(f.pdf.name)).toHaveCount(0);
  await expect(main.getByText(f.png.name)).toHaveCount(0);
  await expect(main.getByRole('button', { name: '上传文件' })).toHaveCount(0);

  // An account outside the company cannot use the link, nor can anonymous.
  const outsider = await as('loner');
  const outRes = await outsider.request.get(links.pdf);
  expect(outRes.status()).toBeGreaterThanOrEqual(400);
  expect(Buffer.compare(await outRes.body(), f.pdf.buffer)).not.toBe(0);
  const anon = await playwright.request.newContext({ baseURL: E2E_ORIGIN });
  const anonRes = await anon.get(links.pdf);
  expect(anonRes.status()).toBeGreaterThanOrEqual(400);
  expect(Buffer.compare(await anonRes.body(), f.pdf.buffer)).not.toBe(0);
  await anon.dispose();
});
