import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  medicalMetadataConfirmed,
  medicalWarningKey,
  readMedicalWarning,
  uploadRecovery,
  validProofReceipt,
  writeMedicalWarning,
} from '../src/blocks/hr/leave-workspace/upload-recovery';

test('only an attachment receipt for the current request confirms upload', () => {
  const file = { name: 'proof.pdf', type: 'application/pdf', size: 42 };
  const receipt = {
    id: 'attachment',
    requestId: 'request',
    filename: file.name,
    mime: file.type,
    size: file.size,
  };
  assert.equal(validProofReceipt(undefined, 'request', file), false);
  assert.equal(validProofReceipt(null, 'request', file), false);
  assert.equal(
    validProofReceipt({ ...receipt, id: '' }, 'request', file),
    false
  );
  assert.equal(
    validProofReceipt({ ...receipt, requestId: 'other' }, 'request', file),
    false
  );
  assert.equal(
    validProofReceipt({ ...receipt, filename: 'other.pdf' }, 'request', file),
    false
  );
  assert.equal(
    validProofReceipt({ ...receipt, mime: 'image/png' }, 'request', file),
    false
  );
  assert.equal(
    validProofReceipt({ ...receipt, size: 43 }, 'request', file),
    false
  );
  assert.equal(validProofReceipt(receipt, 'request', file), true);
  assert.equal(
    validProofReceipt({ ...receipt, filename: 'odd_name.pdf' }, 'request', {
      ...file,
      name: 'odd/name.pdf',
    }),
    true
  );
});

test('medical warning recovery keeps only a scoped flag and tolerates blocked storage', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  const key = medicalWarningKey('user', 'company', 'request');
  writeMedicalWarning(storage, key, true);
  assert.equal(readMedicalWarning(storage, key), true);
  assert.equal(
    readMedicalWarning(
      storage,
      medicalWarningKey('other', 'company', 'request')
    ),
    false
  );
  assert.equal(
    readMedicalWarning(storage, medicalWarningKey('user', 'other', 'request')),
    false
  );
  assert.equal(
    readMedicalWarning(storage, medicalWarningKey('user', 'company', 'other')),
    false
  );
  assert.deepEqual([...data.values()], ['1']);
  writeMedicalWarning(storage, key, false);
  assert.equal(readMedicalWarning(storage, key), false);
  const blocked = {
    getItem: () => {
      throw Error('blocked');
    },
    setItem: () => {
      throw Error('blocked');
    },
    removeItem: () => {
      throw Error('blocked');
    },
  };
  assert.equal(readMedicalWarning(blocked, key), false);
  assert.doesNotThrow(() => writeMedicalWarning(blocked, key, true));
  assert.doesNotThrow(() => writeMedicalWarning(blocked, key, false));
});

test('uploaded certificate details must be echoed before confirming their persistence', () => {
  const submitted = { date: '2026-11-03', days: '2', clinic: ' Clinic ' };
  assert.equal(medicalMetadataConfirmed(submitted, null), false);
  assert.equal(
    medicalMetadataConfirmed(submitted, {
      certificateDate: '2026-11-03',
      certificateDays: 2,
      clinic: 'Clinic',
    }),
    true
  );
  assert.equal(
    medicalMetadataConfirmed(submitted, {
      certificateDate: '2026-11-03',
      certificateDays: 1,
      clinic: 'Clinic',
    }),
    false
  );
  assert.equal(
    medicalMetadataConfirmed({ date: '', days: '', clinic: '' }, null),
    true
  );
});

test('uncertain upload locks its original data until refreshed and explicitly discarded', () => {
  const base = {
    pending: false,
    uncertain: true,
    refreshing: false,
    checked: false,
    hasFile: true,
    canUpload: true,
    count: 8,
  };
  assert.deepEqual(uploadRecovery(base), {
    lockFields: true,
    showForm: true,
    canRetry: true,
    canDiscard: false,
  });
  assert.equal(
    uploadRecovery({ ...base, refreshing: true, checked: true }).canDiscard,
    false
  );
  assert.equal(uploadRecovery({ ...base, refreshing: true }).canRetry, false);
  assert.equal(uploadRecovery({ ...base, checked: true }).canDiscard, true);
  assert.equal(uploadRecovery({ ...base, canUpload: false }).canRetry, false);
  assert.equal(uploadRecovery({ ...base, pending: true }).canDiscard, false);
  assert.equal(uploadRecovery({ ...base, uncertain: false }).showForm, false);
});

test('retry notices exist in all supported languages', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const key of [
      'proofUploadUncertain',
      'proofUploadRefresh',
      'proofUploadClear',
      'proofMetadataUnconfirmed',
      'proofRetryMismatch',
      'proofRecoveryUnavailable',
    ])
      assert.ok(
        messages[`hr.leaveManagement.${key}`]?.trim(),
        `${locale}: ${key}`
      );
  }
});
