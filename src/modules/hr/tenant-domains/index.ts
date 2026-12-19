import { randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  getTenantRequestBinding,
  runWithTenantRequestBinding,
} from '@/core/tenant-domains/scope';
import { envConfigs } from '@/config';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import {
  hrTenantDomain,
  type TenantDomainRow,
} from '@/config/db/hr-tenant-domains-schema';
import {
  DOMAIN_CHALLENGE_TTL_MS,
  DOMAIN_LIMIT_PER_COMPANY,
  DOMAIN_OWNERSHIP_TTL_MS,
  DOMAIN_VERIFY_RETRY_MS,
  normalizeTenantHostname,
  TENANT_DOMAIN_PERMISSION,
  type DomainAudit,
  type TenantDomain,
} from '@/config/hr/tenant-domains';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues } from '../core/audit';
import {
  assertCurrentContext,
  assertPermission,
  HrError,
  permissionGuard,
} from '../core/context';
import { resolveDomainTxt } from './dns';

const commandSchema = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('add'), hostname: z.string().min(1).max(1024) })
    .strict(),
  z
    .object({
      action: z.enum(['rotate', 'verify', 'enable', 'disable', 'remove']),
      id: z.string().min(1).max(100),
      version: z.number().int().positive(),
    })
    .strict(),
]);

function publicRow(row: TenantDomainRow): TenantDomain {
  return {
    id: row.id,
    companyId: row.companyId,
    hostname: row.hostname,
    status: row.status as TenantDomain['status'],
    version: row.version,
    verificationRecord: {
      type: 'TXT',
      name: `_workpass-challenge.${row.hostname}`,
      value: row.challenge,
      expiresAt: row.challengeExpiresAt,
    },
    verifiedAt: row.verifiedAt,
    verificationExpiresAt: row.verificationExpiresAt,
    lastCheckedAt: row.lastCheckedAt,
    lastVerificationError: row.lastVerificationError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// Verification values belong in the administrator view, never in the audit log.
function auditSnapshot(row: TenantDomainRow) {
  const { challenge: _challenge, ...safe } = row;
  return safe;
}
function audit(
  ctx: HrContext,
  action: string,
  before: TenantDomainRow | null,
  after: TenantDomainRow | null,
  reason = ''
) {
  return auditLogValues(ctx, {
    entityType: 'tenant_domain',
    entityId: (after ?? before)!.id,
    action: `company.domain.${action}`,
    before: before ? auditSnapshot(before) : null,
    after: after ? auditSnapshot(after) : null,
    reason,
    sensitivity: 'admin',
  });
}
function stateGuard(ctx: HrContext, old: TenantDomainRow) {
  // Anchor to the company: deletion of the domain during DNS lookup must fail too.
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists (select 1 from ${hrTenantDomain} where ${hrTenantDomain.id} = ${old.id} and ${hrTenantDomain.companyId} = ${ctx.companyId} and ${hrTenantDomain.version} = ${old.version} and ${hrTenantDomain.deletedAt} is null)`,
    message: 'Domain settings changed. Reload and try again.',
  });
}

/** Rotation refreshes proof, never the original unverified reservation deadline.
 * Keep prior verified ownership even after rotation or a failed recheck clears
 * the current proof columns. Malformed audit data fails closed for reclamation.
 */
function expiredUnverifiedReservation(time: number) {
  return sql`${hrTenantDomain.deletedAt} is null
    and ${hrTenantDomain.status} in ('pending','disabled')
    and ${hrTenantDomain.createdAt} <= ${time - DOMAIN_CHALLENGE_TTL_MS}
    and ${hrTenantDomain.verifiedAt} is null
    and ${hrTenantDomain.verificationExpiresAt} is null
    and not exists (
      select 1 from ${hrAuditLog}
      where ${hrAuditLog.companyId} = ${hrTenantDomain.companyId}
        and ${hrAuditLog.entityType} = 'tenant_domain'
        and ${hrAuditLog.entityId} = ${hrTenantDomain.id}
        and (
          ${hrAuditLog.action} = 'company.domain.verify.succeeded'
          or (${hrAuditLog.beforeJson} is not null and not json_valid(${hrAuditLog.beforeJson}))
          or (${hrAuditLog.afterJson} is not null and not json_valid(${hrAuditLog.afterJson}))
          or json_extract(case when json_valid(${hrAuditLog.beforeJson}) then ${hrAuditLog.beforeJson} else '{}' end, '$.verifiedAt') is not null
          or json_extract(case when json_valid(${hrAuditLog.afterJson}) then ${hrAuditLog.afterJson} else '{}' end, '$.verifiedAt') is not null
        )
    )`;
}
async function currentManager(ctx: HrContext) {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, TENANT_DOMAIN_PERMISSION);
  return fresh;
}
async function getOwned(
  ctx: HrContext,
  id: string,
  version: number
): Promise<TenantDomainRow> {
  const [row] = await db()
    .select()
    .from(hrTenantDomain)
    .where(
      and(
        eq(hrTenantDomain.companyId, ctx.companyId),
        eq(hrTenantDomain.id, id),
        isNull(hrTenantDomain.deletedAt)
      )
    );
  if (!row) throw new HrError('Domain was not found in this company.', 404);
  if (row.version !== version)
    throw new HrError('Domain settings changed. Reload and try again.', 409);
  return row;
}
function reservedHostname(hostname: string) {
  const entries = [
    envConfigs.app_url,
    envConfigs.auth_url,
    ...(process.env.AUTH_TRUSTED_ORIGINS ?? '').split(','),
    ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? '').split(','),
  ];
  return entries.some((entry) => {
    try {
      return (
        new URL(entry.trim()).hostname.toLowerCase().replace(/\.$/, '') ===
        hostname
      );
    } catch {
      return false;
    }
  });
}
function challenge() {
  return `workpass-domain-verification=${randomBytes(32).toString('hex')}`;
}
function isUniqueViolation(error: unknown) {
  let value: any = error;
  for (let count = 0; value && count < 5; count++, value = value.cause)
    if (
      /unique constraint|duplicate entry|duplicate key/i.test(
        String(value.message)
      )
    )
      return true;
  return false;
}

/** Dependencies are injectable for isolated tests; runtime always uses the fixed resolver. */
export function createTenantDomainService(
  deps: {
    now?: () => number;
    resolveTxt?: (recordName: string) => Promise<string[]>;
  } = {}
) {
  const now = deps.now ?? Date.now;
  const resolveTxt = deps.resolveTxt ?? resolveDomainTxt;

  async function save(
    ctx: HrContext,
    old: TenantDomainRow,
    next: TenantDomainRow,
    action: string,
    reason = ''
  ) {
    const fresh = await currentManager(ctx);
    await atomic((q) => [
      permissionGuard(fresh),
      stateGuard(fresh, old),
      q
        .update(hrTenantDomain)
        .set(next)
        .where(
          and(
            eq(hrTenantDomain.id, old.id),
            eq(hrTenantDomain.companyId, fresh.companyId)
          )
        ),
      q.insert(hrAuditLog).values(audit(fresh, action, old, next, reason)),
    ]);
    return next;
  }

  async function listTenantDomains(
    ctx: HrContext
  ): Promise<{ items: TenantDomain[]; audit: DomainAudit[] }> {
    const fresh = await currentManager(ctx);
    const rows: TenantDomainRow[] = await db()
      .select()
      .from(hrTenantDomain)
      .where(
        and(
          eq(hrTenantDomain.companyId, fresh.companyId),
          isNull(hrTenantDomain.deletedAt)
        )
      )
      .orderBy(desc(hrTenantDomain.createdAt));
    const logs = await db()
      .select()
      .from(hrAuditLog)
      .where(
        and(
          eq(hrAuditLog.companyId, fresh.companyId),
          eq(hrAuditLog.entityType, 'tenant_domain')
        )
      )
      .orderBy(desc(hrAuditLog.recordedAt))
      .limit(100);
    return {
      items: rows.map(publicRow),
      audit: logs.map((row: typeof hrAuditLog.$inferSelect) => ({
        id: row.id,
        hostname: String(
          JSON.parse(row.afterJson || row.beforeJson || '{}').hostname ?? ''
        ),
        action: row.action,
        actorUserId: row.actorUserId,
        recordedAt: row.recordedAt,
        reason: row.reason,
      })),
    };
  }

  async function tenantDomainCommand(
    ctx: HrContext,
    input: unknown
  ): Promise<TenantDomain | { removed: true; id: string }> {
    const fresh = await currentManager(ctx);
    const p = commandSchema.parse(input);
    const t = now();
    if (p.action === 'add') {
      let hostname: string;
      try {
        hostname = normalizeTenantHostname(p.hostname);
      } catch (error) {
        throw new HrError((error as Error).message);
      }
      if (reservedHostname(hostname))
        throw new HrError(
          'This hostname is reserved for the central application.',
          409
        );
      const next: TenantDomainRow = {
        id: getUuid(),
        companyId: fresh.companyId,
        hostname,
        status: 'pending',
        challenge: challenge(),
        challengeExpiresAt: t + DOMAIN_CHALLENGE_TTL_MS,
        verifiedAt: null,
        verificationExpiresAt: null,
        lastCheckedAt: null,
        lastVerificationError: null,
        version: 1,
        createdBy: fresh.userId,
        createdAt: t,
        updatedAt: t,
        deletedAt: null,
      };
      const [expired] = await db()
        .select()
        .from(hrTenantDomain)
        .where(
          and(
            eq(hrTenantDomain.hostname, hostname),
            expiredUnverifiedReservation(t)
          )
        );
      const retired: TenantDomainRow | undefined = expired
        ? {
            ...expired,
            status: 'disabled',
            deletedAt: t,
            challenge: '',
            challengeExpiresAt: t,
            version: expired.version + 1,
            updatedAt: t,
          }
        : undefined;
      try {
        await atomic((q) => [
          permissionGuard(fresh),
          expired &&
            guard({
              table: hrCompany,
              column: 'id',
              where: eq(hrCompany.id, fresh.companyId),
              require: sql`exists (select 1 from ${hrTenantDomain} where ${hrTenantDomain.id} = ${expired.id} and ${hrTenantDomain.companyId} = ${expired.companyId} and ${hrTenantDomain.version} = ${expired.version} and ${expiredUnverifiedReservation(t)})`,
              message: 'Domain settings changed. Reload and try again.',
            }),
          expired &&
            q
              .update(hrTenantDomain)
              .set(retired!)
              .where(eq(hrTenantDomain.id, expired.id)),
          expired &&
            q
              .insert(hrAuditLog)
              .values(
                audit(
                  { ...fresh, companyId: expired.companyId, userId: 'system' },
                  'remove',
                  expired,
                  retired!,
                  'challenge_expired'
                )
              ),
          guard({
            table: hrCompany,
            column: 'id',
            where: eq(hrCompany.id, fresh.companyId),
            require: sql`(select count(*) from ${hrTenantDomain} where ${hrTenantDomain.companyId} = ${fresh.companyId} and ${hrTenantDomain.deletedAt} is null) < ${DOMAIN_LIMIT_PER_COMPANY}`,
            message: 'This company has reached its domain limit.',
          }),
          q.insert(hrTenantDomain).values(next),
          q.insert(hrAuditLog).values(audit(fresh, 'add', null, next)),
        ]);
      } catch (error) {
        if (isUniqueViolation(error))
          throw new HrError('This hostname is already registered.', 409);
        throw error;
      }
      return publicRow(next);
    }

    const old = await getOwned(fresh, p.id, p.version);
    if (p.action === 'remove') {
      const removed: TenantDomainRow = {
        ...old,
        status: 'disabled',
        deletedAt: t,
        challenge: '',
        challengeExpiresAt: t,
        verifiedAt: null,
        verificationExpiresAt: null,
        version: old.version + 1,
        updatedAt: t,
      };
      await atomic((q) => [
        permissionGuard(fresh),
        stateGuard(fresh, old),
        q
          .update(hrTenantDomain)
          .set(removed)
          .where(
            and(
              eq(hrTenantDomain.id, old.id),
              eq(hrTenantDomain.companyId, fresh.companyId)
            )
          ),
        q.insert(hrAuditLog).values(audit(fresh, 'remove', old, removed)),
      ]);
      return { removed: true, id: old.id };
    }
    const next = { ...old, version: old.version + 1, updatedAt: t };
    if (p.action === 'rotate') {
      Object.assign(next, {
        status: 'pending',
        challenge: challenge(),
        challengeExpiresAt: t + DOMAIN_CHALLENGE_TTL_MS,
        verifiedAt: null,
        verificationExpiresAt: null,
        lastVerificationError: null,
        lastCheckedAt: null,
      });
    } else if (p.action === 'enable') {
      if (
        !old.verifiedAt ||
        !old.verificationExpiresAt ||
        old.verificationExpiresAt <= t
      )
        throw new HrError(
          'Verify domain ownership before enabling this domain.',
          409
        );
      next.status = 'enabled';
    } else if (p.action === 'disable') {
      next.status = 'disabled';
    } else if (p.action === 'verify') {
      if (old.challengeExpiresAt <= t)
        throw new HrError(
          'The verification record has expired. Generate a new record.',
          409
        );
      if (
        old.lastCheckedAt !== null &&
        old.lastCheckedAt + DOMAIN_VERIFY_RETRY_MS > t
      )
        throw new HrError('Wait 30 seconds before checking DNS again.', 429);
      // Claim before doing DNS I/O: retries and parallel checks cannot amplify traffic.
      next.lastCheckedAt = t;
      next.lastVerificationError = null;
      const claim = await save(fresh, old, next, 'verify.started');
      let records: string[] = [];
      let errorCode: string | null = null;
      try {
        records = await resolveTxt(`_workpass-challenge.${old.hostname}`);
      } catch {
        errorCode = 'dns_unavailable';
      }
      const finishedAt = now();
      if (finishedAt >= old.challengeExpiresAt) errorCode = 'challenge_expired';
      const matched = !errorCode && records.includes(old.challenge);
      if (!matched && !errorCode) errorCode = 'dns_record_missing';
      const finished: TenantDomainRow = {
        ...claim,
        version: claim.version + 1,
        updatedAt: finishedAt,
        lastVerificationError: errorCode,
      };
      if (matched) {
        finished.verifiedAt = finishedAt;
        finished.verificationExpiresAt = finishedAt + DOMAIN_OWNERSHIP_TTL_MS;
        // A proven record stays usable for renewal for as long as the ownership
        // it proved. Admins re-check the same TXT value before expiry and an
        // enabled domain keeps serving; only rotate or lapsed ownership asks
        // for a new record (which then needs fresh proof before it serves).
        finished.challengeExpiresAt = Math.max(
          old.challengeExpiresAt,
          finished.verificationExpiresAt
        );
        // An enabled domain may be rechecked without silently re-enabling a disabled one.
        finished.status = old.status === 'enabled' ? 'enabled' : 'verified';
      } else if (errorCode !== 'dns_unavailable') {
        finished.status = old.status === 'disabled' ? 'disabled' : 'pending';
        finished.verifiedAt = null;
        finished.verificationExpiresAt = null;
      }
      // Permission and row version are rechecked after I/O. Remove/rotate/disable wins.
      const finish = () =>
        save(
          fresh,
          claim,
          finished,
          matched ? 'verify.succeeded' : 'verify.failed',
          errorCode ?? ''
        );
      const binding = getTenantRequestBinding();
      // Rechecking the current host claimed one version itself. Preserve all
      // other binding facts and compare-and-swap that exact claim, so an
      // independent disable/rotate/remove still invalidates the pending result.
      if (
        binding?.domainId === claim.id &&
        binding.companyId === claim.companyId
      )
        await runWithTenantRequestBinding(
          { ...binding, domainVersion: claim.version },
          finish
        );
      else await finish();
      return publicRow(finished);
    }
    return publicRow(await save(fresh, old, next, p.action));
  }
  return { listTenantDomains, tenantDomainCommand };
}

const service = createTenantDomainService();
export const listTenantDomains = service.listTenantDomains;
export const tenantDomainCommand = service.tenantDomainCommand;

/** No positive cache: disable, remove and verification expiry take effect on the next request. */
export async function findActiveDomain(
  hostname: string
): Promise<TenantDomainRow | null> {
  let normalized: string;
  try {
    normalized = normalizeTenantHostname(hostname);
  } catch {
    return null;
  }
  const [row] = await db()
    .select()
    .from(hrTenantDomain)
    .where(
      and(
        eq(hrTenantDomain.hostname, normalized),
        eq(hrTenantDomain.status, 'enabled'),
        isNull(hrTenantDomain.deletedAt),
        gt(hrTenantDomain.verificationExpiresAt, Date.now())
      )
    );
  return row ?? null;
}
