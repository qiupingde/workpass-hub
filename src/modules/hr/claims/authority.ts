import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import {
  claimAttachment,
  claimRequest,
  claimUpload,
} from '@/config/db/hr-claim-schema';
import {
  hrAssignment,
  hrCompany,
  hrEmployment,
  hrMembership,
  hrPerson,
} from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, permissionGuard } from '../core';
import { claimTenantClock } from './clock';
import {
  ClaimError,
  type Actor,
  type Authority,
  type ClaimPermission,
} from './types';

/** Maps every candidate port to server-derived membership, never client permissions. */
export function claimAuthority(context: HrContext): Authority {
  async function caller(actor: Actor) {
    if (
      actor.companyId !== context.companyId ||
      actor.userId !== context.userId
    )
      throw new ClaimError('PERMISSION_DENIED', 403);
    await assertCurrentContext(context);
  }
  async function authorize(
    actor: Actor,
    permission: ClaimPermission,
    personId?: string
  ) {
    await caller(actor);
    const own = !!context.personId && context.personId === personId;
    const isManager = ['admin', 'hr'].includes(context.role);
    const isForeman = context.role === 'foreman';
    const canApprove = context.permissions.includes('leave.approve');
    const permitted =
      permission === 'claim.submit'
        ? !!context.personId &&
          context.permissions.includes('self.read') &&
          (!personId || own)
        : permission === 'claim.policy.manage'
          ? isManager && context.permissions.includes('leave.manage')
          : permission === 'claim.proxy'
            ? isManager && context.permissions.includes('person.write')
            : permission === 'claim.review'
              ? (isManager || isForeman) && canApprove
              : permission === 'claim.read'
                ? ((isManager || isForeman) && canApprove) ||
                  (context.role === 'finance' &&
                    context.permissions.includes('finance.read'))
                : context.role === 'finance' &&
                  context.permissions.includes('payment.write');
    if (!permitted) throw new ClaimError('PERMISSION_DENIED', 403);
    const guards = [permissionGuard(context)];
    if (
      isForeman &&
      personId &&
      ['claim.read', 'claim.review'].includes(permission)
    ) {
      const tenantClock = await claimTenantClock(context.companyId);
      const today = tenantClock.today;
      guards.push(tenantClock.guard);
      const condition = sql`exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${context.companyId} and ${hrAssignment.personId}=${personId} and ${hrAssignment.foremanUserId}=${context.userId} and ${hrAssignment.startOn}<=${today} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${today}))`;
      const [allowed] = await db()
        .select({ id: hrCompany.id })
        .from(hrCompany)
        .where(and(eq(hrCompany.id, context.companyId), condition))
        .limit(1);
      if (!allowed) throw new ClaimError('PERMISSION_DENIED', 403);
      guards.push(
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, context.companyId),
          require: condition,
          message: 'PERMISSION_CHANGED',
        })
      );
    }
    return {
      personId: context.personId ?? null,
      guards,
      viewerEpoch: `${context.membershipId}:${context.role}`,
    };
  }
  return {
    authorize,
    async pendingScope(actor) {
      const access = await authorize(actor, 'claim.read');
      if (context.role !== 'foreman')
        return {
          filter: sql`1`,
          guards: access.guards,
          viewerEpoch: access.viewerEpoch,
        };
      const clock = await claimTenantClock(context.companyId);
      return {
        filter: sql`exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${context.companyId} and ${hrAssignment.personId}=${claimRequest.personId} and ${hrAssignment.foremanUserId}=${context.userId} and ${hrAssignment.startOn}<=${clock.today} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${clock.today}))`,
        guards: [...access.guards, clock.guard],
        viewerEpoch: access.viewerEpoch,
      };
    },
    async subject(actor, personId) {
      await caller(actor);
      const tenantClock = await claimTenantClock(context.companyId);
      const today = tenantClock.today;
      const rows = await db()
        .select({
          person: hrPerson,
          member: hrMembership,
          employment: hrEmployment,
        })
        .from(hrPerson)
        .innerJoin(
          hrMembership,
          and(
            eq(hrMembership.companyId, context.companyId),
            eq(hrMembership.personId, hrPerson.id),
            eq(hrMembership.active, true)
          )
        )
        .innerJoin(
          hrEmployment,
          and(
            eq(hrEmployment.companyId, context.companyId),
            eq(hrEmployment.personId, hrPerson.id),
            eq(hrEmployment.status, 'active'),
            sql`${hrEmployment.startOn}<=${today}`,
            sql`(${hrEmployment.endOn} is null or ${hrEmployment.endOn}>=${today})`
          )
        )
        .where(
          and(
            eq(hrPerson.companyId, context.companyId),
            eq(hrPerson.id, personId),
            eq(hrPerson.status, 'active')
          )
        )
        .limit(2);
      if (rows.length !== 1) throw new ClaimError('SUBJECT_NOT_ELIGIBLE', 403);
      const row = rows[0]!;
      const condition = sql`exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${context.companyId} and ${hrPerson.id}=${row.person.id} and ${hrPerson.version}=${row.person.version} and ${hrPerson.status}='active') and exists(select 1 from ${hrMembership} where ${hrMembership.id}=${row.member.id} and ${hrMembership.companyId}=${context.companyId} and ${hrMembership.personId}=${personId} and ${hrMembership.userId}=${row.member.userId} and ${hrMembership.version}=${row.member.version} and ${hrMembership.active}=1) and exists(select 1 from ${hrEmployment} where ${hrEmployment.id}=${row.employment.id} and ${hrEmployment.companyId}=${context.companyId} and ${hrEmployment.version}=${row.employment.version} and ${hrEmployment.status}='active')`;
      return {
        userId: row.member.userId,
        eligibleFrom: row.employment.startOn,
        eligibleTo: row.employment.endOn,
        guards: [
          tenantClock.guard,
          guard({
            table: hrCompany,
            column: 'name',
            where: eq(hrCompany.id, context.companyId),
            require: condition,
            message: 'SUBJECT_CHANGED',
          }),
        ],
      };
    },
    async configurationText() {
      throw new ClaimError('REVIEWED_TRANSLATION_UNAVAILABLE', 503);
    },
    async attachment(actor, token, requestId) {
      await caller(actor);
      const [upload] = await db()
        .select()
        .from(claimUpload)
        .where(
          and(
            eq(claimUpload.id, token),
            eq(claimUpload.companyId, context.companyId),
            eq(claimUpload.ownerUserId, context.userId),
            eq(claimUpload.requestId, requestId)
          )
        )
        .limit(1);
      if (!upload) throw new ClaimError('ATTACHMENT_NOT_FOUND', 404);
      const condition = sql`exists(select 1 from ${claimUpload} where ${claimUpload.id}=${upload.id} and ${claimUpload.companyId}=${context.companyId} and ${claimUpload.ownerUserId}=${context.userId} and ${claimUpload.requestId}=${requestId} and ${claimUpload.storageKey}=${upload.storageKey} and ${claimUpload.sha256}=${upload.sha256} and ${claimUpload.mimeType}=${upload.mimeType} and ${claimUpload.bytes}=${upload.bytes}) and not exists(select 1 from ${claimAttachment} where ${claimAttachment.storageKey}=${upload.storageKey})`;
      return {
        storageKey: upload.storageKey,
        sha256: upload.sha256,
        mimeType: upload.mimeType,
        bytes: upload.bytes,
        guards: [
          guard({
            table: hrCompany,
            column: 'name',
            where: eq(hrCompany.id, context.companyId),
            require: condition,
            message: 'ATTACHMENT_ALREADY_USED',
          }),
        ],
      };
    },
    async ocrSuggestion() {
      throw new ClaimError('OCR_NOT_CONNECTED', 503);
    },
    async payment() {
      throw new ClaimError('PAYMENT_SOURCE_NOT_CONNECTED', 503);
    },
  };
}
