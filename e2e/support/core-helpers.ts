// Shared UI helpers for the core HR specs (company, members, people,
// applications, documents). Server-side prerequisites go through
// core-seed.ts in a child process (same pattern as seed.ts).
import { execFileSync } from 'node:child_process';
import {
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { e2eEnv } from './env';
import { test as base, type Suite } from './fixtures';

/**
 * Create people (and add existing accounts as members) in a suite company
 * via the server command layer (see core-seed.ts).
 */
export function seedPeople(
  suite: Pick<Suite, 'companyId' | 'actors'>,
  people: Record<string, unknown>[],
  members: { email: string; role: string }[] = []
): { id: string; fullName: string }[] {
  return seedCore(suite, { people, members }).people;
}

/** Like seedPeople, plus draft applications (person = index into people). */
export function seedCore(
  suite: Pick<Suite, 'companyId' | 'actors'>,
  input: {
    people?: Record<string, unknown>[];
    members?: { email: string; role: string }[];
    applications?: { person: number; reference: string }[];
  }
): {
  people: { id: string; fullName: string }[];
  applications: { id: string; personId: string; reference: string }[];
} {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const out = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'e2e/support/core-seed.ts',
          JSON.stringify({
            companyId: suite.companyId,
            adminUserId: suite.actors.admin.id,
            ...input,
          }),
        ],
        { env: { ...process.env, ...e2eEnv }, stdio: 'pipe' }
      ).toString();
      return JSON.parse(out.slice(out.lastIndexOf('@@') + 2));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/**
 * better-auth rate-limits /api/auth/* per client IP. Every e2e worker (and
 * every parallel spec run) shares 127.0.0.1, so a busy run can get a 429 on
 * get-session and the app then renders the signed-out state. Retry those
 * 429s with a short backoff so specs exercise the app, not the shared bucket.
 */
export async function retryAuthRateLimit(ctx: BrowserContext) {
  await ctx.route('**/api/auth/**', async (route) => {
    for (let attempt = 0; ; attempt++) {
      const response = await route.fetch();
      if (response.status() !== 429 || attempt >= 20)
        return route.fulfill({ response });
      await new Promise((r) => setTimeout(r, 750));
    }
  });
}

/** fixtures.test whose `as()` pages retry auth rate-limit responses. */
export const test = base.extend({
  as: async ({ as }, use) => {
    await use(async (who) => {
      const page = await as(who);
      await retryAuthRateLimit(page.context());
      return page;
    });
  },
});

/** Pick an option in the app's searchable combobox (PersonCombobox). */
export async function chooseOption(
  scope: Page | Locator,
  label: string | RegExp,
  option: string | RegExp,
  search?: string
) {
  const box = scope.getByRole('combobox', { name: label }).first();
  await box.click();
  if (search !== undefined) await box.fill(search);
  const list = scope.getByRole('listbox', { name: label }).first();
  await list.getByRole('option', { name: option }).first().click();
}

/** The desktop sidebar (a hidden mobile copy also exists). */
export function sidebar(page: Page) {
  return page
    .getByRole('complementary', { name: '工作空间' })
    .getByRole('navigation')
    .first();
}

/** Open a record form dialog by title and return it. */
export function dialog(page: Page, name?: string | RegExp) {
  return name
    ? page.getByRole('dialog', { name })
    : page.getByRole('dialog').last();
}

/** Submit a RecordForm dialog ("保存记录") and wait until it closes. */
export async function saveRecord(
  d: Locator,
  button: string | RegExp = '保存记录'
) {
  await d.getByRole('button', { name: button }).click();
  await expect(d).toBeHidden();
}

/** yyyy-mm-dd in Asia/Singapore, offset by `days`. */
export function sgDate(days = 0) {
  const d = new Date(Date.now() + days * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Minimal valid one-page PDF containing `text`. */
export function pdfBuffer(text: string) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    (() => {
      const s = `BT /F1 12 Tf 10 50 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
      return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
    })(),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += String(o).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A valid 1x1 PNG. */
export function pngBuffer() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
}

/** ICAO 9303 check digit. */
export function mrzCheck(s: string) {
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const v =
      c === '<'
        ? 0
        : /\d/.test(c)
          ? Number(c)
          : c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
    sum += v * w[i % 3];
  }
  return String(sum % 10);
}

/**
 * Fictional TD3 passport MRZ (two 44-char lines) with valid check digits.
 * dob/expiry as YYMMDD.
 */
export function td3Mrz(o: {
  surname: string;
  given: string;
  number: string; // up to 9 chars
  nationality: string; // 3 letters
  dob: string;
  sex: 'M' | 'F';
  expiry: string;
}) {
  const name = `${o.surname}<<${o.given.replace(/ /g, '<')}`
    .toUpperCase()
    .padEnd(39, '<')
    .slice(0, 39);
  const l1 = `P<${o.nationality}${name}`;
  const num = o.number.toUpperCase().padEnd(9, '<');
  const personal = ''.padEnd(14, '<');
  const pc = mrzCheck(personal) === '0' ? '<' : mrzCheck(personal);
  const parts =
    num +
    mrzCheck(num) +
    o.nationality +
    o.dob +
    mrzCheck(o.dob) +
    o.sex +
    o.expiry +
    mrzCheck(o.expiry) +
    personal +
    pc;
  const composite =
    num +
    mrzCheck(num) +
    o.dob +
    mrzCheck(o.dob) +
    o.expiry +
    mrzCheck(o.expiry) +
    personal +
    pc;
  const l2 = parts + mrzCheck(composite);
  return [l1, l2];
}

/** Add existing accounts to a company as members, server-side. */
export function addMembers(
  suite: Pick<Suite, 'companyId' | 'actors'>,
  members: { email: string; role: string }[]
) {
  seedPeople(suite, [], members);
}
