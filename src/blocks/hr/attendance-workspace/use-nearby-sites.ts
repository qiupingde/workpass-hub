import { useEffect, useReducer, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type {
  AttendanceLocation,
  AttendanceSiteDiscovery,
} from '@/config/hr/attendance';
import { apiPost } from '@/lib/api-client';

import { at } from './common';
import type { AttendanceContext } from './use-attendance';

export type NearbyAttendanceSite = AttendanceSiteDiscovery['items'][number];

/** Discovery is a snapshot, not a grant. Do not keep a stale GPS recommendation enabled. */
export function nearbyLocationExpired(
  site: NearbyAttendanceSite,
  location: AttendanceLocation,
  now = Date.now()
) {
  if (!site.fence || location.status !== 'available') return false;
  const maximum = site.fence.definition.maxLocationAgeSeconds * 1000;
  return (
    location.capturedAt == null ||
    !Number.isFinite(location.capturedAt) ||
    Math.max(location.ageAtCaptureMs ?? 0, now - location.capturedAt) > maximum
  );
}

export function canSelectNearbySite(
  site: NearbyAttendanceSite,
  location: AttendanceLocation,
  now = Date.now()
) {
  return (
    site.eligible &&
    !!site.fence &&
    site.location.geometry === 'within' &&
    site.location.flags.length === 0 &&
    location.status === 'available' &&
    !nearbyLocationExpired(site, location, now)
  );
}

export function useNearbySites({
  ctx,
  personId,
  location,
  evidence,
  enabled,
}: {
  ctx: AttendanceContext;
  personId: string | null;
  location: AttendanceLocation;
  evidence: () => AttendanceLocation;
  enabled: boolean;
}) {
  const [paging, setPaging] = useState({ location, page: 1 });
  const page = paging.location === location ? paging.page : 1;
  const [, tick] = useReducer((value: number) => value + 1, 0);
  // This only updates the age of the user's one-shot location capture. It never
  // requests GPS or polls the service, and stops when the clock form unmounts.
  useEffect(() => {
    if (!enabled || location.status !== 'available') return;
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [enabled, location]);

  const query = useQuery({
    queryKey: [
      'attendance',
      ctx.userId,
      ctx.companyId,
      'sites-discover',
      personId,
      location,
      page,
    ],
    queryFn: async ({ signal }) => {
      const result = await apiPost<AttendanceSiteDiscovery>(
        '/api/hr/attendance',
        {
          companyId: ctx.companyId,
          action: 'sites.discover',
          data: { location: evidence(), page, pageSize: 50 },
        },
        { signal }
      );
      if (result.personId !== personId)
        throw new Error(at('reason.identity_or_scope_changed'));
      return result;
    },
    enabled: enabled && !!personId,
    retry: false,
    gcTime: 0,
  });

  return {
    query,
    page,
    setPage: (next: number) => setPaging({ location, page: next }),
    evidence: evidence(),
    ready: enabled && query.isSuccess && !query.isFetching && !query.error,
  };
}
