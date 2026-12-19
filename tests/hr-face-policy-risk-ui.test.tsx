import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { FacePolicyPanel } from '../src/blocks/hr/attendance-workspace/face-policy';
import { attendanceQueryKey } from '../src/blocks/hr/attendance-workspace/use-attendance';
import { CompanyDetails } from '../src/blocks/hr/tenant-templates/template-wizard';
import { createCommonForms } from '../src/blocks/hr/workspace/CommonForms';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { localizeHrError } from '../src/server/hr/error-localization';
import { hrTextKey } from '../src/server/hr/localized-text';

const message =
  'Automatic face attendance requires risk confirmation and a reason.';
test('automatic face policy warning and risk error have translations in every supported language', () => {
  const original = getLocale;
  try {
    for (const locale of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'my',
      'ta',
    ] as const) {
      overwriteGetLocale(() => locale);
      const words = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
      for (const key of [
        'legacy_automatic',
        'default_review',
        'automatic_warning',
        'automatic_reason',
        'automatic_confirm',
      ])
        assert.ok(
          words['hr.attendance.face_policy.' + key],
          `${locale}:${key}`
        );
      assert.equal(
        localizeHrError(new Error(message), locale),
        words[hrTextKey(message)]
      );
      const ctx = { userId: 'synthetic-user', companyId: 'synthetic-company' },
        client = new QueryClient();
      client.setQueryData(attendanceQueryKey(ctx, 'face-policy'), {
        mode: 'automatic',
        version: 0,
      });
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <FacePolicyPanel ctx={ctx} authorityLocked={false} />
        </QueryClientProvider>
      );
      assert.ok(
        html.includes(words['hr.attendance.face_policy.automatic_warning']),
        `${locale}: ${html}`
      );
      assert.ok(
        html.includes(words['hr.attendance.face_policy.legacy_automatic']),
        `${locale}: legacy notice`
      );
      assert.ok(
        html.includes(words['hr.attendance.face_policy.automatic_reason']),
        `${locale}: legacy reason`
      );
      assert.ok(
        html.includes(words['hr.attendance.face_policy.automatic_confirm']),
        `${locale}: legacy confirmation`
      );
      client.setQueryData(attendanceQueryKey(ctx, 'face-policy'), {
        mode: 'review',
        version: 0,
      });
      const defaultHtml = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <FacePolicyPanel ctx={ctx} authorityLocked={false} />
        </QueryClientProvider>
      );
      assert.ok(
        defaultHtml.includes(words['hr.attendance.face_policy.default_review']),
        `${locale}: default review notice`
      );
      assert.ok(
        !defaultHtml.includes(
          words['hr.attendance.face_policy.legacy_automatic']
        ),
        `${locale}: no automatic notice`
      );
      client.setQueryData(attendanceQueryKey(ctx, 'face-policy'), {
        mode: 'automatic',
        version: 1,
      });
      const savedHtml = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <FacePolicyPanel ctx={ctx} authorityLocked={false} />
        </QueryClientProvider>
      );
      assert.ok(
        !savedHtml.includes(
          words['hr.attendance.face_policy.legacy_automatic']
        ),
        `${locale}: saved policy is not legacy`
      );
      const company = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <CompanyDetails
            userId="synthetic-user"
            template={{
              id: 'standard',
              version: 1,
              nameKey: 'name',
              descriptionKey: 'description',
              settings: { timezone: 'Asia/Singapore', currency: 'SGD' },
              roles: [],
            }}
            onBack={() => {}}
            onCreated={() => {}}
          />
        </QueryClientProvider>
      );
      assert.ok(
        company.includes(words['hr.faceDefaultCompanyHelp']),
        `${locale}: template creation notice`
      );
      let form: any;
      createCommonForms({
        setForm: (value: unknown) => {
          form = value;
        },
      } as any).companyForm();
      assert.ok(
        form.description.includes(words['hr.faceDefaultCompanyHelp']),
        `${locale}: basic creation notice`
      );
    }
  } finally {
    overwriteGetLocale(original);
  }
});
