import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  attendanceDistanceMeters,
  evaluateAttendanceLocation,
  type AttendanceLocationInput,
} from '../src/modules/hr/attendance/geolocation';

const at = Date.UTC(2026, 9, 27, 9);
// Synthetic fence centre inside Singapore (fences elsewhere are policy-invalid).
const SG = { latitude: 1.3, longitude: 103.8 };
const latitudeAtMeters = (m: number) =>
  SG.latitude + ((m / 6_371_008.8) * 180) / Math.PI;
function input(
  patch: Partial<AttendanceLocationInput> = {}
): AttendanceLocationInput {
  return structuredClone({
    eventCapturedAt: at,
    receivedAt: at + 1000,
    source: 'live_manual',
    location: {
      status: 'available',
      latitude: SG.latitude,
      longitude: SG.longitude,
      accuracyMeters: 5,
      capturedAt: at - 1000,
      mockReported: false,
    },
    fence: {
      id: 'test-fence',
      version: 3,
      latitude: SG.latitude,
      longitude: SG.longitude,
      radiusMeters: 100,
      maxAccuracyMeters: 20,
      maxLocationAgeSeconds: 60,
      maxFutureSkewSeconds: 5,
      mode: 'required',
    },
    versionMatches: true,
    ...patch,
  });
}
test('available accurate fresh evidence inside fence does not assert identity', () => {
  const result = evaluateAttendanceLocation(input());
  assert.equal(result.disposition, 'ok');
  assert.equal(result.geometry, 'within');
  assert.equal(result.distanceMeters, 0);
  assert.equal(result.identityVerified, false);
  assert.equal(result.fenceVersion, 3);
  assert.deepEqual(result.flags, []);
});
test('distance handles longitude date line, poles, antipodes and symmetry', () => {
  const crossing = attendanceDistanceMeters(0, 179.999, 0, -179.999);
  assert.ok(crossing > 222 && crossing < 223);
  assert.equal(crossing, attendanceDistanceMeters(0, -179.999, 0, 179.999));
  assert.ok(attendanceDistanceMeters(90, -180, 90, 180) < 0.001);
  assert.ok(
    Math.abs(attendanceDistanceMeters(0, 0, 0, 180) - Math.PI * 6_371_008.8) <
      0.001
  );
});
test('uncertainty crossing the boundary requires manual review', () => {
  const i = input();
  i.location.latitude = latitudeAtMeters(98);
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.geometry, 'boundary_uncertain');
  assert.ok(r.flags.includes('location_boundary_uncertain'));
  assert.equal(r.disposition, 'manual_review_required');
});
test('outside uncertainty circle differs from ambiguous boundary', () => {
  const i = input();
  i.location.latitude = latitudeAtMeters(110);
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.geometry, 'outside');
  assert.ok(r.flags.includes('location_outside'));
});
test('geometric classification uses unrounded distance', () => {
  const i = input();
  i.location.latitude = latitudeAtMeters(100.0004);
  i.location.accuracyMeters = 0;
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.distanceMeters, 100);
  assert.equal(r.geometry, 'outside');
});
test('zero accuracy at the exact centre with the minimum radius is valid', () => {
  const i = input();
  i.location.accuracyMeters = 0;
  i.fence!.radiusMeters = 10;
  assert.equal(evaluateAttendanceLocation(i).disposition, 'ok');
});
test('missing coordinate is unknown rather than a zero substitute', () => {
  const i = input();
  delete i.location.latitude;
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.distanceMeters, null);
  assert.equal(r.geometry, 'unknown');
  assert.ok(r.flags.includes('location_coordinates_missing'));
});
test('missing accuracy does not imply perfectly precise location', () => {
  const i = input();
  delete i.location.accuracyMeters;
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.accuracyMeters, null);
  assert.equal(r.geometry, 'unknown');
  assert.ok(r.flags.includes('location_accuracy_missing'));
});
test('missing capture time cannot be inferred from receipt time', () => {
  const i = input();
  delete i.location.capturedAt;
  assert.ok(
    evaluateAttendanceLocation(i).flags.includes('location_time_missing')
  );
});
for (const status of ['denied', 'unavailable', 'not_requested'] as const)
  test(`${status} preserves explicit cause and ignores leftover coordinates`, () => {
    const i = input();
    i.location.status = status;
    const r = evaluateAttendanceLocation(i);
    assert.equal(r.geometry, 'unknown');
    assert.equal(r.distanceMeters, null);
    assert.equal(r.accuracyMeters, null);
    assert.ok(r.flags.includes(`location_${status}`));
    assert.equal(r.disposition, 'manual_review_required');
  });
test('location age equality accepted and one millisecond older rejected', () => {
  const i = input();
  i.location.capturedAt = at - 60_000;
  assert.equal(evaluateAttendanceLocation(i).disposition, 'ok');
  i.location.capturedAt!--;
  assert.ok(evaluateAttendanceLocation(i).flags.includes('location_stale'));
});
test('future fix equality accepted and one millisecond beyond flagged', () => {
  const i = input();
  i.location.capturedAt = at + 5000;
  assert.equal(evaluateAttendanceLocation(i).disposition, 'ok');
  i.location.capturedAt!++;
  assert.ok(
    evaluateAttendanceLocation(i).flags.includes('location_from_future')
  );
});
test('offline upload delay is not the age of the captured fix', () => {
  const i = input({
    source: 'offline_manual',
    receivedAt: at + 3 * 86_400_000,
  });
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.geometry, 'within');
  assert.deepEqual(r.flags, ['capture_offline']);
  assert.equal(r.disposition, 'warning');
});
test('offline evidence can still have a stale fix at capture time', () => {
  const i = input({
    source: 'offline_manual',
    receivedAt: at + 3 * 86_400_000,
  });
  i.location.capturedAt = at - 60_001;
  const r = evaluateAttendanceLocation(i);
  assert.ok(r.flags.includes('location_stale'));
  assert.equal(r.disposition, 'manual_review_required');
});
test('accuracy threshold equality allowed while poorer fix needs review', () => {
  const i = input();
  i.location.accuracyMeters = 20;
  assert.equal(evaluateAttendanceLocation(i).disposition, 'ok');
  i.location.accuracyMeters = 20.001;
  assert.ok(
    evaluateAttendanceLocation(i).flags.includes('location_low_accuracy')
  );
});
test('mock signal is recorded and cannot be cleared by a face source label', () => {
  const i = input({ source: 'face_verified' });
  i.location.mockReported = true;
  const r = evaluateAttendanceLocation(i);
  assert.ok(r.flags.includes('location_mock_reported'));
  assert.equal(r.disposition, 'manual_review_required');
  assert.equal(r.identityVerified, false);
});
test('advisory policy keeps flags without claiming a successful verified fix', () => {
  const i = input();
  i.fence!.mode = 'advisory';
  i.location.status = 'denied';
  const r = evaluateAttendanceLocation(i);
  assert.equal(r.disposition, 'warning');
  assert.ok(r.flags.includes('location_denied'));
});
test('an unconfigured fence has no distance, version or fabricated pass', () => {
  const r = evaluateAttendanceLocation(input({ fence: null }));
  assert.equal(r.disposition, 'warning');
  assert.equal(r.fenceId, null);
  assert.equal(r.fenceVersion, null);
  assert.equal(r.distanceMeters, null);
  assert.equal(r.geometry, 'unknown');
  assert.ok(r.flags.includes('fence_not_configured'));
});
test('stale cached version cannot silently validate against a newer policy', () => {
  const r = evaluateAttendanceLocation(input({ versionMatches: false }));
  assert.equal(r.disposition, 'manual_review_required');
  assert.ok(r.flags.includes('fence_version_mismatch'));
});
test('all simultaneous evidence flags are retained instead of masking causes', () => {
  const i = input({ source: 'offline_manual', versionMatches: false });
  i.location.latitude = latitudeAtMeters(500);
  i.location.accuracyMeters = 25;
  i.location.mockReported = true;
  i.location.capturedAt = at - 70_000;
  const r = evaluateAttendanceLocation(i);
  assert.deepEqual(
    new Set(r.flags),
    new Set([
      'fence_version_mismatch',
      'location_mock_reported',
      'location_low_accuracy',
      'location_stale',
      'location_outside',
      'capture_offline',
    ])
  );
});
test('invalid coordinates, nonfinite values and invalid policy fail closed', () => {
  for (const bad of [NaN, Infinity, 91, -91])
    assert.throws(() => attendanceDistanceMeters(bad, 0, 0, 0), RangeError);
  assert.throws(() => attendanceDistanceMeters(0, 181, 0, 0), RangeError);
  const i = input();
  i.location.accuracyMeters = -1;
  assert.throws(() => evaluateAttendanceLocation(i), RangeError);
  i.location.accuracyMeters = 5;
  i.fence!.radiusMeters = 0;
  assert.throws(() => evaluateAttendanceLocation(i), RangeError);
  i.fence!.radiusMeters = 100;
  i.fence!.version = 0;
  assert.throws(() => evaluateAttendanceLocation(i), RangeError);
});
test('invalid timestamps are not accepted as evidence', () => {
  for (const bad of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(
      () => evaluateAttendanceLocation(input({ eventCapturedAt: bad })),
      RangeError
    );
});
test('evaluation does not mutate raw evidence or frozen fence', () => {
  const i = input();
  const before = structuredClone(i);
  evaluateAttendanceLocation(i);
  assert.deepEqual(i, before);
});

test('a stored fence outside Singapore or the tolerance policy is never trusted', () => {
  for (const change of [
    { latitude: 22.3, longitude: 114.2 }, // another country
    { latitude: 1.3, longitude: 1.3 }, // longitude typo
    { latitude: 0, longitude: 0 },
    { radiusMeters: 40_000_000 },
    { radiusMeters: 9 },
    { maxAccuracyMeters: 40_000_000 },
    { maxAccuracyMeters: 0 },
  ]) {
    const i = input();
    Object.assign(i.fence!, change);
    const r = evaluateAttendanceLocation(i);
    assert.equal(r.geometry, 'unknown', JSON.stringify(change));
    assert.equal(r.distanceMeters, null);
    assert.ok(r.flags.includes('fence_not_configured'));
    assert.equal(r.disposition, 'manual_review_required');
    i.fence!.mode = 'advisory';
    assert.equal(evaluateAttendanceLocation(i).disposition, 'warning');
  }
});
