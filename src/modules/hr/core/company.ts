import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import { assertCentralTenantEntry } from '@/core/tenant-domains/scope';
import { hrAttendanceFacePolicy } from '@/config/db/hr-attendance-schema';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrCompanyLogin,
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
import { hrCompanyCreationRequest } from '@/config/db/hr-tenant-templates-schema';
import { user } from '@/config/db/schema';
import {
  canGrantRole,
  HR_ROLES,
  permissionsForRole,
  type HrRole,
} from '@/config/hr/permissions';
import { tenantTemplate } from '@/config/hr/tenant-templates';
import {
  APPLICATION_STATUSES,
  RECORD_KINDS,
  type HrContext,
  type HrWorkspace,
} from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  initialTemplateSteps,
  templatePayloadHash,
} from '../tenant-templates/persistence';
import { auditLogValues } from './audit';
import { HrError, now } from './context';
import { publicCompanyCodeSchema } from './employee-login';
import { required, text } from './schemas';

export async function createCompany(
  userId: string,
  data: unknown,
  opts: { provisionedBy?: string } = {}
) {
  assertCentralTenantEntry();
  const p = z
    .object({
      name: required(160),
      uen: text(60).default(''),
      cpfNumber: text(80).default(''),
      publicCode: z.union([z.literal(''), publicCompanyCodeSchema]).default(''),
      directoryEnabled: z.boolean().default(false),
      templateId: z.string().min(1).max(60).optional(),
      templateVersion: z.number().int().positive().optional(),
      idempotencyKey: z
        .string()
        .min(8)
        .max(100)
        .regex(/^[a-zA-Z0-9_-]+$/)
        .optional(),
    })
    .parse(data);
  if (p.directoryEnabled && !p.publicCode)
    throw new HrError(
      'A public company code is required to enable company search.'
    );
  const hasTemplate =
    p.templateId !== undefined || p.templateVersion !== undefined;
  if (hasTemplate && (!p.templateId || !p.templateVersion || !p.idempotencyKey))
    throw new HrError('Template version and request key are required.');
  const template = hasTemplate
    ? tenantTemplate(p.templateId!, p.templateVersion!)
    : undefined;
  if (hasTemplate && !template)
    throw new HrError('Unknown company template version.');
  const identity = { name: p.name, uen: p.uen, cpfNumber: p.cpfNumber };
  const payloadHash = templatePayloadHash({
    ...identity,
    publicCode: p.publicCode,
    directoryEnabled: p.directoryEnabled,
    templateId: template?.id ?? null,
    templateVersion: template?.version ?? null,
  });
  const [account] = await db()
    .select({ id: user.id, type: user.type })
    .from(user)
    .where(eq(user.id, userId));
  if (!account || account.type === 'api')
    throw new HrError('An authenticated person is required', 403);
  const replay = async () => {
    if (!p.idempotencyKey) return undefined;
    const [prior] = await db()
      .select()
      .from(hrCompanyCreationRequest)
      .where(
        and(
          eq(hrCompanyCreationRequest.userId, userId),
          eq(hrCompanyCreationRequest.requestKey, p.idempotencyKey)
        )
      );
    if (!prior) return undefined;
    if (prior.payloadHash !== payloadHash)
      throw new HrError(
        'This request key was already used for different settings.',
        409
      );
    const [member] = await db()
      .select({ id: hrMembership.id })
      .from(hrMembership)
      .where(
        and(
          eq(hrMembership.companyId, prior.companyId),
          eq(hrMembership.userId, userId),
          eq(hrMembership.active, true)
        )
      );
    if (!member) throw new HrError('Company access denied', 403);
    return { id: prior.companyId };
  };
  const prior = await replay();
  if (prior) return prior;
  const codeUsed = async () =>
    p.publicCode
      ? (
          await db()
            .select({ id: hrCompanyLogin.companyId })
            .from(hrCompanyLogin)
            .where(eq(hrCompanyLogin.publicCode, p.publicCode))
        ).length > 0
      : false;
  if (await codeUsed())
    throw new HrError('This public company code is already in use.', 409);
  const id = getUuid(),
    ownerMembershipId = getUuid(),
    t = now();
  try {
    await atomic((q) => [
      q.insert(hrCompany).values({
        id,
        ...identity,
        timezone: 'Asia/Singapore',
        currency: 'SGD',
        version: 1,
        createdAt: t,
        updatedAt: t,
      }),
      q.insert(hrMembership).values({
        id: ownerMembershipId,
        companyId: id,
        userId,
        role: 'admin',
        active: true,
        version: 1,
        createdAt: t,
        updatedAt: t,
      }),
      // New companies begin with independent review. Companies without a
      // saved policy also use the review default in facePolicySnapshot.
      q.insert(hrAttendanceFacePolicy).values({
        companyId: id,
        mode: 'review',
        version: 1,
        updatedBy: userId,
        createdAt: t,
        updatedAt: t,
      }),
      p.publicCode &&
        q.insert(hrCompanyLogin).values({
          companyId: id,
          publicCode: p.publicCode,
          enabled: p.directoryEnabled,
          version: 1,
          updatedAt: t,
        }),
      ...(template
        ? initialTemplateSteps(q, {
            companyId: id,
            userId,
            template,
            requestKey: p.idempotencyKey!,
            payloadHash: templatePayloadHash({
              templateId: template.id,
              templateVersion: template.version,
            }),
            timestamp: t,
          })
        : []),
      p.idempotencyKey &&
        q.insert(hrCompanyCreationRequest).values({
          id: getUuid(),
          userId,
          requestKey: p.idempotencyKey,
          payloadHash,
          companyId: id,
          createdAt: t,
        }),
      q.insert(hrAuditLog).values(
        auditLogValues(
          {
            userId,
            companyId: id,
            membershipId: ownerMembershipId,
            role: 'admin',
            permissions: permissionsForRole('admin'),
          },
          {
            entityType: 'company',
            entityId: id,
            action: 'company.create',
            after: {
              id,
              ...identity,
              timezone: 'Asia/Singapore',
              currency: 'SGD',
              ownerUserId: userId,
              ...(opts.provisionedBy
                ? { provisionedBy: opts.provisionedBy }
                : {}),
              faceAttendanceDefault: 'review',
              publicCode: p.publicCode,
              directoryEnabled: p.directoryEnabled,
              ...(template
                ? { templateId: template.id, templateVersion: template.version }
                : {}),
            },
            sensitivity: 'admin',
          }
        )
      ),
    ]);
  } catch (error) {
    const concurrent = await replay();
    if (concurrent) return concurrent;
    if (await codeUsed())
      throw new HrError('This public company code is already in use.', 409);
    throw error;
  }
  return { id };
}

export async function scopedCompany(ctx: HrContext) {
  const [c] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (!c) throw new HrError('Company not found', 404);
  return c;
}
