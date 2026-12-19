import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('attendance capture assessment and historical face-review reason are translated for all supported locales', () => {
  const keys = [
    'attendance_capture_location_assessment',
    'attendance_location_no_review_flag',
    'attendance_location_warning',
    'attendance_face_review_policy_applied',
    'attendance_face_evidence_caution',
    'attendance_liveness_result',
    'attendance_liveness_passed',
    'attendance_liveness_failed',
    'attendance_liveness_unavailable',
    'attendance_liveness_not_requested',
    'attendance_liveness_not_configured',
    'attendance_liveness_unknown',
    'attendance_recorded_reasons',
  ];
  for (const lang of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const folder = lang === 'en' ? 'values' : `values-${lang}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${folder}/strings.xml`,
      'utf8'
    );
    for (const key of keys)
      assert.match(
        xml,
        new RegExp(`<string name="${key}">[^<]+</string>`),
        `${lang}:${key}`
      );
    const messages = JSON.parse(readFileSync(`messages/${lang}.json`, 'utf8'));
    assert.ok(messages['hr.attendance.reason.face_review_required'], lang);
  }
  assert.equal(
    JSON.parse(readFileSync('messages/en.json', 'utf8'))[
      'hr.attendance.reason.face_review_required'
    ],
    'Face attendance review policy applied'
  );
});
