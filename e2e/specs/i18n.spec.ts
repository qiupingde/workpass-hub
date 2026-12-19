// The 8 UI locales: HR home and key HR pages render translated headings with
// no raw message keys and no page errors; the banner language switcher
// changes locale and the choice persists after reload.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

import { expect, test, trackPageErrors } from '../support/fixtures';

const LOCALES = ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my'] as const;
const LOCALE_NAMES: Record<(typeof LOCALES)[number], string> = {
  en: 'English',
  zh: '简体中文',
  bn: 'বাংলা',
  ms: 'Bahasa Melayu',
  th: 'ไทย',
  hi: 'हिन्दी',
  my: 'မြန်မာ',
  ta: 'தமிழ்',
};
// English is the base locale and stays unprefixed (/hr); others are /zh/hr.
const prefix = (locale: string) => (locale === 'en' ? '' : '/' + locale);
const messages = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));

// A message key leaking into the UI looks like `hr.payrollSettlement.title`.
const RAW_KEY =
  /(?<![\w@./-])(?:hr|common|settings|admin|landing|blog)\.[A-Za-z_]\w*(?:\.\w+)*/g;

async function localeCookie(page: Page) {
  const cookies = await page.context().cookies();
  return cookies.find((c) => c.name === 'PARAGLIDE_LOCALE')?.value;
}

// The shared e2e SQLite can briefly report SQLITE_BUSY while other suites
// seed in parallel; one reload absorbs that without hiding a real failure.
async function gotoHeading(page: Page, url: string, heading: string) {
  const h1 = page.getByRole('heading', { level: 1, name: heading }).first();
  for (let attempt = 0; ; attempt++) {
    await page.goto(url);
    try {
      await expect(h1).toBeVisible({ timeout: attempt < 2 ? 8_000 : 15_000 });
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

/** Heading visible on the current URL (one reload on a transient DB lock). */
async function expectHeading(page: Page, heading: string) {
  const h1 = page.getByRole('heading', { level: 1, name: heading }).first();
  try {
    await expect(h1).toBeVisible({ timeout: 8_000 });
  } catch {
    await page.reload();
    await expect(h1).toBeVisible();
  }
}

async function rawKeys(page: Page) {
  const text = await page.locator('body').innerText();
  return [...text.matchAll(RAW_KEY)].map((m) => m[0]);
}

function pages(companyId: string) {
  const q = (extra = '') => `?companyId=${companyId}${extra}`;
  return [
    { path: '/hr' + q(), heading: 'hr.overview' },
    { path: '/hr' + q('&tab=people'), heading: 'hr.people' },
    {
      path: '/hr' + q('&tab=finance&financeTab=payrolls'),
      heading: 'hr.payrolls',
    },
    {
      path: '/hr-payroll-settlement' + q(),
      heading: 'hr.payrollSettlement.title',
    },
    { path: '/hr/bank-exports' + q(), heading: 'hr.bankExport.title' },
  ];
}

for (const locale of LOCALES)
  test(`${locale}: HR pages render translated without raw keys`, async ({
    as,
    suite,
  }) => {
    const page = await as('admin');
    const errors = trackPageErrors(page);
    const m = messages(locale);
    for (const { path, heading } of pages(suite.companyId)) {
      await gotoHeading(page, prefix(locale) + path, m[heading]);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.waitForLoadState('networkidle');
      expect(await rawKeys(page), `${locale}${path} raw keys`).toEqual([]);
    }
    await gotoHeading(
      page,
      `${prefix(locale)}/hr?companyId=${suite.companyId}`,
      m['hr.overview']
    );
    await expect(
      page.getByRole('banner').getByRole('button', {
        name: LOCALE_NAMES[locale],
      })
    ).toBeVisible();
    expect(errors, `${locale} page errors`).toEqual([]);
  });

test('banner language switcher changes locale and persists after reload', async ({
  as,
  suite,
}) => {
  const page = await as('admin');
  const errors = trackPageErrors(page);
  const en = messages('en');
  const zh = messages('zh');
  await gotoHeading(
    page,
    `/zh/hr?companyId=${suite.companyId}`,
    zh['hr.overview']
  );
  await page
    .getByRole('banner')
    .getByRole('button', { name: '简体中文' })
    .click();
  await page.getByRole('menuitem', { name: 'English' }).click();

  await expect(page).toHaveURL(/localhost:\d+\/hr\?/);
  await expectHeading(page, en['hr.overview']);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await localeCookie(page)).toBe('en');

  await page.reload();
  await expectHeading(page, en['hr.overview']);
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'English' })
  ).toBeVisible();

  // Switch to another script and back to Chinese.
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'English' })
    .click();
  await page.getByRole('menuitem', { name: 'ไทย' }).click();
  await expect(page).toHaveURL(/\/th\/hr/);
  const th = messages('th');
  await expectHeading(page, th['hr.overview']);
  expect(await localeCookie(page)).toBe('th');
  await page.reload();
  await expectHeading(page, th['hr.overview']);
  // In-app navigation keeps the chosen locale.
  await page
    .getByRole('complementary')
    .getByRole('button', { name: th['hr.people'] })
    .click();
  await expectHeading(page, th['hr.people']);
  await expect(page).toHaveURL(/\/th\/hr/);
  await page.getByRole('banner').getByRole('button', { name: 'ไทย' }).click();
  await page.getByRole('menuitem', { name: '简体中文' }).click();
  await expect(page).toHaveURL(/\/zh\/hr/);
  await expectHeading(page, zh['hr.overview']);
  expect(errors).toEqual([]);
});
