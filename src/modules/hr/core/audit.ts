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

import { now } from './context';
import { day } from './schemas';

export function auditEvent(
  ctx: HrContext,
  input: {
    personId: string;
    category: string;
    eventType: string;
    title: string;
    occurredOn: string;
    sourceType: string;
    sourceId: string;
    details?: unknown;
    sensitivity?: string;
  }
) {
  return {
    id: getUuid(),
    companyId: ctx.companyId,
    personId: input.personId,
    category: input.category,
    eventType: input.eventType,
    title: input.title,
    occurredOn: day.parse(input.occurredOn),
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    detailsJson: JSON.stringify(input.details ?? {}),
    sensitivity:
      input.sensitivity ??
      (input.category === 'finance'
        ? 'finance'
        : input.category === 'time'
          ? 'time'
          : 'person'),
    actorUserId: ctx.userId,
    createdAt: now(),
  };
}

export function auditLogValues(
  ctx: HrContext,
  input: {
    personId?: string | null;
    entityType: string;
    entityId: string;
    action: string;
    before?: unknown;
    after?: unknown;
    reason?: string;
    sensitivity?: string;
  }
) {
  return {
    id: getUuid(),
    companyId: ctx.companyId,
    personId: input.personId ?? null,
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    actorUserId: ctx.userId,
    recordedAt: now(),
    beforeJson:
      input.before === undefined || input.before === null
        ? null
        : JSON.stringify(input.before),
    afterJson:
      input.after === undefined || input.after === null
        ? null
        : JSON.stringify(input.after),
    reason: input.reason ?? '',
    sensitivity: input.sensitivity ?? 'person',
  };
}
