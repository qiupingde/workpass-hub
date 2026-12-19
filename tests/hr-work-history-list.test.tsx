import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { SourceDetail } from '../src/blocks/hr/workspace/record-detail';
import { createRecords } from '../src/blocks/hr/workspace/records';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('work history lists the former employer only for the selected employee', () => {
  const original = getLocale;
  try {
    const record = (
      id: string,
      personId: string,
      kind: string,
      issuer: string
    ) => ({
      id,
      personId,
      kind,
      issuer,
      title: id,
      reference: '',
      startOn: null,
      endOn: null,
    });
    const ctx: any = {
      can: () => false,
      Add: () => null,
      personId: 'p1',
      applications: [],
      setSource: () => {},
      recordForm: () => {},
      workHistoryForm: () => {},
      employmentForm: () => {},
      w: {
        records: [
          record('Technician', 'p1', 'work_history', 'Former employer'),
          record('Education', 'p1', 'work_history', 'Original employer'),
          record('Other worker', 'p2', 'work_history', 'Private employer'),
          record('Certificate', 'p1', 'certificate', 'School'),
        ],
        employments: [],
      },
    };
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
      const labels = JSON.parse(
        readFileSync(`messages/${locale}.json`, 'utf8')
      );
      assert.ok(labels['hr.field.employerName']);
      const expected = renderToStaticMarkup(
        <>{labels['hr.field.employerName']}</>
      );
      const html = renderToStaticMarkup(createRecords(ctx).renderRecords());
      assert.ok(html.includes(expected), locale);
      assert.match(html, /Former employer/);
      assert.match(
        html,
        />Education<\/button>/,
        `manual job title changed in ${locale}`
      );
      assert.match(html, /Original employer/);
      const detail = renderToStaticMarkup(
        <SourceDetail
          type="record"
          row={{
            id: 'r',
            kind: 'work_history',
            title: 'Education',
            issuer: 'Education',
            detailsJson: JSON.stringify({ notes: 'Education' }),
          }}
          personName={() => ''}
          memberName={() => ''}
          siteName={() => ''}
        />
      );
      assert.equal(
        (detail.match(/>Education<\/dd>/g) ?? []).length,
        3,
        `manual details changed in ${locale}`
      );
      assert.ok(
        detail.includes(
          renderToStaticMarkup(<>{labels['hr.field.employerName']}</>)
        ),
        `employer label missing in ${locale}`
      );
      assert.ok(
        detail.includes(
          renderToStaticMarkup(<>{labels['hr.field.jobTitle']}</>)
        ),
        `job title label missing in ${locale}`
      );
      assert.doesNotMatch(html, /Private employer|School/);
    }
  } finally {
    overwriteGetLocale(original);
  }
});
