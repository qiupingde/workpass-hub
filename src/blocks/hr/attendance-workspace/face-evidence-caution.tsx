import type { AttendanceEventSummary } from '@/config/hr/attendance';

import { at } from './common';

type FaceEvidence = Pick<AttendanceEventSummary, 'source' | 'faceVerified'>;

/** A model result, including a legacy one, is not proof of physical presence. */
export function hasFaceEvidence(event: FaceEvidence) {
  return (
    event.faceVerified ||
    event.source === 'face_verified' ||
    event.source === 'legacy_face'
  );
}

export function FaceEvidenceCaution({ events }: { events: FaceEvidence[] }) {
  if (!events.some(hasFaceEvidence)) return null;
  return (
    <p
      role="note"
      className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      {at('faceEvidenceCaution')}
    </p>
  );
}
