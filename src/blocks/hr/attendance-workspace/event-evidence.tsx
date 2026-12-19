import type { ReactNode } from 'react';

import type {
  AttendanceEventDetail,
  AttendanceEventSummary,
} from '@/config/hr/attendance';

import {
  at,
  attendanceDate,
  Codes,
  panelClass,
  Summary,
  timestamp,
} from './common';
import { FaceEvidenceCaution } from './face-evidence-caution';
import { LocationResult } from './location';

export function EventSummary({
  event,
  timezone,
}: {
  event: AttendanceEventSummary;
  timezone: string;
}) {
  return (
    <Summary
      rows={[
        [at('person'), event.personName],
        [at('site'), event.siteName],
        [at('eventKind'), at('kind.' + event.kind)],
        [at('source'), at('source.' + event.source)],
        [at('disposition'), at('disposition.' + event.disposition)],
        [at('businessDate'), attendanceDate(event.businessDate)],
        [at('collectedAt'), timestamp(event.deviceCapturedAt, timezone)],
        [at('receivedAt'), timestamp(event.receivedAt, timezone)],
        [at('effectiveAt'), timestamp(event.effectiveAt, timezone)],
        [at('timeAuthority'), at('timeAuthority.' + event.timeAuthority)],
        [at('eventId'), event.id],
      ]}
    />
  );
}
export function EventEvidence({
  event,
  timezone,
  attachments,
}: {
  event: AttendanceEventDetail;
  timezone: string;
  attachments?: ReactNode;
}) {
  return (
    <div className="space-y-5">
      <EventSummary event={event} timezone={timezone} />
      <Codes codes={event.reasonCodes} />
      <FaceEvidenceCaution events={[event]} />
      <div className="grid gap-4 md:grid-cols-2">
        <section className={panelClass}>
          <h3 className="font-semibold">{at('original')}</h3>
          <Summary
            rows={[
              [at('eventKind'), at('kind.' + event.original.kind)],
              [at('siteId'), event.original.siteId],
              [
                at('collectedAt'),
                timestamp(event.original.deviceCapturedAt, timezone),
              ],
              [
                at('receivedAt'),
                timestamp(event.original.receivedAt, timezone),
              ],
              [
                at('device'),
                event.original.device
                  ? at('platform.' + event.original.device.platform)
                  : at('unknown'),
              ],
            ]}
          />
        </section>
        <section className={panelClass}>
          <h3 className="font-semibold">{at('effective')}</h3>
          <Summary
            rows={[
              [at('eventKind'), at('kind.' + event.effective.kind)],
              [at('siteId'), event.effective.siteId],
              [
                at('effectiveAt'),
                timestamp(event.effective.occurredAt, timezone),
              ],
              [
                at('included'),
                at(event.effective.excluded ? 'excluded' : 'includedYes'),
              ],
              [
                at('correctionId'),
                event.effective.correctionId || at('noCorrection'),
              ],
            ]}
          />
        </section>
      </div>
      <LocationResult
        result={event.location}
        original={event.original.location}
        precise={event.canReadPreciseLocation}
        timezone={timezone}
      />
      <Summary
        rows={[
          [
            at('faceVerification'),
            at(event.faceVerified ? 'faceVerified' : 'faceNotVerified'),
          ],
          [
            at('liveness'),
            event.livenessStatus &&
            [
              'passed',
              'failed',
              'unavailable',
              'not_requested',
              'not_configured',
            ].includes(event.livenessStatus)
              ? at('liveness.' + event.livenessStatus)
              : at('unknown'),
          ],
        ]}
      />
      {attachments}
    </div>
  );
}
