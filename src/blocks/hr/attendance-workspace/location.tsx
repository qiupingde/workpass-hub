import { useEffect, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';

import type {
  AttendanceLocation,
  AttendanceLocationResult,
} from '@/config/hr/attendance';
import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { at, Codes, Notice, Summary, timestamp } from './common';

export function useBrowserLocation() {
  const [location, setLocation] = useState<AttendanceLocation>({
    status: 'not_requested',
  });
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const generation = useRef(0);
  const obtainedMonotonicAt = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
    };
  }, []);
  const request = () => {
    if (busy) return;
    if (!navigator.geolocation || !window.isSecureContext) {
      setLocation({ status: 'unavailable' });
      return;
    }
    setBusy(true);
    const current = ++generation.current;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!alive.current || current !== generation.current) return;
        obtainedMonotonicAt.current = performance.now();
        setLocation({
          status: 'available',
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
          capturedAt: Math.round(position.timestamp),
          ageAtCaptureMs: Math.round(
            Math.max(0, Date.now() - position.timestamp)
          ),
        });
        setBusy(false);
      },
      (error) => {
        if (!alive.current || current !== generation.current) return;
        setLocation({ status: error.code === 1 ? 'denied' : 'unavailable' });
        setBusy(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 }
    );
  };
  const evidence = (): AttendanceLocation =>
    location.status === 'available'
      ? {
          ...location,
          ageAtCaptureMs: Math.round(
            (location.ageAtCaptureMs ?? 0) +
              Math.max(0, performance.now() - obtainedMonotonicAt.current)
          ),
        }
      : location;
  return { location, busy, request, evidence };
}
export function CaptureLocation({
  capture,
  timezone,
  showReviewFallback = true,
}: {
  capture: ReturnType<typeof useBrowserLocation>;
  timezone: string;
  showReviewFallback?: boolean;
}) {
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-medium">
          {at('location.' + capture.location.status)}
        </span>
        <Button
          variant="outline"
          type="button"
          disabled={capture.busy}
          onClick={capture.request}
        >
          <MapPin />
          {at(capture.busy ? 'locating' : 'getLocation')}
        </Button>
      </div>
      {capture.location.status === 'available' && (
        <p className="text-muted-foreground text-sm">
          {at('accuracy')}:{' '}
          {capture.location.accuracyMeters == null
            ? undefined
            : displayNumber(
                capture.location.accuracyMeters,
                intlLocale(getLocale()),
                {
                  maximumFractionDigits: 1,
                }
              )}{' '}
          {at('meters')} · {timestamp(capture.location.capturedAt, timezone)}
        </p>
      )}
      {showReviewFallback &&
        ['denied', 'unavailable'].includes(capture.location.status) && (
          <Notice>{at('locationFallback')}</Notice>
        )}
    </div>
  );
}
export function LocationResult({
  result,
  original,
  precise,
  timezone,
}: {
  result: AttendanceLocationResult;
  original?: AttendanceLocation | null;
  precise: boolean;
  timezone: string;
}) {
  return (
    <section className="space-y-3">
      <h3 className="font-semibold">{at('locationEvidence')}</h3>
      <Summary
        rows={[
          [at('geometry'), at('geometry.' + result.geometry)],
          [
            at('distance'),
            result.distanceMeters == null
              ? at('unknown')
              : `${displayNumber(result.distanceMeters, intlLocale(getLocale()), { maximumFractionDigits: 1 })} ${at('meters')}`,
          ],
          [
            at('accuracy'),
            result.accuracyMeters == null
              ? at('unknown')
              : `${displayNumber(result.accuracyMeters, intlLocale(getLocale()), { maximumFractionDigits: 1 })} ${at('meters')}`,
          ],
          [
            at('fenceRecordVersion'),
            result.fenceVersion == null
              ? at('unconfigured')
              : 'v' + result.fenceVersion,
          ],
          [at('locationTime'), timestamp(original?.capturedAt, timezone)],
          ...(precise && original?.status === 'available'
            ? [
                [
                  at('coordinates'),
                  `${original.latitude ?? at('unknown')}, ${original.longitude ?? at('unknown')}`,
                ] as [string, string],
              ]
            : []),
        ]}
      />
      <Codes codes={result.flags} />
      {result.fenceVersion !== null && (
        <p className="text-muted-foreground text-sm">
          {at('fenceRecordVersionHelp')}
        </p>
      )}
      <Notice>{at('locationEvidenceHelp')}</Notice>
    </section>
  );
}
