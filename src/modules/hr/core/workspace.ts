import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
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
import { safeBankAuditJson } from '@/lib/hr-bank-audit-display';

import { scopedCompany } from './company';
import { getCompanies, scoped, singaporeToday } from './context';
import { personScope, visiblePersonRow } from './lists';
import { day } from './schemas';

/** Hard cap on the company-wide workspace timeline; older events are read per person. */
export const WORKSPACE_TIMELINE_LIMIT = 500;

export const sensitiveRecord = (kind: string) =>
  kind === 'salary_terms'
    ? 'application.read'
    : kind === 'medical'
      ? 'medical.read'
      : kind === 'salary_change'
        ? 'finance.read'
        : 'record.read';

export async function getWorkspace(
  ctx: HrContext,
  options: {
    timeline?: 'all' | 'recent' | 'none';
    audit?: boolean;
    personId?: string;
    rosterDate?: string;
  } = {}
): Promise<HrWorkspace> {
  const can = (p: string) => ctx.permissions.includes(p);
  const rosterDate = day.parse(options.rosterDate ?? singaporeToday());
  const all = (table: any) =>
    db().select().from(table).where(eq(table.companyId, ctx.companyId));
  // Sensitive kinds are excluded in the query, not after loading the whole company.
  const hiddenRecordKinds = ['salary_terms', 'medical', 'salary_change'].filter(
    (kind) => !can(sensitiveRecord(kind))
  );
  const financeDocumentKinds = [
    'payroll',
    'payment',
    'advance',
    'bank',
    'payment_receipt',
  ];
  const documentScope = and(
    can('finance.read')
      ? can('documents.read')
        ? undefined
        : eq(hrDocument.kind, 'payment_receipt')
      : and(
          notInArray(hrDocument.kind, financeDocumentKinds),
          can('documents.read') ? undefined : sql`0`
        ),
    can('medical.read')
      ? undefined
      : notInArray(hrDocument.kind, ['medical', 'mc'])
  );
  const [
    company,
    companies,
    membership,
    people,
    applications,
    tasks,
    sites,
    assignments,
    employments,
    records,
    documents,
    timeline,
    members,
    auditRows,
    tags,
    personTags,
    onboardingDrafts,
  ] = await Promise.all([
    scopedCompany(ctx),
    getCompanies(ctx.userId),
    scoped(ctx, hrMembership, ctx.membershipId),
    can('person.read') || (ctx.role === 'employee' && ctx.personId)
      ? db()
          .select()
          .from(hrPerson)
          .where(
            and(
              eq(hrPerson.companyId, ctx.companyId),
              personScope(ctx, rosterDate)
            )
          )
      : [],
    can('application.read') ? all(hrApplication) : [],
    can('application.read') ? all(hrTask) : [],
    can('site.read')
      ? db()
          .select()
          .from(hrSite)
          .where(
            and(
              eq(hrSite.companyId, ctx.companyId),
              ctx.role === 'foreman'
                ? sql`exists (select 1 from ${hrAssignment} where ${hrAssignment.companyId} = ${ctx.companyId} and ${hrAssignment.siteId} = ${hrSite.id} and ${hrAssignment.foremanUserId} = ${ctx.userId} and ${hrAssignment.startOn} <= ${rosterDate} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${rosterDate}))`
                : undefined
            )
          )
      : [],
    can('site.read')
      ? db()
          .select()
          .from(hrAssignment)
          .where(
            and(
              eq(hrAssignment.companyId, ctx.companyId),
              ctx.role === 'foreman'
                ? and(
                    eq(hrAssignment.foremanUserId, ctx.userId),
                    // Keep the selected day's roster inside this foreman's assignments.
                    sql`${hrAssignment.startOn} <= ${rosterDate} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${rosterDate})`
                  )
                : undefined
            )
          )
      : [],
    can('employment.read') ? all(hrEmployment) : [],
    can('record.read')
      ? db()
          .select()
          .from(hrRecord)
          .where(
            and(
              eq(hrRecord.companyId, ctx.companyId),
              hiddenRecordKinds.length
                ? notInArray(hrRecord.kind, hiddenRecordKinds)
                : undefined
            )
          )
      : [],
    can('documents.read') || can('finance.read')
      ? db()
          .select()
          .from(hrDocument)
          .where(and(eq(hrDocument.companyId, ctx.companyId), documentScope))
      : [],
    can('timeline.read') && options.timeline !== 'none'
      ? db()
          .select()
          .from(hrTimeline)
          .where(
            and(
              eq(hrTimeline.companyId, ctx.companyId),
              options.personId
                ? eq(hrTimeline.personId, options.personId)
                : undefined
            )
          )
          .orderBy(desc(hrTimeline.occurredOn), desc(hrTimeline.createdAt))
          .limit(options.timeline === 'recent' ? 6 : WORKSPACE_TIMELINE_LIMIT)
      : [],
    can('member.read')
      ? db()
          .select({
            id: hrMembership.id,
            companyId: hrMembership.companyId,
            userId: hrMembership.userId,
            personId: hrMembership.personId,
            role: hrMembership.role,
            active: hrMembership.active,
            version: hrMembership.version,
            createdAt: hrMembership.createdAt,
            updatedAt: hrMembership.updatedAt,
            name: user.name,
            email: user.email,
          })
          .from(hrMembership)
          .innerJoin(user, eq(hrMembership.userId, user.id))
          .where(eq(hrMembership.companyId, ctx.companyId))
      : [],
    can('audit.read') && options.audit !== false
      ? db()
          .select({ log: hrAuditLog, actorName: user.name })
          .from(hrAuditLog)
          .leftJoin(user, eq(hrAuditLog.actorUserId, user.id))
          .where(
            and(
              eq(hrAuditLog.companyId, ctx.companyId),
              options.personId
                ? eq(hrAuditLog.personId, options.personId)
                : undefined
            )
          )
          .orderBy(desc(hrAuditLog.recordedAt))
      : [],
    can('tag.read') ? all(hrTag) : [],
    can('tag.read')
      ? db()
          .select()
          .from(hrPersonTag)
          .where(
            and(
              eq(hrPersonTag.companyId, ctx.companyId),
              eq(hrPersonTag.active, true)
            )
          )
      : [],
    can('person.write') && can('application.write')
      ? db()
          .select({
            id: hrOnboardingDraft.id,
            version: hrOnboardingDraft.version,
            origin: hrOnboardingDraft.origin,
            step: hrOnboardingDraft.step,
            name: sql<string>`coalesce(json_extract(${hrOnboardingDraft.dataJson}, '$.person.fullName'), '')`,
            updatedAt: hrOnboardingDraft.updatedAt,
          })
          .from(hrOnboardingDraft)
          .where(
            and(
              eq(hrOnboardingDraft.companyId, ctx.companyId),
              eq(hrOnboardingDraft.status, 'draft')
            )
          )
          .orderBy(desc(hrOnboardingDraft.updatedAt))
      : [],
  ]);
  const visiblePeople = people.map((p: any) => visiblePersonRow(ctx, p));
  const timelinePermission: Record<string, string> = {
    person: 'person.read',
    application: 'application.read',
    document: 'documents.read',
    documents: 'documents.read',
    medical: 'medical.read',
    finance: 'finance.read',
    time: 'time.read',
    leave: 'leave.manage',
    schedule: 'schedule.manage',
    work_limit: 'work_limits.manage',
    work_quantity: 'work_quantities.manage',
    holiday: 'holiday.manage',
    attendance: 'attendance.manage',
    admin: 'member.write',
    tag: 'tag.read',
  };
  return {
    capabilities: { payslipLocale: true, homeRegion: true },
    company,
    companies,
    membership,
    tags,
    personTags,
    onboardingDrafts,
    permissions: ctx.permissions,
    members,
    people: visiblePeople,
    applications,
    tasks,
    sites,
    assignments,
    employments,
    records,
    documents: documents.map(({ storageKey, ...d }: any) => d),
    auditLogs: auditRows
      .filter(
        (r: any) =>
          can(
            ['leave', 'leaveManagement'].includes(r.log.entityType)
              ? 'leave.manage'
              : (timelinePermission[r.log.sensitivity] ?? 'application.read')
          ) && !(ctx.role === 'finance' && r.log.sensitivity === 'person')
      )
      .map((r: any) => ({
        ...r.log,
        ...(r.log.entityType === 'bankExport'
          ? {
              beforeJson: safeBankAuditJson(r.log.beforeJson),
              afterJson: safeBankAuditJson(r.log.afterJson),
            }
          : {}),
        actorName: r.actorName ?? r.log.actorUserId,
      })),
    timeline: timeline.filter(
      (e: any) =>
        can(
          e.sourceType === 'leave'
            ? 'leave.manage'
            : (timelinePermission[e.sensitivity] ?? 'application.read')
        ) && !(ctx.role === 'finance' && e.sensitivity === 'person')
    ),
  };
}
