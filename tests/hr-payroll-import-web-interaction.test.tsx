import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PayrollImportPreview } from '../src/blocks/hr/payroll-settlement/import-preview';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('file selection, mapping and preview are reset when the header changes', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const requests: string[] = [];
  let unknownCoverage = false;
  let sourceChanged = false;
  let capacity = false;
  let capability = '';
  globalThis.fetch = async (url, init) => {
    requests.push(String(url));
    capability = (init?.headers as Record<string, string>)[
      'X-WorkPass-Import-Coverage'
    ];
    if (sourceChanged && String(url).includes('mode=preview'))
      return Response.json(
        {
          code: -1,
          message: 'Synthetic conflict',
          reasonCode: 'payroll_import_source_changed',
        },
        { status: 409 }
      );
    if (capacity && String(url).includes('mode=preview'))
      return Response.json(
        {
          code: -1,
          message: 'Synthetic limit',
          reasonCode: 'payroll_import_capacity',
        },
        { status: 409 }
      );
    const data = String(url).includes('mode=inspect')
      ? {
          sheets: [
            {
              id: 'sheet',
              name: 'Payroll',
              state: 'visible',
              rows: [
                {
                  row: 1,
                  hidden: false,
                  cells: ['Number', 'Month', 'Gross', 'Deduction'].map(
                    (value, i) => ({
                      column: i + 1,
                      value,
                      kind: 'text',
                      hidden: false,
                    })
                  ),
                },
              ],
            },
          ],
        }
      : {
          rows: [
            {
              row: 2,
              employeeCode: '00123',
              period: '2030-01',
              grossCents: 100000,
              deductionsCents: 0,
              issues: [],
              cellIssues: [],
            },
          ],
          matches: [
            {
              row: 2,
              outcome: 'matched',
              reviewStatus: false,
              existingPostingMonthCount: 1,
              coverageConflictCount: 0,
              coverageConflicts: [],
              coverageUnknownCount: unknownCoverage ? 1 : 0,
              coverageUnknownRecords: [],
            },
          ],
        };
    return Response.json({ code: 0, data });
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={new QueryClient()}>
          <PayrollImportPreview
            ctx={{ userId: 'user', companyId: 'company' }}
          />
        </QueryClientProvider>
      );
    });
    const root = renderer!.root;
    const button = (label: string) =>
      root.findAllByType('button').find((b) => b.children.includes(label))!;
    await act(async () => {
      root.findByProps({ type: 'file' }).props.onChange({
        currentTarget: { files: [new File(['synthetic'], 'payroll.xlsx')] },
      });
    });
    await act(async () => {
      button('Read workbook').props.onClick();
    });
    await act(async () => {
      root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'sheet' } });
    });
    await act(async () => {
      root
        .findByProps({ type: 'number' })
        .props.onChange({ target: { value: '1' } });
    });
    for (let i = 0; i < 4; i++)
      await act(async () => {
        root
          .findAllByType('select')
          [i + 1].props.onChange({ target: { value: String(i) } });
      });
    assert.equal(button('Check rows').props.disabled, false);
    await act(async () => {
      root
        .findAllByProps({ type: 'date' })[0]
        .props.onChange({ target: { value: '2030-01-01' } });
    });
    assert.equal(button('Check rows').props.disabled, true);
    await act(async () => {
      root
        .findAllByProps({ type: 'date' })[1]
        .props.onChange({ target: { value: '2030-01-31' } });
    });
    assert.equal(button('Check rows').props.disabled, false);
    await act(async () => {
      button('Check rows').props.onClick();
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /00123/);
    assert.match(JSON.stringify(renderer!.toJSON()), /Employee matched/);
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /Payroll records exist for this posting month/
    );
    assert.match(requests[1], /employeeCode=0/);
    assert.match(requests[1], /coverageStart=2030-01-01/);
    assert.equal(capability, 'v2');
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /No matching regular payroll was found/
    );
    unknownCoverage = true;
    await act(async () => {
      button('Check rows').props.onClick();
    });
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /Payroll without a verified window has unknown coverage/
    );
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /No matching regular payroll was found/
    );
    sourceChanged = true;
    await act(async () => button('Check rows').props.onClick());
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /Employee or payroll records changed/
    );
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Employee matched/);
    assert.equal(button('Check rows').props.disabled, false);
    sourceChanged = false;
    capacity = true;
    await act(async () => button('Check rows').props.onClick());
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /Too many records for this preview/
    );
    assert.equal(button('Check rows').props.disabled, false);
    await act(async () => {
      root
        .findByProps({ type: 'number' })
        .props.onChange({ target: { value: '2' } });
    });
    assert.equal(button('Check rows').props.disabled, true);
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Employee matched/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    overwriteGetLocale(originalLocale);
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  }
});

test('leaving the preview aborts an in-flight upload', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let signal: AbortSignal | null | undefined;
  globalThis.fetch = async (_url, init) => {
    signal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError'))
      );
    });
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={new QueryClient()}>
          <PayrollImportPreview
            ctx={{ userId: 'user', companyId: 'company' }}
          />
        </QueryClientProvider>
      );
    });
    const root = renderer!.root;
    await act(async () => {
      root.findByProps({ type: 'file' }).props.onChange({
        currentTarget: { files: [new File(['synthetic'], 'payroll.xlsx')] },
      });
    });
    await act(async () => {
      root
        .findAllByType('button')
        .find((b) => b.children.includes('Read workbook'))!
        .props.onClick();
    });
    assert.equal(signal?.aborted, false);
    await act(async () => renderer!.unmount());
    renderer = undefined;
    assert.equal(signal?.aborted, true);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    overwriteGetLocale(originalLocale);
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  }
});
