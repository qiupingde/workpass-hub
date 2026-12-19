import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  salaryRecordCreationSource,
  salarySnapshotStatus,
} from '../src/blocks/hr/workspace/salary-snapshot-status';

test('salary snapshot status only claims what stored evidence proves', () => {
  assert.equal(salarySnapshotStatus(null, 'r', 'draft'), 'draft');
  assert.equal(salarySnapshotStatus(null, 'r', 'ipa_approved'), 'unavailable');
  assert.equal(salarySnapshotStatus('{}', 'r', 'ipa_approved'), 'unavailable');
  assert.equal(salarySnapshotStatus('{', 'r', 'ipa_approved'), 'unavailable');
  assert.equal(
    salarySnapshotStatus(
      JSON.stringify({ records: [{ kind: 'salary_terms', id: 'r' }] }),
      'r'
    ),
    'included'
  );
  assert.equal(
    salarySnapshotStatus(JSON.stringify({ records: [] }), 'r'),
    'notIncluded'
  );
  assert.equal(
    salarySnapshotStatus(
      JSON.stringify({ records: [{ kind: 'salary_terms' }] }),
      'r'
    ),
    'unavailable'
  );
  assert.equal(salaryRecordCreationSource([], 'r'), null);
  assert.deepEqual(
    salaryRecordCreationSource(
      [
        {
          entityId: 'r',
          entityType: 'record',
          action: 'record.save',
          beforeJson: null,
          recordedAt: 123,
        },
      ],
      'r'
    ),
    { source: 'manual', recordedAt: 123 }
  );
  assert.deepEqual(
    salaryRecordCreationSource(
      [
        {
          entityId: 'r',
          entityType: 'record',
          action: 'ipa.import',
          beforeJson: null,
          recordedAt: 456,
        },
      ],
      'r'
    ),
    { source: 'ipa', recordedAt: 456 }
  );
  assert.equal(
    salaryRecordCreationSource(
      [
        {
          entityId: 'r',
          entityType: 'record',
          action: 'record.save',
          beforeJson: '{}',
          recordedAt: 123,
        },
      ],
      'r'
    ),
    null
  );
});

test('all locales distinguish captured, not captured and unavailable history', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const catalog = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const key of [
      'draft',
      'included',
      'notIncluded',
      'unavailable',
      'source.manual',
      'source.ipa',
      'source.unknown',
    ])
      assert.ok(catalog['hr.salarySnapshot.' + key], `${locale}: ${key}`);
  }
});
