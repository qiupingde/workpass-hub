import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployment,
  hrMembership,
  hrPerson,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { user } from '@/config/db/schema';
import {
  canGrantRole,
  HR_ROLES,
  permissionsForRole,
  type HrRole,
} from '@/config/hr/permissions';
import {
  APPLICATION_STATUSES,
  RECORD_KINDS,
  type HrContext,
  type HrWorkspace,
} from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  applicationSnapshot,
  assertApplicationDates,
  assertIpaExpiry,
  assertNotFuture,
  STAGE_DATE,
} from './application-lifecycle';
import { auditEvent, auditLogValues } from './audit';
import { scopedCompany } from './company';
import {
  assertPermission,
  HrError,
  now,
  permissionGuard,
  requireApplication,
  requireMember,
  requirePerson,
  requireSite,
  scoped,
  singaporeToday,
} from './context';
import {
  expectedVersion,
  relationships,
  save,
  unchanged,
  versionGuard,
} from './persistence';
import {
  applicationSchema,
  assignmentSchema,
  day,
  employmentSchema,
  optionalDay,
  personSchema,
  recordSchema,
  required,
  siteSchema,
  taskSchema,
  text,
} from './schemas';
import { isAllowedApplicationTransition } from './transitions';

export async function applicationsCommands(
  ctx: HrContext,
  action: string,
  input: unknown
) {
  const data = z.record(z.string(), z.unknown()).parse(input);
  const id = typeof data.id === 'string' ? data.id : null;
  const reason =
    typeof (data.changeReason ?? data.reason) === 'string'
      ? text(4000).parse(data.changeReason ?? data.reason)
      : '';
  const persist = (
    table: any,
    p: any,
    old: any,
    event: any,
    extra?: (q: any, id: string) => AtomicStep[]
  ) => save(ctx, table, p, old, event, extra, { action, reason });
  const eventDate =
    typeof data.occurredOn === 'string'
      ? day.parse(data.occurredOn)
      : singaporeToday();
  if (action === 'application.save') {
    assertPermission(ctx, 'application.write');
    const old = id ? await scoped(ctx, hrApplication, id) : null;
    expectedVersion(data, old);
    const p = applicationSchema.parse({ ...old, ...data });
    await relationships(ctx, p);
    await requireMember(ctx, p.assigneeUserId, ['admin', 'hr', 'caseworker']);
    unchanged(old, p, ['personId']);
    // Every IPA validity change after approval, including the first date on a
    // case approved without one, goes through extendIpa and keeps its history.
    if (
      old &&
      p.ipaExpiry !== old.ipaExpiry &&
      ['ipa_approved', 'preparing'].includes(old.status)
    )
      throw new HrError('Use IPA extension to preserve its history');
    if (old && data.status !== undefined && data.status !== old.status)
      throw new HrError('Use the application transition action');
    const status =
      old?.status ??
      z.enum(['draft', 'ipa_approved']).parse(data.status ?? 'draft');
    if (status === 'ipa_approved' && !old && p.origin !== 'ipa')
      throw new HrError('IPA-first applications must have IPA origin');
    if (!old) assertIpaExpiry({ ...p, status });
    assertApplicationDates({ ...p, status }, old);
    const importedSnapshot =
      !old && status === 'ipa_approved'
        ? await applicationSnapshot(
            ctx,
            await requirePerson(ctx, p.personId),
            { ...p, status },
            'ipa_import_review'
          )
        : null;
    return persist(
      hrApplication,
      {
        ...p,
        status,
        snapshotJson: old?.snapshotJson ?? importedSnapshot,
        createdBy: old?.createdBy ?? ctx.userId,
      },
      old,
      {
        personId: p.personId,
        category: 'application',
        eventType: old
          ? 'application_updated'
          : status === 'ipa_approved'
            ? 'ipa_imported'
            : 'application_created',
        title: old
          ? 'Application details updated'
          : status === 'ipa_approved'
            ? 'IPA-first application created'
            : 'Application opened',
        occurredOn: eventDate,
        sourceType: 'application',
        sensitivity: 'application',
      },
      (q, newId) =>
        importedSnapshot
          ? [
              q.insert(hrApplicationSnapshot).values({
                id: getUuid(),
                companyId: ctx.companyId,
                applicationId: newId,
                personId: p.personId,
                snapshotJson: importedSnapshot,
                createdBy: ctx.userId,
                createdAt: now(),
              }),
            ]
          : []
    );
  }
  if (action === 'application.transition') {
    assertPermission(ctx, 'application.write');
    const p = z
      .object({
        id: required(),
        version: z.number().int().positive(),
        status: z.enum(APPLICATION_STATUSES),
        reason: text(2000).optional(),
        ipaExpiry: optionalDay.optional(),
        permitExpiry: optionalDay.optional(),
      })
      .parse(data);
    const old = await requireApplication(ctx, p.id);
    expectedVersion(p, old);
    if (!isAllowedApplicationTransition(old.status, p.status))
      throw new HrError('This application transition is not allowed');
    if (['rejected', 'withdrawn', 'closed'].includes(p.status) && !p.reason)
      throw new HrError('A reason is required');
    assertNotFuture(eventDate);
    if (
      p.status === 'ipa_approved' &&
      old.ipaExpiry &&
      p.ipaExpiry &&
      p.ipaExpiry !== old.ipaExpiry
    )
      throw new HrError('Use IPA extension to preserve its history');
    // A stage date already entered (e.g. the MOM date of application typed in
    // before the stage was recorded) is the business fact; the transition date
    // only fills it in when it is still empty.
    const stage = STAGE_DATE[p.status];
    const stageDate = stage ? (old[stage] ?? eventDate) : null;
    const changes = {
      status: p.status,
      submittedOn: old.submittedOn,
      issuedOn: old.issuedOn,
      cardReceivedOn: old.cardReceivedOn,
      ipaExpiry:
        p.status === 'ipa_approved'
          ? (old.ipaExpiry ?? p.ipaExpiry ?? null)
          : old.ipaExpiry,
      permitExpiry: ['issued', 'card_received'].includes(p.status)
        ? (p.permitExpiry ?? old.permitExpiry)
        : old.permitExpiry,
      ...(stage ? { [stage]: stageDate } : {}),
    };
    assertIpaExpiry(changes);
    assertApplicationDates(changes, old);
    const person = await requirePerson(ctx, old.personId);
    // Declared terms are frozen the first time the case reaches MOM: on
    // submission, or on approval for a case recorded straight as IPA-approved.
    const snapshot =
      ['submitted', 'ipa_approved'].includes(p.status) && !old.snapshotJson
        ? await applicationSnapshot(ctx, person, { ...old, ...changes })
        : null;
    const eventType =
      p.status === 'issued' && old.type === 'renewal'
        ? 'wp_renewed'
        : `application_${p.status}`;
    return persist(
      hrApplication,
      { ...changes, snapshotJson: snapshot ?? old.snapshotJson },
      old,
      {
        personId: old.personId,
        category: 'application',
        eventType,
        title: `Application: ${old.status} → ${p.status}`,
        occurredOn: stageDate ?? eventDate,
        sourceType: 'application',
        sensitivity: 'application',
        details: { from: old.status, to: p.status, reason: p.reason ?? '' },
      },
      (q) =>
        snapshot
          ? [
              q.insert(hrApplicationSnapshot).values({
                id: getUuid(),
                companyId: ctx.companyId,
                applicationId: old.id,
                personId: old.personId,
                snapshotJson: snapshot,
                createdBy: ctx.userId,
                createdAt: now(),
              }),
            ]
          : []
    );
  }
  if (action === 'application.extendIpa') {
    assertPermission(ctx, 'application.write');
    const p = z
      .object({
        id: required(),
        version: z.number().int().positive(),
        ipaExpiry: day,
        reference: required(),
        reason: required(2000),
      })
      .parse(data);
    const old = await requireApplication(ctx, p.id);
    expectedVersion(p, old);
    assertNotFuture(eventDate);
    if (!['ipa_approved', 'preparing'].includes(old.status))
      throw new HrError(
        'IPA extension is only available before permit issuance'
      );
    if (old.ipaExpiry && p.ipaExpiry <= old.ipaExpiry)
      throw new HrError('The extended IPA expiry must be later');
    return persist(hrApplication, { ipaExpiry: p.ipaExpiry }, old, {
      personId: old.personId,
      category: 'application',
      eventType: 'ipa_extended',
      title: 'IPA validity extended',
      occurredOn: eventDate,
      sourceType: 'application',
      sensitivity: 'application',
      details: {
        previousExpiry: old.ipaExpiry,
        ipaExpiry: p.ipaExpiry,
        reference: p.reference,
        reason: p.reason,
      },
    });
  }
  throw new HrError('Unknown HR command');
}
