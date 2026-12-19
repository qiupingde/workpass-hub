import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { importText } from '../src/blocks/hr/payroll-settlement/import-copy';
import { PayrollImportPreview } from '../src/blocks/hr/payroll-settlement/import-preview';
import { supportedLocales } from '../src/config/locale';
import { apiPostBinary } from '../src/lib/api-client';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('read-only file preview renders the correct language and initial controls', () => {
  const original = getLocale;
  try {
    for (const locale of supportedLocales) {
      overwriteGetLocale(() => locale);
      const markup = renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <PayrollImportPreview
            ctx={{ userId: 'synthetic', companyId: 'synthetic-company' }}
          />
        </QueryClientProvider>
      );
      assert.ok(markup.includes(importText('title')), locale);
      assert.ok(markup.includes(importText('help')), locale);
      assert.ok(importText('sourceChanged').length > 0, locale);
      assert.ok(importText('capacity').length > 0, locale);
      assert.ok(markup.includes('type="file"'), locale);
      assert.ok(markup.includes('disabled=""'), locale);
    }
  } finally {
    overwriteGetLocale(original);
  }
});

test('binary client sends raw bytes, correct content type and cancellation signal', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  const body = new Blob(['synthetic xlsx data']);
  let captured: RequestInit | undefined;
  globalThis.fetch = async (_url, init) => {
    captured = init;
    return Response.json({ code: 0, data: { ok: true } });
  };
  try {
    assert.deepEqual(
      await apiPostBinary(
        '/api/hr/payroll-import-preview?mode=inspect',
        body,
        controller.signal
      ),
      { ok: true }
    );
    assert.equal(captured?.method, 'POST');
    assert.equal(captured?.body, body);
    assert.equal(captured?.signal, controller.signal);
    assert.equal(
      (captured?.headers as Record<string, string>)['Content-Type'],
      'application/octet-stream'
    );
  } finally {
    globalThis.fetch = original;
  }
});
