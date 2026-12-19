import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  faceCaptureStatus,
  faceServiceSummary,
} from '../src/blocks/hr/face-capture-status';

test('capture status distinguishes required, optional, and unknown liveness', async () => {
  assert.deepEqual(faceServiceSummary(), {
    ready: false,
    detail: 'captureLivenessUnknown',
  });
  assert.deepEqual(
    faceServiceSummary({ recognitionReady: true, livenessAvailable: true }),
    { ready: false, detail: 'captureLivenessUnknown' }
  );
  assert.deepEqual(
    faceServiceSummary({
      recognitionReady: true,
      livenessAvailable: false,
      requireLiveness: true,
    }),
    { ready: false, detail: 'captureLivenessRequired' }
  );
  assert.deepEqual(
    faceServiceSummary({
      recognitionReady: true,
      livenessAvailable: true,
      requireLiveness: false,
    }),
    { ready: true, detail: 'captureLivenessOptional' }
  );
  assert.deepEqual(
    faceServiceSummary({
      recognitionReady: true,
      livenessAvailable: true,
      requireLiveness: true,
    }),
    { ready: true, detail: 'livenessOn' }
  );
  assert.equal(
    faceCaptureStatus({
      recognitionReady: false,
      livenessAvailable: false,
      requireLiveness: true,
    }),
    'unavailable'
  );
  assert.equal(
    faceCaptureStatus({
      recognitionReady: true,
      livenessAvailable: false,
      requireLiveness: true,
    }),
    'requiredUnavailable'
  );
  assert.equal(
    faceCaptureStatus({
      recognitionReady: true,
      livenessAvailable: true,
      requireLiveness: true,
    }),
    'ready'
  );
  assert.equal(
    faceCaptureStatus({
      recognitionReady: true,
      livenessAvailable: true,
      requireLiveness: false,
    }),
    'optional'
  );
  assert.equal(
    faceCaptureStatus({
      recognitionReady: true,
      livenessAvailable: false,
      requireLiveness: false,
    }),
    'optional'
  );
  assert.equal(
    faceCaptureStatus({ recognitionReady: true, livenessAvailable: true }),
    'unknown'
  );
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = await readFile(
      `mobile/android/app/src/main/res/${folder}/face_capture_status.xml`,
      'utf8'
    );
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const [resource, key] of [
      ['required', 'Required'],
      ['optional', 'Optional'],
      ['unknown', 'Unknown'],
    ]) {
      const value = xml.match(
        new RegExp(
          `<string name="face_capture_liveness_${resource}">([^<]+)</string>`
        )
      )?.[1];
      assert.ok(value, `${locale}:${resource}`);
      assert.equal(
        value.replaceAll('&amp;', '&').replaceAll("\\'", "'"),
        messages[`hr.face.captureLiveness${key}`]
      );
    }
  }
});
