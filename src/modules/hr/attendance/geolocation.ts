import { attendanceFenceWithinPolicy } from '@/config/hr/geo';

export interface AttendanceLocationEvidence {
  status: 'available' | 'denied' | 'unavailable' | 'not_requested';
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  capturedAt?: number | null;
  mockReported?: boolean | null;
}

export interface AttendanceFence {
  id: string;
  version: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  maxAccuracyMeters: number;
  maxLocationAgeSeconds: number;
  maxFutureSkewSeconds: number;
  mode: 'advisory' | 'required';
}

export interface AttendanceLocationInput {
  eventCapturedAt: number;
  receivedAt: number;
  source: 'face_verified' | 'live_manual' | 'offline_manual';
  location: AttendanceLocationEvidence;
  fence: AttendanceFence | null;
  versionMatches: boolean;
}

export type AttendanceLocationFlag =
  | 'fence_not_configured'
  | 'fence_version_mismatch'
  | 'location_denied'
  | 'location_unavailable'
  | 'location_not_requested'
  | 'location_coordinates_missing'
  | 'location_accuracy_missing'
  | 'location_time_missing'
  | 'location_low_accuracy'
  | 'location_stale'
  | 'location_from_future'
  | 'location_mock_reported'
  | 'location_boundary_uncertain'
  | 'location_outside'
  | 'capture_offline';

export interface AttendanceLocationResult {
  distanceMeters: number | null;
  accuracyMeters: number | null;
  geometry: 'within' | 'outside' | 'boundary_uncertain' | 'unknown';
  flags: AttendanceLocationFlag[];
  disposition: 'ok' | 'warning' | 'manual_review_required';
  fenceId: string | null;
  fenceVersion: number | null;
  /** Location geometry never proves identity or a trustworthy device capture. */
  identityVerified: false;
}

function bounded(value: number, min: number, max: number, label: string) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new RangeError(`Invalid ${label}`);
}

function timestamp(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`Invalid ${label}`);
}

/** Great-circle distance on a mean-radius sphere. Handles the date line/poles. */
export function attendanceDistanceMeters(
  latitude: number,
  longitude: number,
  fenceLatitude: number,
  fenceLongitude: number
): number {
  bounded(latitude, -90, 90, 'latitude');
  bounded(longitude, -180, 180, 'longitude');
  bounded(fenceLatitude, -90, 90, 'fence latitude');
  bounded(fenceLongitude, -180, 180, 'fence longitude');
  const radians = Math.PI / 180;
  const deltaLatitude = (latitude - fenceLatitude) * radians;
  const deltaLongitude = (longitude - fenceLongitude) * radians;
  const a = Math.min(
    1,
    Math.max(
      0,
      Math.sin(deltaLatitude / 2) ** 2 +
        Math.cos(latitude * radians) *
          Math.cos(fenceLatitude * radians) *
          Math.sin(deltaLongitude / 2) ** 2
    )
  );
  return 6_371_008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Evaluate only the supplied evidence against a frozen fence. Both timestamps
 * and the mock flag remain device claims. The receipt layer separately validates
 * clock skew, authorized identity, capture policy and the source of this input.
 * Offline transport delay must not be confused with the age of the location fix.
 */
export function evaluateAttendanceLocation(
  input: AttendanceLocationInput
): AttendanceLocationResult {
  timestamp(input.eventCapturedAt, 'event capture timestamp');
  timestamp(input.receivedAt, 'receipt timestamp');
  if (
    !['face_verified', 'live_manual', 'offline_manual'].includes(input.source)
  )
    throw new RangeError('Invalid capture source');
  const { location, fence } = input;
  if (
    !['available', 'denied', 'unavailable', 'not_requested'].includes(
      location.status
    )
  )
    throw new RangeError('Invalid location status');
  if (location.latitude != null)
    bounded(location.latitude, -90, 90, 'latitude');
  if (location.longitude != null)
    bounded(location.longitude, -180, 180, 'longitude');
  if (location.accuracyMeters != null)
    bounded(location.accuracyMeters, 0, 40_100_000, 'location accuracy');
  if (location.capturedAt != null)
    timestamp(location.capturedAt, 'location timestamp');
  if (fence) {
    bounded(fence.latitude, -90, 90, 'fence latitude');
    bounded(fence.longitude, -180, 180, 'fence longitude');
    bounded(fence.radiusMeters, Number.MIN_VALUE, 40_100_000, 'fence radius');
    bounded(fence.maxAccuracyMeters, 0, 40_100_000, 'maximum accuracy');
    bounded(fence.maxLocationAgeSeconds, 0, 86_400, 'maximum location age');
    bounded(fence.maxFutureSkewSeconds, 0, 86_400, 'maximum future skew');
    if (
      !fence.id ||
      !Number.isSafeInteger(fence.version) ||
      fence.version < 1 ||
      !['advisory', 'required'].includes(fence.mode)
    )
      throw new RangeError('Invalid fence version or mode');
  }
  const flags: AttendanceLocationFlag[] = [];
  const result: AttendanceLocationResult = {
    distanceMeters: null,
    accuracyMeters:
      location.status === 'available'
        ? (location.accuracyMeters ?? null)
        : null,
    geometry: 'unknown',
    flags,
    disposition: 'ok',
    fenceId: fence?.id ?? null,
    fenceVersion: fence?.version ?? null,
    identityVerified: false,
  };
  // A stored fence outside the Singapore/tolerance policy (for example a legacy
  // typo with a 40,000 km radius) is treated as not configured: its geometry
  // is never trusted, and a required fence still sends the punch to review.
  const usable = fence && attendanceFenceWithinPolicy(fence) ? fence : null;
  if (!usable) flags.push('fence_not_configured');
  else if (!input.versionMatches) flags.push('fence_version_mismatch');

  if (location.status !== 'available') {
    flags.push(`location_${location.status}`);
  } else {
    const hasCoordinates =
      location.latitude != null && location.longitude != null;
    if (!hasCoordinates) flags.push('location_coordinates_missing');
    if (location.accuracyMeters == null)
      flags.push('location_accuracy_missing');
    if (location.capturedAt == null) flags.push('location_time_missing');
    if (location.mockReported === true) flags.push('location_mock_reported');
    if (usable) {
      if (
        location.accuracyMeters != null &&
        location.accuracyMeters > usable.maxAccuracyMeters
      )
        flags.push('location_low_accuracy');
      if (location.capturedAt != null) {
        const ageMs = input.eventCapturedAt - location.capturedAt;
        if (ageMs > usable.maxLocationAgeSeconds * 1000)
          flags.push('location_stale');
        if (ageMs < -usable.maxFutureSkewSeconds * 1000)
          flags.push('location_from_future');
      }
      if (hasCoordinates) {
        const distance = attendanceDistanceMeters(
          location.latitude!,
          location.longitude!,
          usable.latitude,
          usable.longitude
        );
        result.distanceMeters = Math.round(distance * 1000) / 1000;
        if (location.accuracyMeters != null) {
          // This is a conservative comparison of the reported uncertainty circle,
          // not a guarantee of true location (Android accuracy is statistical).
          const accuracy = location.accuracyMeters;
          result.geometry =
            distance + accuracy <= usable.radiusMeters
              ? 'within'
              : distance - accuracy > usable.radiusMeters
                ? 'outside'
                : 'boundary_uncertain';
          if (result.geometry === 'outside') flags.push('location_outside');
          if (result.geometry === 'boundary_uncertain')
            flags.push('location_boundary_uncertain');
        }
      }
    }
  }
  const policyIssue = flags.length > 0;
  if (input.source === 'offline_manual') flags.push('capture_offline');
  result.disposition =
    fence?.mode === 'required' && policyIssue
      ? 'manual_review_required'
      : flags.length
        ? 'warning'
        : 'ok';
  return result;
}
