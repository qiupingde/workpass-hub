import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { EventEvidence } from '../src/blocks/hr/attendance-workspace/event-evidence';
import { FaceEvidenceCaution } from '../src/blocks/hr/attendance-workspace/face-evidence-caution';
import type { AttendanceEventDetail } from '../src/config/hr/attendance';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { hrDictionary } from '../src/server/hr/localized-text';

test('manual reviewer is warned for current and legacy face results, not ordinary manual events', () => {
  const previous = getLocale;
  overwriteGetLocale(() => 'zh');
  try {
    const face = { source: 'face_verified' as const, faceVerified: true };
    const manual = { source: 'live_manual' as const, faceVerified: false };
    const message = /人脸比对和活体检测结果不能单独证明本人到场/;
    assert.match(
      renderToStaticMarkup(<FaceEvidenceCaution events={[manual, face]} />),
      message
    );
    assert.match(
      renderToStaticMarkup(
        <FaceEvidenceCaution
          events={[{ source: 'legacy_face', faceVerified: false }]}
        />
      ),
      message
    );
    assert.equal(
      renderToStaticMarkup(<FaceEvidenceCaution events={[manual]} />),
      ''
    );
    const event = {
      ...face,
      id: 'synthetic',
      personName: 'Synthetic',
      siteName: 'Test',
      kind: 'clock_in',
      disposition: 'review_required',
      businessDate: '2025-03-01',
      deviceCapturedAt: 0,
      receivedAt: 0,
      effectiveAt: 0,
      timeAuthority: 'server',
      reasonCodes: [],
      location: {
        geometry: 'unknown',
        distanceMeters: null,
        accuracyMeters: null,
        fenceVersion: null,
        flags: [],
      },
      original: {
        kind: 'clock_in',
        siteId: 'site',
        deviceCapturedAt: 0,
        receivedAt: 0,
        location: null,
        device: null,
      },
      effective: {
        kind: 'clock_in',
        siteId: 'site',
        occurredAt: 0,
        excluded: false,
        correctionId: null,
      },
      canReadPreciseLocation: false,
      livenessStatus: 'passed',
    } as unknown as AttendanceEventDetail;
    assert.match(
      renderToStaticMarkup(
        <EventEvidence event={event} timezone="Asia/Singapore" />
      ),
      message
    );
    for (const status of [null, 'future_status']) {
      const html = renderToStaticMarkup(
        <EventEvidence
          event={{ ...event, livenessStatus: status }}
          timezone="Asia/Singapore"
        />
      );
      assert.match(html, /活体检测结果<\/dt><dd[^>]*>暂无信息<\/dd>/);
    }
  } finally {
    overwriteGetLocale(previous);
  }
});

test('face evidence caution exists in every supported language', () => {
  for (const locale of supportedLocales)
    assert.ok(
      hrDictionary(locale)['hr.attendance.faceEvidenceCaution']?.trim(),
      locale
    );
});
