import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { FamilyPanel } from '../src/blocks/hr/workspace/family-panel';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('family panel respects disabled state, read-only roles and translated labels', () => {
  const original = getLocale;
  try {
    for (const locale of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'ta',
      'my',
    ] as const) {
      overwriteGetLocale(() => locale);
      const words = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
      for (const name of [
        'title',
        'description',
        'disabled',
        'enable',
        'disable',
        'add',
        'edit',
        'name',
        'relationship',
        'birthDate',
        'spouse',
        'child',
        'parent',
        'other',
        'save',
        'archive',
        'confirmArchive',
        'archiveWarning',
        'showActive',
        'showArchived',
        'archivedEmpty',
        'restore',
        'restoreWarning',
        'confirmRestore',
        'empty',
        'error',
        'uncertain',
        'retry',
        'refreshVerify',
        'discard',
        'next',
        'previous',
      ])
        assert.ok(words['hr.family.' + name], `${locale}:${name}`);
      assert.ok(words['hr.tenant_templates.permission.family.read']);
      assert.ok(words['hr.tenant_templates.permission.family.write']);
      const qc = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity } },
      });
      qc.setQueryData(['family-policy', 'u', 'c', 'p'], {
        enabled: false,
        version: 0,
        canConfigure: true,
      });
      const disabled = renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <FamilyPanel companyId="c" userId="u" personId="p" canWrite={true} />
        </QueryClientProvider>
      );
      assert.ok(disabled.includes(words['hr.family.disabled']));
      assert.ok(disabled.includes(words['hr.family.enable']));
      qc.setQueryData(['family-policy', 'u', 'c', 'p'], {
        enabled: true,
        version: 1,
        canConfigure: false,
      });
      qc.setQueryData(['family-list', 'u', 'c', 'p', null, null, 'active'], {
        items: [
          {
            id: 'id',
            personId: 'p',
            version: 1,
            name: 'Synthetic family',
            relation: 'child',
            birthDate: null,
          },
        ],
        nextCursor: null,
      });
      const readOnly = renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <FamilyPanel companyId="c" userId="u" personId="p" canWrite={false} />
        </QueryClientProvider>
      );
      assert.ok(readOnly.includes('Synthetic family'));
      assert.ok(!readOnly.includes(words['hr.family.add']));
      assert.ok(!readOnly.includes(words['hr.family.archive']));
      assert.ok(!readOnly.includes(words['hr.family.showArchived']));
      const writable = renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <FamilyPanel companyId="c" userId="u" personId="p" canWrite={true} />
        </QueryClientProvider>
      );
      assert.ok(writable.includes(words['hr.family.showArchived']));
      const entry = qc.getQueryCache().find({
        queryKey: ['family-list', 'u', 'c', 'p', null, null, 'active'],
      })!;
      entry.setState({ fetchStatus: 'fetching' });
      const refreshing = renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <FamilyPanel companyId="c" userId="u" personId="p" canWrite={false} />
        </QueryClientProvider>
      );
      assert.ok(
        !refreshing.includes('Synthetic family'),
        `${locale}: stale data must be hidden during refresh`
      );
      entry.setState({
        status: 'error',
        error: new Error('Synthetic access revoked'),
        fetchStatus: 'idle',
      });
      const denied = renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <FamilyPanel companyId="c" userId="u" personId="p" canWrite={false} />
        </QueryClientProvider>
      );
      assert.ok(
        !denied.includes('Synthetic family'),
        `${locale}: stale data must be hidden after read error`
      );

      qc.clear();
    }
  } finally {
    overwriteGetLocale(original);
  }
});
