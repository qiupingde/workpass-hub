import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrDocument, hrRecord } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError, now, singaporeToday } from './context';

type Dates = {
  status: string;
  submittedOn?: string | null;
  issuedOn?: string | null;
  cardReceivedOn?: string | null;
  ipaExpiry?: string | null;
  permitExpiry?: string | null;
};

/** The application date each stage records when it is first reached. */
export const STAGE_DATE: Record<
  string,
  'submittedOn' | 'issuedOn' | 'cardReceivedOn'
> = {
  submitted: 'submittedOn',
  issued: 'issuedOn',
  card_received: 'cardReceivedOn',
};
const PERMIT_HELD = ['issued', 'card_received'];

export function assertNotFuture(date: string | null | undefined) {
  if (date && date > singaporeToday())
    throw new HrError('Application dates cannot be in the future');
}

/**
 * The permit stage and its dates must agree: an issue date or card receipt
 * exists only once that stage was reached (a closed case keeps the dates it
 * already had), dates follow submission → issue → card receipt and never lie
 * in the future, and an issued permit always carries its expiry.
 */
export function assertApplicationDates(
  next: Dates,
  old?: { issuedOn?: string | null; cardReceivedOn?: string | null } | null
) {
  const closed = next.status === 'closed';
  const issued =
    PERMIT_HELD.includes(next.status) || (closed && !!old?.issuedOn);
  const carded =
    next.status === 'card_received' || (closed && !!old?.cardReceivedOn);
  if (
    (!issued && next.issuedOn) ||
    (!carded && next.cardReceivedOn) ||
    (PERMIT_HELD.includes(next.status) && !next.issuedOn) ||
    (next.status === 'card_received' && !next.cardReceivedOn)
  )
    throw new HrError(
      'Issue and card receipt dates must match the application stage'
    );
  if (PERMIT_HELD.includes(next.status) && !next.permitExpiry)
    throw new HrError('An issued Work Permit requires its expiry date');
  for (const date of [next.submittedOn, next.issuedOn, next.cardReceivedOn])
    assertNotFuture(date);
  const ordered = [next.submittedOn, next.issuedOn, next.cardReceivedOn].filter(
    (d): d is string => !!d
  );
  if (ordered.some((d, i) => i > 0 && d < ordered[i - 1]))
    throw new HrError(
      'Application dates must follow submission, issuance and card receipt order'
    );
  if (next.issuedOn && next.permitExpiry && next.permitExpiry <= next.issuedOn)
    throw new HrError('Work Permit expiry must be after the issue date');
  if (next.submittedOn && next.ipaExpiry && next.ipaExpiry < next.submittedOn)
    throw new HrError('IPA expiry cannot precede the submission date');
}

export function assertIpaExpiry(next: Dates) {
  if (['ipa_approved', 'preparing'].includes(next.status) && !next.ipaExpiry)
    throw new HrError('An approved IPA requires its expiry date');
}

/**
 * Frozen copy of the person, the application and the declared dossier
 * (passport, education, certificates, contract and salary terms) at the moment
 * it is submitted to, or approved by, MOM.
 */
export async function applicationSnapshot(
  ctx: HrContext,
  person: Record<string, unknown> & { id: string },
  application: Record<string, unknown>,
  source?: string
) {
  const applicationId =
    typeof application.id === 'string' ? application.id : null;
  const [records, documents] = await Promise.all([
    db()
      .select()
      .from(hrRecord)
      .where(
        and(
          eq(hrRecord.companyId, ctx.companyId),
          eq(hrRecord.personId, person.id)
        )
      ),
    db()
      .select({
        id: hrDocument.id,
        sha256: hrDocument.sha256,
        filename: hrDocument.filename,
        kind: hrDocument.kind,
        applicationId: hrDocument.applicationId,
      })
      .from(hrDocument)
      .where(
        and(
          eq(hrDocument.companyId, ctx.companyId),
          eq(hrDocument.personId, person.id)
        )
      ),
  ]);
  const own = (r: { applicationId: string | null }) =>
    !r.applicationId || r.applicationId === applicationId;
  return JSON.stringify({
    person,
    application,
    ...(source ? { source } : {}),
    records: records.filter(
      (r: any) =>
        [
          'passport',
          'education',
          'certificate',
          'contract',
          'salary_terms',
        ].includes(r.kind) && own(r)
    ),
    documents: documents.filter(
      (d: any) =>
        [
          'passport',
          'education',
          'ipa_worker',
          'ipa_employer',
          'ipa_unknown',
          'ipa',
          'certificate',
          'contract',
        ].includes(d.kind) && own(d)
    ),
    capturedAt: now(),
    capturedBy: ctx.userId,
  });
}
