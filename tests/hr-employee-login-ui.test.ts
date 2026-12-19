import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { EmployeeSignIn } from '../src/blocks/hr/employee-sign-in';
import {
  parseCompanyMemory,
  readCompanyMemory,
  rememberLoginCompany,
} from '../src/blocks/hr/employee-sign-in/company-memory';
import {
  changeInitialEmployeePassword,
  employeePasswordStepPath,
  InitialEmployeePassword,
  passwordCompanyForBinding,
  readEmployeePasswordStep,
} from '../src/blocks/hr/employee-sign-in/initial-password';

test('remembered company data is bounded, deduplicated and strips all credential or URL fields', () => {
  const company = { id: 'synthetic-a', name: 'Synthetic A', code: 'SYN-A' };
  assert.deepEqual(
    parseCompanyMemory(
      JSON.stringify({
        selectedId: company.id,
        companies: [
          {
            ...company,
            password: 'synthetic-do-not-store',
            token: 'synthetic-token',
            serviceUrl: 'https://untrusted.invalid',
          },
          company,
          { id: 'bad', name: '', code: 'bad' },
        ],
      })
    ),
    { companies: [company], selectedId: company.id }
  );
  assert.deepEqual(parseCompanyMemory('{broken'), {
    companies: [],
    selectedId: '',
  });
  assert.deepEqual(parseCompanyMemory('x'.repeat(20_001)), {
    companies: [],
    selectedId: '',
  });
  assert.deepEqual(
    parseCompanyMemory(
      JSON.stringify({ companies: [company], selectedId: 'another-company' })
    ),
    {
      companies: [company],
      selectedId: '',
    }
  );
});

test('remember and forget update company preferences only; denied storage does not block sign-in', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let saved: string | null = null;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => saved,
        setItem: (_key: string, value: string) => {
          saved = value;
        },
      },
    },
  });
  try {
    for (let index = 0; index < 12; index++)
      rememberLoginCompany(
        { id: String(index), name: `Synthetic ${index}`, code: `S${index}` },
        true
      );
    assert.equal(readCompanyMemory().companies.length, 10);
    assert.equal(readCompanyMemory().selectedId, '11');
    rememberLoginCompany(
      { id: '11', name: 'Synthetic 11', code: 'S11' },
      false
    );
    assert.equal(readCompanyMemory().selectedId, '');
    assert.equal(
      readCompanyMemory().companies.some((item) => item.id === '11'),
      false
    );
    assert.deepEqual(Object.keys(JSON.parse(saved!)).sort(), [
      'companies',
      'selectedId',
    ]);
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        get localStorage() {
          throw new Error('Storage unavailable');
        },
      },
    });
    assert.deepEqual(readCompanyMemory(), { companies: [], selectedId: '' });
    assert.doesNotThrow(() =>
      rememberLoginCompany({ id: 'a', name: 'Synthetic', code: 'SYN' }, true)
    );
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

function renderBinding(data: unknown) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(['hr-domain-login-binding', 'ssr'], data);
  try {
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(EmployeeSignIn, {
          onBusy: () => {},
          onPasswordStep: () => {},
          onSignedIn: () => {},
        })
      )
    );
  } finally {
    client.clear();
  }
}

test('bound company renders a fixed company label and no search, remembered-company selector or add-company control', () => {
  const html = renderBinding({
    bound: true,
    company: {
      id: 'synthetic-bound',
      name: 'Bound Synthetic Company',
      publicCode: 'BOUND',
    },
  });
  assert.match(html, /Bound Synthetic Company/);
  assert.match(html, /BOUND/);
  assert.match(html, /name="employeeNumber"/);
  assert.doesNotMatch(html, /id="employee-company-search"/);
  assert.doesNotMatch(html, /id="employee-login-company"/);
  assert.doesNotMatch(html, /autoComplete="organization"/);
});

test('bound company with employee login unavailable cannot render credentials or reopen central company search', () => {
  const html = renderBinding({ bound: true, company: null });
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /name="employeeNumber"/);
  assert.doesNotMatch(html, /id="employee-company-search"/);
});

test('successful central binding keeps company search and employee-number controls', () => {
  const html = renderBinding({ bound: false, company: null });
  assert.match(html, /id="employee-company-search"/);
  assert.match(html, /name="employeeNumber"/);
  assert.match(html, /fieldset disabled=""/);
});

test('password company B survives reload without remember even when company A remains in preferences', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let saved: string | null = null;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => saved,
        setItem: (_key: string, value: string) => {
          saved = value;
        },
      },
    },
  });
  try {
    rememberLoginCompany(
      { id: 'company-a', name: 'Company A', code: 'A' },
      true
    );
    rememberLoginCompany(
      { id: 'company-b', name: 'Company B', code: 'B' },
      false
    );
    assert.equal(readCompanyMemory().selectedId, '');
    assert.deepEqual(
      readCompanyMemory().companies.map((company) => company.id),
      ['company-a']
    );
    const refreshed = new URL(
      employeePasswordStepPath(
        'https://central.example/sign-in?callbackUrl=%2Fhr',
        {
          required: true,
          companyId: 'company-b',
        }
      ),
      'https://central.example'
    );
    const step = readEmployeePasswordStep(refreshed.search);
    assert.deepEqual(step, { required: true, companyId: 'company-b' });
    assert.equal(
      passwordCompanyForBinding(step.companyId, {
        bound: false,
        companyId: null,
      }),
      'company-b'
    );
    saved = null;
    assert.deepEqual(readCompanyMemory(), { companies: [], selectedId: '' });
    assert.equal(
      readEmployeePasswordStep(refreshed.search).companyId,
      'company-b'
    );
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('missing, duplicated and invalid password step selectors remain blocked after URL normalization', () => {
  assert.deepEqual(readEmployeePasswordStep('?callbackUrl=%2Fhr'), {
    required: false,
    companyId: null,
  });
  for (const search of [
    '?employeePassword=1',
    '?employeePassword=2&employeePasswordCompany=company-b',
    '?employeePassword=1&employeePassword=1&employeePasswordCompany=company-b',
    '?employeePassword=1&employeePasswordCompany=company-b&employeePasswordCompany=company-a',
    '?employeePassword=1&employeePasswordCompany=',
    '?employeePassword=1&employeePasswordCompany=%20',
    '?employeePassword=1&employeePasswordCompany=%00company-b',
    '?employeePassword=1&employeePasswordCompany=' + 'x'.repeat(101),
    '?employeePasswordCompany=company-b',
  ]) {
    const step = readEmployeePasswordStep(search);
    assert.deepEqual(step, { required: true, companyId: null });
    const normalized = new URL(
      employeePasswordStepPath(
        'https://central.example/sign-in' + search,
        step
      ),
      'https://central.example'
    );
    assert.equal(normalized.searchParams.get('employeePassword'), '1');
    assert.deepEqual(readEmployeePasswordStep(normalized.search), step);
  }
});

test('bound host must match the explicit password company and never substitutes A for B', () => {
  assert.equal(
    passwordCompanyForBinding('company-b', {
      bound: true,
      companyId: 'company-b',
    }),
    'company-b'
  );
  assert.equal(
    passwordCompanyForBinding('company-b', {
      bound: true,
      companyId: 'company-a',
    }),
    null
  );
  assert.equal(
    passwordCompanyForBinding('company-b', { bound: true, companyId: null }),
    null
  );
  assert.equal(
    passwordCompanyForBinding(null, { bound: true, companyId: 'company-b' }),
    null
  );
});

test('password completion and sign-out cleanup remove both step markers while retaining callback and locale', () => {
  const result = new URL(
    employeePasswordStepPath(
      'https://central.example/zh/sign-in?callbackUrl=%2Fhr&employeePassword=1&employeePasswordCompany=company-b#help',
      {
        required: false,
        companyId: null,
      }
    ),
    'https://central.example'
  );
  assert.equal(result.pathname, '/zh/sign-in');
  assert.equal(result.searchParams.get('callbackUrl'), '/hr');
  assert.equal(result.hash, '#help');
  assert.equal(result.searchParams.has('employeePassword'), false);
  assert.equal(result.searchParams.has('employeePasswordCompany'), false);
});

test('initial password request submits explicit company B through the same-origin endpoint', async () => {
  const requests: { url: string; body: unknown }[] = [];
  assert.deepEqual(
    await changeInitialEmployeePassword(
      'company-b',
      'synthetic-current',
      'synthetic-new-password',
      async (url, body) => {
        requests.push({ url, body });
        return { companyId: 'company-b' };
      }
    ),
    { companyId: 'company-b' }
  );
  assert.deepEqual(requests, [
    {
      url: '/api/hr/mobile/change-password',
      body: {
        companyId: 'company-b',
        currentPassword: 'synthetic-current',
        newPassword: 'synthetic-new-password',
      },
    },
  ]);
});

test('unknown or mismatched password companies fail without an omitted-company or company A retry', async () => {
  const companies: unknown[] = [];
  let mismatchedResponse = false;
  const post: NonNullable<
    Parameters<typeof changeInitialEmployeePassword>[3]
  > = async (_url, body) => {
    companies.push(body.companyId);
    if (!mismatchedResponse) throw new Error('Synthetic company rejected');
    return { companyId: 'company-a' };
  };
  await assert.rejects(
    changeInitialEmployeePassword(
      null,
      'synthetic-current',
      'synthetic-new-password',
      post
    )
  );
  assert.deepEqual(companies, []);
  await assert.rejects(
    changeInitialEmployeePassword(
      'unknown-company',
      'synthetic-current',
      'synthetic-new-password',
      post
    ),
    /Synthetic company rejected/
  );
  assert.deepEqual(companies, ['unknown-company']);
  mismatchedResponse = true;
  await assert.rejects(
    changeInitialEmployeePassword(
      'company-b',
      'synthetic-current',
      'synthetic-new-password',
      post
    )
  );
  assert.deepEqual(companies, ['unknown-company', 'company-b']);
});

test('missing password company hides password inputs and keeps the sign-out escape; pending binding disables valid form', () => {
  const invalid = renderToStaticMarkup(
    createElement(InitialEmployeePassword, {
      companyId: null,
      onBusy: () => {},
      onComplete: () => {},
    })
  );
  assert.match(invalid, /role="alert"/);
  assert.doesNotMatch(invalid, /type="password"/);
  assert.match(invalid, /type="button"/);
  const pending = renderToStaticMarkup(
    createElement(InitialEmployeePassword, {
      companyId: 'company-b',
      disabled: true,
      onBusy: () => {},
      onComplete: () => {},
    })
  );
  assert.match(pending, /fieldset disabled=""/);
  assert.match(pending, /name="employeeCurrentPassword"/);
});
