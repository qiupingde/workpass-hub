import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { z } from 'zod';

import { AtomicGuardError } from '../src/core/db/atomic';
import {
  genericHrError,
  hrFieldLabel,
  hrRequestLocale,
  localizeHrError,
  localizeHrPayload,
  localizeOnboardingIssue,
} from '../src/server/hr/error-localization';
import { errorResponse, HttpError } from '../src/server/hr/http';

const request = (locale: string, extra?: HeadersInit) =>
  new Request('https://workpass.example/api/hr/command', {
    headers: { 'X-HR-Locale': locale, ...extra },
  });
const cjk = /[\u3400-\u9fff]/;

test('database query failure is a private server error rather than a client validation error', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    const db = drizzle(client);
    let failure: unknown;
    try {
      await db.run(
        sql`select calculation_mode from missing_table where id=${'synthetic-private-value'}`
      );
      assert.fail('the query should fail');
    } catch (error) {
      failure = error;
    }
    for (const locale of ['en', 'zh']) {
      const response = errorResponse(failure, request(locale));
      assert.equal(response.status, 500);
      assert.match(response.headers.get('cache-control')!, /no-store/);
      assert.equal(response.headers.get('content-language'), locale);
      const payload = JSON.stringify(await response.json());
      assert.doesNotMatch(
        payload,
        /missing_table|calculation_mode|synthetic-private-value/i
      );
    }
    assert.equal(
      errorResponse(new HttpError('Please sign in.', 401)).status,
      401
    );
    assert.equal(errorResponse(new AtomicGuardError('Conflict')).status, 409);
  } finally {
    client.close();
  }
});

test('API locale is restricted to supported values and follows the active page independently per request', () => {
  assert.equal(hrRequestLocale(request('zh')), 'zh');
  assert.equal(
    hrRequestLocale(request('en', { cookie: 'PARAGLIDE_LOCALE=zh' })),
    'en'
  );
  assert.equal(
    hrRequestLocale(
      request('../../private', { cookie: 'PARAGLIDE_LOCALE=zh' })
    ),
    'zh'
  );
  assert.equal(hrRequestLocale(request('zh-CN')), 'en');
  assert.equal(
    hrRequestLocale(
      new Request('https://workpass.example/api/hr/documents', {
        headers: { referer: 'https://workpass.example/zh/hr' },
      })
    ),
    'zh'
  );
  assert.equal(
    hrRequestLocale(
      new Request('https://workpass.example/api/hr/documents', {
        headers: {
          referer: 'https://attacker.example/zh/hr',
          cookie: 'PARAGLIDE_LOCALE=../../zh',
        },
      })
    ),
    'en'
  );
  assert.equal(hrRequestLocale(), 'en');
});

test('business conflicts retain actionable details in each language and preserve HTTP status/envelope', async () => {
  const message =
    'This worker has an overlapping time interval or a duplicate daily total. Check the existing entries.';
  const [chinese, english] = await Promise.all([
    errorResponse(new AtomicGuardError(message), request('zh')),
    errorResponse(new AtomicGuardError(message), request('en')),
  ]);
  assert.equal(chinese.status, 409);
  assert.equal(english.status, 409);
  assert.equal(chinese.headers.get('content-language'), 'zh');
  assert.equal(english.headers.get('content-language'), 'en');
  assert.match(chinese.headers.get('cache-control')!, /no-store/);
  const zh = await chinese.json(),
    en = await english.json();
  assert.deepEqual(Object.keys(zh).sort(), ['code', 'message']);
  assert.equal(zh.code, -1);
  assert.match(zh.message, /重叠时段/);
  assert.equal(en.message, message);
  assert.equal(cjk.test(en.message), false);
  assert.equal(
    errorResponse(new HttpError('Please sign in.', 401), request('zh')).status,
    401
  );
  assert.equal(
    errorResponse(
      new HttpError('Too many updates. Please retry in one minute.', 429),
      request('zh')
    ).status,
    429
  );
});

test('permissions, reassignment, PDF validation and finance errors are language-consistent', () => {
  for (const error of [
    new Error('Permission denied: payroll.approve'),
    new Error('personId cannot be reassigned; create a new record'),
    new Error(
      '文件内容与文件类型不匹配。 / File content does not match its type.'
    ),
    new Error('Deductions cannot exceed gross pay'),
    new Error(
      'A person with this passport or FIN already exists. Open the existing profile instead.'
    ),
    new Error('Draft changed or was committed. Reload before continuing.'),
    new Error('Approved payroll is missing its historical snapshot'),
  ]) {
    assert.ok(cjk.test(localizeHrError(error, 'zh')));
    assert.equal(cjk.test(localizeHrError(error, 'en')), false);
    assert.notEqual(localizeHrError(error, 'zh'), genericHrError('zh'));
  }
  assert.equal(
    localizeHrError(
      new Error('Permission denied: payroll.approve'),
      'zh'
    ).includes('payroll.approve'),
    false
  );
  assert.equal(hrFieldLabel('person.passportNumber', 'zh'), '护照号码');
});

test('Zod errors use human field labels and localized guidance instead of paths or default diagnostics', () => {
  const parsed = z
    .object({ passportNumber: z.string().min(1), dob: z.string() })
    .safeParse({ passportNumber: '', dob: 42 });
  assert.equal(parsed.success, false);
  if (parsed.success) return;
  const zh = localizeHrError(parsed.error, 'zh'),
    en = localizeHrError(parsed.error, 'en');
  assert.match(zh, /护照号码/);
  assert.match(zh, /出生日期/);
  assert.doesNotMatch(zh, /passportNumber|expected|received|invalid_type/);
  assert.match(en, /Passport number/);
  assert.equal(cjk.test(en), false);
  const amount = z
    .number()
    .refine((v) => v > 0, 'Amount must be positive')
    .safeParse(0);
  if (!amount.success)
    assert.equal(localizeHrError(amount.error, 'zh'), '金额须大于零。');
});

test('readiness carries stable codes and localizes success payloads without changing profile data', () => {
  const payload = {
    id: 'draft-1',
    data: {
      person: { fullName: '张三' },
      application: { notes: 'User-entered original wording' },
    },
    readiness: {
      ready: false,
      issues: [
        {
          step: 'identity',
          field: 'passportNumber',
          message: 'passportNumber is required before creating the person.',
        },
        {
          step: 'checklist',
          field: 'sourceDocument',
          message:
            'sourceDocument must be supplied or explicitly deferred with a reason.',
        },
        {
          step: 'identity',
          field: 'identityConfirmed',
          message: 'Confirm the identity fields against the source.',
        },
        {
          step: 'identity',
          field: 'dob',
          message: 'Invalid input: expected string, received number',
        },
      ],
    },
  };
  const zh = localizeHrPayload(payload, request('zh'));
  const en = localizeHrPayload({ draft: payload }, request('en')).draft;
  assert.equal(zh.data, payload.data);
  assert.equal(en.data.person.fullName, '张三');
  assert.equal(zh.readiness.ready, false);
  assert.equal((zh.readiness.issues[0] as any).code, 'required');
  assert.match(zh.readiness.issues[0].message, /护照号码/);
  for (const issue of en.readiness.issues)
    assert.equal(cjk.test(issue.message), false);
  for (const issue of zh.readiness.issues) assert.ok(cjk.test(issue.message));
  assert.equal(
    payload.readiness.issues[0].message,
    'passportNumber is required before creating the person.'
  );
  assert.equal(
    localizeOnboardingIssue(
      { field: 'education', message: 'Education has not been reviewed.' },
      'zh'
    ).code,
    'checklist_pending'
  );
});

test('unknown errors never expose runtime messages, paths, database values or arbitrary translations', async () => {
  for (const message of [
    'ENOENT /private/person/secret-passport.png',
    'Failed query: select passport from hr_person where passport=SECRET',
    'Unrecognized surprise in English',
    '未知中文错误 / Untrusted English injected detail',
  ]) {
    assert.equal(
      localizeHrError(new Error(message), 'zh'),
      genericHrError('zh')
    );
    assert.equal(
      localizeHrError(new Error(message), 'en'),
      genericHrError('en')
    );
  }
  const duplicate = new Error('Database failure', {
    cause: new Error(
      'UNIQUE constraint failed: hr_person.company_id, hr_person.passport_number'
    ),
  });
  assert.match(localizeHrError(duplicate, 'zh'), /相同护照号/);
  assert.doesNotMatch(localizeHrError(duplicate, 'en'), /constraint|hr_person/);
  const result = await errorResponse(
    new Error('secret stack'),
    request('zh')
  ).json();
  assert.equal(result.message, genericHrError('zh'));
});

test('HR API client sends the active page locale and localizes network/non-JSON failures only for HR', async () => {
  const { apiGet } = await import('../src/lib/api-client');
  const runtime = await import('../src/paraglide/runtime.js');
  const originalLocale = runtime.getLocale,
    originalFetch = globalThis.fetch;
  try {
    runtime.overwriteGetLocale(() => 'zh');
    let observed = '';
    globalThis.fetch = async (_url, init) => {
      observed = new Headers(init?.headers).get('x-hr-locale') || '';
      return Response.json({ code: 0, data: { ok: true } });
    };
    assert.deepEqual(await apiGet('/api/hr/workspace'), { ok: true });
    assert.equal(observed, 'zh');
    await apiGet('/api/other');
    assert.equal(observed, '');
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch internal details');
    };
    await assert.rejects(apiGet('/api/hr/workspace'), /请求未完成/);
    await assert.rejects(
      apiGet('/api/other'),
      /Failed to fetch internal details/
    );
    globalThis.fetch = async () =>
      new Response('<h1>Bad Gateway</h1>', { status: 502 });
    await assert.rejects(apiGet('/api/hr/workspace'), /请求未完成/);
    runtime.overwriteGetLocale(() => 'en');
    await assert.rejects(
      apiGet('/api/hr/workspace'),
      /Request failed. Check your connection/
    );
  } finally {
    runtime.overwriteGetLocale(originalLocale);
    globalThis.fetch = originalFetch;
  }
});

test('legacy face clock-in upgrade guidance is available in each supported language', async () => {
  const { localizeHrError } =
    await import('../src/server/hr/error-localization');
  const english = 'Update the app before starting a face clock-in.';
  for (const locale of ['zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'] as const) {
    const message = localizeHrError(new Error(english), locale);
    assert.notEqual(message, english);
    assert.ok(message.length > 0);
  }
});

test('leave approval task integrity guidance is available in each supported language', async () => {
  const english = 'Leave approval tasks are inconsistent. Contact HR.';
  for (const locale of ['zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'] as const) {
    const message = localizeHrError(new Error(english), locale);
    assert.notEqual(message, english);
    assert.notEqual(message, genericHrError(locale));
    assert.ok(message.trim());
  }
});

test('payroll split preview errors have specific translations in every supported language', async () => {
  const { bankExportErrorResponse } =
    await import('../src/server/hr/bank-export-errors');
  const { HrError } = await import('../src/modules/hr/core');
  for (const english of [
    'Invalid payroll payment split rule or amount.',
    'Confirm employee bank details before preview.',
    'Payroll has insufficient unreserved payable balance.',
    'Payroll changed. Refresh and try again.',
    'Employee bank accounts must be different.',
    'Payroll split rule dates overlap.',
  ]) {
    for (const locale of ['zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'] as const) {
      const result = bankExportErrorResponse(
        new HrError(english, 409),
        request(locale)
      );
      assert.equal(result.status, 409);
      const message = (await result.json()).message;
      assert.notEqual(message, english);
      assert.notEqual(message, genericHrError(locale));
      assert.ok(message.trim());
    }
  }
});
