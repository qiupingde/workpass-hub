import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq, inArray, sql } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';

import { readPayrollXlsxParts } from '../src/modules/hr/payroll-import/xlsx-container';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-import-preview-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-preview-test-only',
  VITE_APP_URL: 'http://localhost:3000',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const d1 = process.env.HR_IMPORT_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { hrPerson, hrMembership } =
  await import('../src/config/db/hr-core-schema');
const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
const { hrPayrollWindow } =
  await import('../src/config/db/hr-payroll-window-schema');
const { hrTenantRolePolicy } =
  await import('../src/config/db/hr-tenant-templates-schema');
const { session } = await import('../src/config/db/schema');
const { getAuth } = await import('../src/core/auth');
const { createCompany, getContext } = await import('../src/modules/hr/core');
const { previewCompanyPayrollWorkbook } =
  await import('../src/modules/hr/payroll-import/company-preview');
const { handlePayrollImportPreview } =
  await import('../src/server/hr/payroll-import-http');
const { reservePayrollImport } =
  await import('../src/modules/hr/payroll-import/reserve');
const { hrPayrollImportBatch } =
  await import('../src/config/db/hr-payroll-import-schema');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

test(
  'payroll import preview handles 5000 synthetic employees without truncating matches',
  { skip: process.env.HR_IMPORT_SCALE !== '1' },
  async (t) => {
    const f = await quantityFixture();
    const bytes = await readFile(
      'tests/fixtures/payroll-import-synthetic.xlsx'
    );
    const values = JSON.stringify(Array.from({ length: 5000 }, (_, i) => i));
    const now = Date.now();
    await db()
      .run(sql`insert into hr_person (id, company_id, full_name, personnel_code, created_by, created_at, updated_at)
      select 'import-scale-' || value, ${f.company.id}, 'Synthetic scale employee', 'IMPORT-' || value, ${f.ids.admin!}, ${now}, ${now}
      from json_each(${values})`);
    await db()
      .update(hrPerson)
      .set({ personnelCode: '00123' })
      .where(eq(hrPerson.id, f.person.id));
    const started = performance.now();
    const result = await previewCompanyPayrollWorkbook(f.admin, bytes, {
      sheetId: 'rId1',
      headerRow: 1,
      mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
    });
    assert.equal(result.matches[0].personId, f.person.id);
    assert.equal(result.matches[0].outcome, 'matched');
    assert.equal(result.matches[0].existingPostingMonthCount, 0);
    await db()
      .update(hrPerson)
      .set({ personnelCode: '00123' })
      .where(eq(hrPerson.id, 'import-scale-4999'));
    const duplicate = await previewCompanyPayrollWorkbook(f.admin, bytes, {
      sheetId: 'rId1',
      headerRow: 1,
      mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
    });
    assert.equal(duplicate.matches[0].outcome, 'ambiguous');
    assert.equal(duplicate.matches[0].personId, null);
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayroll)
          .where(eq(hrPayroll.companyId, f.company.id))
      ).length,
      0
    );
    t.diagnostic(
      JSON.stringify({
        employees: 5000,
        elapsedMs: Math.round(performance.now() - started),
        mode: d1 ? 'local-d1' : 'sqlite',
      })
    );
  }
);

test(
  'payroll import preview refuses an oversized payroll history snapshot',
  { skip: process.env.HR_IMPORT_SCALE !== '1' },
  async () => {
    const f = await quantityFixture();
    const bytes = await readFile(
      'tests/fixtures/payroll-import-synthetic.xlsx'
    );
    await db()
      .update(hrPerson)
      .set({ personnelCode: '00123' })
      .where(eq(hrPerson.id, f.person.id));
    const values = JSON.stringify(Array.from({ length: 10001 }, (_, i) => i));
    const now = Date.now();
    await db()
      .run(sql`insert into hr_payroll (id, company_id, person_id, period, gross_cents, status, created_by, created_at, updated_at)
      select 'history-scale-' || value, ${f.company.id}, ${f.person.id}, '2030-01', 100, 'void', ${f.ids.admin!}, ${now}, ${now}
      from json_each(${values})`);
    await assert.rejects(
      () =>
        previewCompanyPayrollWorkbook(f.admin, bytes, {
          sheetId: 'rId1',
          headerRow: 1,
          mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
        }),
      /too many existing payroll records/i
    );
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.ids.admin!,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
    const response = await handlePayrollImportPreview(
      new Request(
        `http://localhost:3000/api/hr/payroll-import-preview?companyId=${f.company.id}&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3`,
        {
          method: 'POST',
          headers: {
            origin: 'http://localhost:3000',
            'content-type': 'application/octet-stream',
            cookie: `${cookieName}=${encodeURIComponent(signed)}`,
          },
          body: bytes,
        }
      )
    );
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.reasonCode, 'payroll_import_capacity');
    assert.equal(body.data, undefined);
    const [count] = await db()
      .select({ count: sql<number>`count(*)` })
      .from(hrPayroll)
      .where(eq(hrPayroll.companyId, f.company.id));
    assert.equal(count.count, 10001);
  }
);

test('workbook preview rejects a personnel code changed after matching snapshot', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.ids.admin!,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrPerson) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrPerson)
                    .set({ personnelCode: 'changed' })
                    .where(eq(hrPerson.id, f.person.id));
                }
                return rows;
              },
              reject
            )
            .then(resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  try {
    await assert.rejects(
      () =>
        previewCompanyPayrollWorkbook(f.admin, bytes, {
          sheetId: 'rId1',
          headerRow: 1,
          mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
        }),
      /employee.*changed/i
    );
    assert.equal(injected, true);
    await database
      .update(hrPerson)
      .set({ personnelCode: '00123' })
      .where(eq(hrPerson.id, f.person.id));
    injected = false;
    const response = await handlePayrollImportPreview(
      new Request(
        `http://localhost:3000/api/hr/payroll-import-preview?companyId=${f.company.id}&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3`,
        {
          method: 'POST',
          headers: {
            origin: 'http://localhost:3000',
            'content-type': 'application/octet-stream',
            cookie: `${cookieName}=${encodeURIComponent(signed)}`,
          },
          body: bytes,
        }
      )
    );
    assert.equal(injected, true);
    assert.equal(response.status, 409);
    const result = await response.json();
    assert.equal(result.reasonCode, 'payroll_import_source_changed');
    assert.equal(result.data, undefined);
  } finally {
    database.select = originalSelect;
  }
});

test('workbook preview rejects payroll history changed after it was read', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const created = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrPayroll) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrPayroll)
                    .set({ status: 'void' })
                    .where(eq(hrPayroll.id, created.id));
                }
                return rows;
              },
              reject
            )
            .then(resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  try {
    await assert.rejects(
      () =>
        previewCompanyPayrollWorkbook(f.admin, bytes, {
          sheetId: 'rId1',
          headerRow: 1,
          mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
        }),
      /payroll.*changed/i
    );
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
});

test('workbook preview rejects a coverage window changed during the read', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const payroll = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const id = randomUUID();
  await db().insert(hrPayrollWindow).values({
    id,
    companyId: f.company.id,
    personId: f.person.id,
    startOn: '2030-01-01',
    endOn: '2030-01-15',
    postingMonth: '2030-01',
    scheduledPayOn: '2030-01-31',
    fixedAllowancePosting: 'month_end',
    timezone: 'Asia/Singapore',
    currentPayrollId: payroll.id,
    createdBy: f.ids.admin!,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await db()
    .update(hrPayroll)
    .set({ windowId: id })
    .where(eq(hrPayroll.id, payroll.id));
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrPayrollWindow) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrPayrollWindow)
                    .set({ endOn: '2030-01-20' })
                    .where(eq(hrPayrollWindow.id, id));
                }
                return rows;
              },
              reject
            )
            .then(resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  try {
    await assert.rejects(
      () =>
        previewCompanyPayrollWorkbook(
          f.admin,
          bytes,
          {
            sheetId: 'rId1',
            headerRow: 1,
            mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
          },
          { startOn: '2030-01-01', endOn: '2030-01-31' }
        ),
      /payroll.*changed/i
    );
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
});

test('HTTP workbook preview rejects a session revoked while the upload is read', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  for (const mode of ['inspect', 'preview']) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.ids.finance!,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
    let revoked = false;
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          await db().delete(session).where(eq(session.id, token));
          revoked = true;
          controller.enqueue(bytes);
          controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const query =
      mode === 'inspect'
        ? 'mode=inspect'
        : 'mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3';
    const request = new Request(
      `http://localhost:3000/api/hr/payroll-import-preview?companyId=${f.company.id}&${query}`,
      {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          'content-type': 'application/octet-stream',
          cookie: `${cookieName}=${encodeURIComponent(signed)}`,
        },
        body: body as unknown as BodyInit,
        duplex: 'half',
      } as RequestInit & { duplex: 'half' }
    );
    const response = await handlePayrollImportPreview(request);
    assert.equal(revoked, true);
    assert.equal(response.status, 409, mode);
    const payload = await response.json();
    assert.ok(!payload.data, mode);
  }
});

test('HTTP upload checks authentication, company permission, origin and size before returning private previews', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookie(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  }
  const finance = await cookie(f.ids.finance!),
    worker = await cookie(f.ids.worker!);
  const endpoint = `http://localhost:3000/api/hr/payroll-import-preview?companyId=${f.company.id}`;
  function request(
    query: string,
    sessionCookie?: string,
    overrides: Record<string, string> = {},
    body: BodyInit = bytes as unknown as BodyInit
  ) {
    return new Request(endpoint + query, {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
        ...(sessionCookie ? { cookie: sessionCookie } : {}),
        ...overrides,
      },
      body,
    });
  }
  assert.equal(
    (await handlePayrollImportPreview(request('&mode=inspect'))).status,
    401
  );
  assert.equal(
    (await handlePayrollImportPreview(request('&mode=inspect', worker))).status,
    403
  );
  assert.equal(
    (
      await handlePayrollImportPreview(
        request('&mode=inspect', finance, {
          origin: 'https://attacker.example',
        })
      )
    ).status,
    403
  );
  assert.equal(
    (
      await handlePayrollImportPreview(
        request('&mode=inspect', finance, { 'content-length': '2000001' })
      )
    ).status,
    413
  );
  assert.equal(
    (
      await handlePayrollImportPreview(
        request('&mode=inspect&mode=preview', finance)
      )
    ).status,
    400
  );
  const inspected = await handlePayrollImportPreview(
    request('&mode=inspect', finance)
  );
  assert.equal(inspected.status, 200);
  assert.match(inspected.headers.get('cache-control') ?? '', /no-store/);
  const metadata = await inspected.json();
  assert.equal(metadata.data.sheets[0].id, 'rId1');
  const parts = Object.fromEntries(readPayrollXlsxParts(bytes));
  const worksheet = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
  assert.ok(worksheet.includes('<row r="2">'));
  parts['xl/worksheets/sheet1.xml'] = strToU8(
    worksheet.replace('<row r="2">', '<row r="2" hidden="1">')
  );
  const hiddenWorkbook = zipSync(parts);
  const hiddenResponse = await handlePayrollImportPreview(
    request('&mode=inspect', finance, {}, hiddenWorkbook as unknown as BodyInit)
  );
  assert.equal(hiddenResponse.status, 200);
  const hiddenMetadata = await hiddenResponse.json();
  const hiddenRow = hiddenMetadata.data.sheets[0].rows.find(
    (row: { row: number }) => row.row === 2
  );
  assert.equal(hiddenRow.hidden, true);
  assert.ok(hiddenRow.cells.length > 0);
  assert.ok(
    hiddenRow.cells.every((cell: { value: string }) => cell.value === '')
  );
  assert.ok(
    hiddenMetadata.data.sheets[0].rows
      .find((row: { row: number }) => row.row === 1)
      .cells.some((cell: { value: string }) => cell.value !== '')
  );
  const hiddenPreview = await handlePayrollImportPreview(
    request(
      '&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3',
      finance,
      {},
      hiddenWorkbook as unknown as BodyInit
    )
  );
  assert.equal(hiddenPreview.status, 200);
  const hiddenPayload = await hiddenPreview.json();
  assert.equal(hiddenPayload.data.rows[0].employeeCode, '');
  assert.equal(hiddenPayload.data.rows[0].period, '');
  assert.equal(hiddenPayload.data.rows[0].grossCents, null);
  assert.equal(hiddenPayload.data.rows[0].deductionsCents, null);
  assert.equal(hiddenPayload.data.matches[0].personId, null);
  assert.equal(hiddenPayload.data.matches[0].outcome, 'invalid_code');
  const preview = await handlePayrollImportPreview(
    request(
      '&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3',
      finance
    )
  );
  assert.equal(preview.status, 200);
  const payload = await preview.json();
  assert.equal(payload.data.matches[0].personId, f.person.id);
  assert.equal(payload.data.rows[1].cellIssues[0].code, 'formula');
  const oldClient = await handlePayrollImportPreview(
    request(
      '&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3&coverageStart=2030-01-01&coverageEnd=2030-01-31',
      finance
    )
  );
  assert.equal(oldClient.status, 409);
  const partialCoverage = await handlePayrollImportPreview(
    request(
      '&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3&coverageStart=2030-01-01',
      finance,
      { 'X-WorkPass-Import-Coverage': 'v2' }
    )
  );
  assert.equal(partialCoverage.status, 400);
  const coveragePreview = await handlePayrollImportPreview(
    request(
      '&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3&coverageStart=2030-01-01&coverageEnd=2030-01-31',
      finance,
      { 'X-WorkPass-Import-Coverage': 'v2' }
    )
  );
  assert.equal(coveragePreview.status, 200);
  const coveragePayload = await coveragePreview.json();
  assert.equal(coveragePayload.data.matches[0].coverageConflictCount, 0);
  assert.equal(coveragePayload.data.matches[0].coverageUnknownCount, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    0
  );
  await db()
    .insert(hrTenantRolePolicy)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      role: 'finance',
      permissionsJson: JSON.stringify([]),
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const readOnly = await getContext(f.ids.finance!, f.company.id);
  assert.ok(!readOnly.permissions.includes('payroll.write'));
  assert.ok(readOnly.permissions.includes('finance.read'));
  assert.equal(
    (await handlePayrollImportPreview(request('&mode=inspect', finance)))
      .status,
    403
  );
  assert.equal(
    (
      await handlePayrollImportPreview(
        request(
          '&mode=preview&sheetId=rId1&headerRow=1&employeeCode=0&period=1&gross=2&deductions=3',
          finance
        )
      )
    ).status,
    403
  );
});

test('company preview uses real tenant data, checks current permissions, and never writes payroll', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const input = {
    sheetId: 'rId1',
    headerRow: 1,
    mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
  };
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'বাংলা "測試"\\code' })
    .where(eq(hrPerson.id, f.other.id));
  const otherCompany = await createCompany(f.ids.admin!, {
    name: 'Other synthetic company',
  });
  const otherContext = await getContext(f.ids.admin!, otherCompany.id);
  const otherPerson = await f.coreCommand(otherContext, 'person.save', {
    fullName: 'Other tenant employee',
    personnelCode: '00123',
    status: 'active',
  });

  const result = await previewCompanyPayrollWorkbook(
    f.contexts.finance!,
    bytes,
    input
  );
  assert.equal(result.matches[0].personId, f.person.id);
  assert.equal(result.matches[0].outcome, 'matched');
  assert.notEqual(result.matches[0].personId, otherPerson.id);
  assert.equal(result.rows[1].cellIssues[0].code, 'formula');
  await assert.rejects(
    () => previewCompanyPayrollWorkbook(f.contexts.worker!, bytes, input),
    /Permission denied/
  );
  await assert.rejects(
    () => previewCompanyPayrollWorkbook(f.contexts.hr!, bytes, input),
    /Permission denied/
  );

  await db()
    .update(hrPerson)
    .set({ personnelCode: 'different' })
    .where(eq(hrPerson.id, f.person.id));
  const missing = await previewCompanyPayrollWorkbook(f.admin, bytes, input);
  assert.equal(missing.matches[0].outcome, 'not_found');
  assert.equal(missing.matches[0].personId, null);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.contexts.finance!.membershipId));
  await assert.rejects(
    () => previewCompanyPayrollWorkbook(f.contexts.finance!, bytes, input),
    /Membership changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    0
  );
});

test('same posting month payroll history is shown only within the matched company', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const input = {
    sheetId: 'rId1',
    headerRow: 1,
    mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
  };
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const otherCompany = await createCompany(f.ids.admin!, {
    name: 'Other history tenant',
  });
  const other = await getContext(f.ids.admin!, otherCompany.id);
  const otherPerson = await f.coreCommand(other, 'person.save', {
    fullName: 'Synthetic other person',
    personnelCode: '00123',
    status: 'active',
  });
  await f.operationsCommand(other, 'payroll.create', {
    personId: otherPerson.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  let preview = await previewCompanyPayrollWorkbook(f.admin, bytes, input);
  assert.equal(preview.matches[0].existingPostingMonthCount, 0);
  assert.deepEqual(preview.matches[0].existingPayrolls, []);
  assert.equal(preview.matches[1].existingPostingMonthCount, null);
  const created = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  preview = await previewCompanyPayrollWorkbook(f.admin, bytes, input);
  assert.equal(preview.matches[0].existingPostingMonthCount, 1);
  assert.deepEqual(preview.matches[0].existingPayrolls, [
    { id: created.id, status: 'draft', startOn: null, endOn: null },
  ]);
  const windowId = randomUUID();
  await db().insert(hrPayrollWindow).values({
    id: windowId,
    companyId: f.company.id,
    personId: f.person.id,
    startOn: '2030-01-01',
    endOn: '2030-01-15',
    postingMonth: '2030-01',
    scheduledPayOn: '2030-01-31',
    fixedAllowancePosting: 'month_end',
    timezone: 'Asia/Singapore',
    createdBy: f.ids.admin!,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await db()
    .update(hrPayroll)
    .set({ windowId })
    .where(eq(hrPayroll.id, created.id));
  preview = await previewCompanyPayrollWorkbook(f.admin, bytes, input);
  assert.equal(preview.matches[0].existingPayrolls[0].startOn, '2030-01-01');
  assert.equal(preview.matches[0].existingPayrolls[0].endOn, '2030-01-15');
  await db()
    .update(hrPayroll)
    .set({ status: 'void' })
    .where(eq(hrPayroll.id, created.id));
  preview = await previewCompanyPayrollWorkbook(f.admin, bytes, input);
  assert.equal(
    preview.matches[0].existingPostingMonthCount,
    1,
    'void history still needs review'
  );
  assert.equal(preview.matches[0].existingPayrolls[0].status, 'void');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(inArray(hrPayroll.companyId, [f.company.id, otherCompany.id]))
    ).length,
    2,
    'preview must not create or change payroll'
  );
});

test('history count remains complete when displayed record details are capped', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  for (let i = 0; i < 11; i++)
    await db().insert(hrPayroll).values({
      id: randomUUID(),
      companyId: f.company.id,
      personId: f.person.id,
      period: '2030-01',
      grossCents: 100,
      createdBy: f.ids.admin!,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const preview = await previewCompanyPayrollWorkbook(f.admin, bytes, {
    sheetId: 'rId1',
    headerRow: 1,
    mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
  });
  assert.equal(preview.matches[0].existingPostingMonthCount, 11);
  assert.equal(preview.matches[0].existingPayrolls.length, 10);
});

test('monthly payroll creation cannot resolve unknown coverage across posting months', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const old = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2029-12',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const preview = await previewCompanyPayrollWorkbook(
    f.admin,
    bytes,
    {
      sheetId: 'rId1',
      headerRow: 1,
      mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
    },
    { startOn: '2030-01-01', endOn: '2030-01-31' }
  );
  assert.equal(preview.matches[0].coverageConflictCount, 0);
  assert.equal(preview.matches[0].coverageUnknownCount, 1);
  assert.equal(preview.matches[0].coverageUnknownRecords[0].id, old.id);
  const newer = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  assert.notEqual(newer.id, old.id);
  await assert.rejects(
    () =>
      f.operationsCommand(f.admin, 'payroll.create', {
        personId: f.person.id,
        period: '2030-01',
        grossCents: 1000,
        idempotencyKey: randomUUID(),
      }),
    /Another regular payroll already exists/
  );
});

test('selected dates distinguish overlapping windows and unknown monthly payroll coverage', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const input = {
    sheetId: 'rId1',
    headerRow: 1,
    mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
  };
  await db()
    .update(hrPerson)
    .set({ personnelCode: '00123' })
    .where(eq(hrPerson.id, f.person.id));
  const otherCompany = await createCompany(f.ids.admin!, {
    name: 'Other coverage tenant',
  });
  const other = await getContext(f.ids.admin!, otherCompany.id);
  const otherPerson = await f.coreCommand(other, 'person.save', {
    fullName: 'Other coverage person',
    personnelCode: '00123',
    status: 'active',
  });
  await f.operationsCommand(other, 'payroll.create', {
    personId: otherPerson.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const monthly = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-01',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const older = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2029-11',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const february = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-02',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  const windowId = randomUUID();
  await db().insert(hrPayrollWindow).values({
    id: windowId,
    companyId: f.company.id,
    personId: f.person.id,
    startOn: '2030-01-20',
    endOn: '2030-02-02',
    postingMonth: '2030-02',
    scheduledPayOn: '2030-02-10',
    fixedAllowancePosting: 'month_end',
    timezone: 'Asia/Singapore',
    currentPayrollId: february.id,
    createdBy: f.ids.admin!,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await db()
    .update(hrPayroll)
    .set({ windowId })
    .where(eq(hrPayroll.id, february.id));
  const noDates = await previewCompanyPayrollWorkbook(f.admin, bytes, input);
  assert.equal(noDates.matches[0].coverageConflictCount, null);
  assert.equal(noDates.matches[0].coverageUnknownCount, null);
  const preview = await previewCompanyPayrollWorkbook(f.admin, bytes, input, {
    startOn: '2030-01-20',
    endOn: '2030-01-25',
  });
  assert.equal(preview.matches[0].coverageConflictCount, 1);
  assert.equal(preview.matches[0].coverageUnknownCount, 2);
  assert.deepEqual(
    new Set(preview.matches[0].coverageConflicts.map((r) => r.id)),
    new Set([february.id])
  );
  assert.deepEqual(
    preview.matches[0].coverageUnknownRecords.find((r) => r.id === monthly.id),
    {
      id: monthly.id,
      status: 'draft',
      period: '2030-01',
    }
  );
  assert.ok(
    preview.matches[0].coverageUnknownRecords.some(
      (r) => r.id === older.id && r.period === '2029-11'
    )
  );
  const foreignWindow = randomUUID();
  await db().insert(hrPayrollWindow).values({
    id: foreignWindow,
    companyId: otherCompany.id,
    personId: otherPerson.id,
    startOn: '2030-01-01',
    endOn: '2030-01-31',
    postingMonth: '2030-01',
    scheduledPayOn: '2030-01-31',
    fixedAllowancePosting: 'month_end',
    timezone: 'Asia/Singapore',
    createdBy: f.ids.admin!,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await db()
    .update(hrPayroll)
    .set({ windowId: foreignWindow })
    .where(eq(hrPayroll.id, monthly.id));
  const corrupt = await previewCompanyPayrollWorkbook(f.admin, bytes, input, {
    startOn: '2030-01-20',
    endOn: '2030-01-25',
  });
  assert.ok(
    corrupt.matches[0].coverageUnknownRecords.some((r) => r.id === monthly.id)
  );
  assert.ok(!JSON.stringify(corrupt).includes(foreignWindow));
  await db()
    .update(hrPayroll)
    .set({ windowId: null })
    .where(eq(hrPayroll.id, monthly.id));
  const wrongPerson = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.other.id,
    period: '2030-02',
    grossCents: 1000,
    idempotencyKey: randomUUID(),
  });
  await db()
    .update(hrPayrollWindow)
    .set({ currentPayrollId: wrongPerson.id })
    .where(eq(hrPayrollWindow.id, windowId));
  await assert.rejects(
    () =>
      previewCompanyPayrollWorkbook(f.admin, bytes, input, {
        startOn: '2030-01-20',
        endOn: '2030-01-25',
      }),
    /require reconciliation/
  );
  await db()
    .update(hrPayrollWindow)
    .set({ currentPayrollId: february.id })
    .where(eq(hrPayrollWindow.id, windowId));
  await db()
    .update(hrPayroll)
    .set({ status: 'void' })
    .where(eq(hrPayroll.id, february.id));
  const afterVoid = await previewCompanyPayrollWorkbook(f.admin, bytes, input, {
    startOn: '2030-01-20',
    endOn: '2030-01-25',
  });
  assert.equal(afterVoid.matches[0].coverageConflictCount, 0);
  assert.equal(afterVoid.matches[0].coverageUnknownCount, 2);
  await assert.rejects(() =>
    previewCompanyPayrollWorkbook(f.admin, bytes, input, {
      startOn: '2030-01-01',
      endOn: '2030-02-01',
    })
  );
  await assert.rejects(() =>
    previewCompanyPayrollWorkbook(f.admin, bytes, input, {
      startOn: '2030-01-01',
    })
  );
});

test('import reservations isolate tenants, reject duplicate files and recover the same request', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const input = {
    requestKey: randomUUID(),
    options: {
      sheetId: 'rId1',
      headerRow: 1,
      mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
    },
    coverage: { startOn: '2030-01-01', endOn: '2030-01-31' },
  };
  const result = await reservePayrollImport(f.admin, bytes, input);
  assert.equal(result.state, 'reserved');
  assert.deepEqual(await reservePayrollImport(f.admin, bytes, input), result);
  await assert.rejects(
    () => reservePayrollImport(f.contexts.finance!, bytes, input),
    /request key already used/i
  );
  await assert.rejects(
    () =>
      reservePayrollImport(f.admin, bytes, {
        ...input,
        coverage: { ...input.coverage, endOn: '2030-01-30' },
      }),
    /request key already used/i
  );
  await assert.rejects(
    () =>
      reservePayrollImport(f.admin, bytes, {
        ...input,
        requestKey: randomUUID(),
      }),
    /already reserved/i
  );
  await assert.rejects(
    () =>
      reservePayrollImport(f.contexts.worker!, bytes, {
        ...input,
        requestKey: randomUUID(),
      }),
    /Permission denied/
  );
  const other = await createCompany(f.ids.admin!, {
    name: 'Other import tenant',
  });
  const otherCtx = await getContext(f.ids.admin!, other.id);
  const otherResult = await reservePayrollImport(otherCtx, bytes, {
    ...input,
    requestKey: randomUUID(),
  });
  assert.notEqual(otherResult.id, result.id);
  const companies = [f.company.id, other.id];
  const batches = await db()
    .select()
    .from(hrPayrollImportBatch)
    .where(inArray(hrPayrollImportBatch.companyId, companies));
  assert.equal(batches.length, 2);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(inArray(hrPayroll.companyId, [f.company.id, other.id]))
    ).length,
    0
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(
    () => reservePayrollImport(f.admin, bytes, input),
    /Membership changed/
  );
});

test('concurrent reservation retries converge and duplicate file keys cannot create two batches', async () => {
  const f = await quantityFixture();
  const bytes = await readFile('tests/fixtures/payroll-import-synthetic.xlsx');
  const input = {
    requestKey: randomUUID(),
    options: {
      sheetId: 'rId1',
      headerRow: 1,
      mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
    },
    coverage: { startOn: '2030-01-01', endOn: '2030-01-31' },
  };
  const same = await Promise.all([
    reservePayrollImport(f.admin, bytes, input),
    reservePayrollImport(f.admin, bytes, input),
  ]);
  assert.equal(same[0].id, same[1].id);
  const other = await createCompany(f.ids.admin!, {
    name: 'Concurrent import tenant',
  });
  const ctx = await getContext(f.ids.admin!, other.id);
  const different = await Promise.allSettled([
    reservePayrollImport(ctx, bytes, { ...input, requestKey: randomUUID() }),
    reservePayrollImport(ctx, bytes, { ...input, requestKey: randomUUID() }),
  ]);
  assert.equal(different.filter((r) => r.status === 'fulfilled').length, 1);
  const failed = different.find((r) => r.status === 'rejected');
  assert.ok(failed && failed.status === 'rejected');
  assert.match(String(failed.reason), /already reserved/i);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollImportBatch)
        .where(
          inArray(hrPayrollImportBatch.companyId, [f.company.id, other.id])
        )
    ).length,
    2
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(inArray(hrPayroll.companyId, [f.company.id, other.id]))
    ).length,
    0
  );
});
