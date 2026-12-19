/**
 * Shared, client-safe geography rules for sites and attendance fences.
 *
 * The bounds are a sanity box around mainland Singapore and its southern and
 * eastern islands (Tuas to Pulau Tekong, Raffles Lighthouse to Sembawang).
 * They catch swapped latitude/longitude, missing decimals and points in another
 * country; they are not a legal boundary (the box also touches the Johor and
 * Riau coastlines and excludes Pedra Branca).
 */
export const SINGAPORE_BOUNDS = {
  south: 1.15,
  north: 1.48,
  west: 103.59,
  east: 104.1,
} as const;

/** Map centre used when nothing has been picked yet (Singapore city centre). */
export const SINGAPORE_CENTER = { latitude: 1.3521, longitude: 103.8198 };

/**
 * Configured range for attendance geofences. The same limits are enforced on
 * save, on publish and when a stored fence is evaluated for a punch, so a typo
 * cannot turn a "required" fence into a no-op (huge radius or accuracy) or a
 * reject-all (accuracy 0).
 */
export const ATTENDANCE_FENCE_LIMITS = {
  radiusMeters: { min: 10, max: 5000, default: 150 },
  maxAccuracyMeters: { min: 5, max: 500, default: 50 },
} as const;

export function insideSingapore(latitude: unknown, longitude: unknown) {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= SINGAPORE_BOUNDS.south &&
    latitude <= SINGAPORE_BOUNDS.north &&
    longitude >= SINGAPORE_BOUNDS.west &&
    longitude <= SINGAPORE_BOUNDS.east
  );
}

const within = (
  value: unknown,
  range: { readonly min: number; readonly max: number }
) =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= range.min &&
  value <= range.max;

/** True when a fence's centre and tolerances are inside the configured policy. */
export function attendanceFenceWithinPolicy(fence: {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  maxAccuracyMeters: number;
}) {
  return (
    insideSingapore(fence.latitude, fence.longitude) &&
    within(fence.radiusMeters, ATTENDANCE_FENCE_LIMITS.radiusMeters) &&
    within(fence.maxAccuracyMeters, ATTENDANCE_FENCE_LIMITS.maxAccuracyMeters)
  );
}

/** Round to 7 decimals (~1 cm), the precision stored for picked points. */
export const roundCoordinate = (value: number) => Math.round(value * 1e7) / 1e7;
