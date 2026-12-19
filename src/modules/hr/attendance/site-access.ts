import { noticeSessionGuard } from '@/server/hr/notice-session';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import {
  hrAttendanceFence,
  hrAttendanceSiteAccess,
} from '@/config/db/hr-attendance-schema';
import { hrAuditLog, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type {
  AttendanceSiteAccess,
  AttendanceSiteDiscovery,
} from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  assertCurrentContext as current,
  HrError,
  permissionGuard,
} from '../core';
import { stable } from '../operations/write';
import { attendanceFenceDto } from './fences';
import { evaluateAttendanceLocation } from './geolocation';
import {
  companyGuard,
  fingerprint,
  idempotencyKey,
  identifier,
  limits,
  locationInput,
  paging,
  previous,
  timestamp,
} from './shared';

const changed = 'Attendance site access changed. Refresh and try again.';
const accessReceipt = z.object({
  personId: identifier,
  mode: z.enum(['company_all', 'selected']),
  siteIds: z.array(identifier),
  version: z.number().int().positive(),
});

/** One predicate for discovery and commit. Assignment is deliberately not attendance authorization. */
export function attendanceSiteCondition(
  ctx: HrContext,
  personId: string,
  siteId: string | SQL
): SQL {
  return sql`exists(select 1 from ${hrPerson} p where p.id=${personId} and p.company_id=${ctx.companyId} and p.status='active')
    and exists(select 1 from ${hrSite} s where s.id=${siteId} and s.company_id=${ctx.companyId} and s.status='active')
    and (not exists(select 1 from ${hrAttendanceSiteAccess} a where a.company_id=${ctx.companyId} and a.person_id=${personId})
      or exists(select 1 from ${hrAttendanceSiteAccess} a where a.company_id=${ctx.companyId} and a.person_id=${personId}
        and (a.mode='company_all' or (a.mode='selected' and exists(select 1 from json_each(a.site_ids_json) j where j.type='text' and j.value=${siteId})))))`;
}

/** Anchor on the company, not the site: deleting a matching row must not turn a guard into a no-op. */
export function attendanceSiteGuard(
  ctx: HrContext,
  personId: string,
  siteId: string
): AtomicStep {
  return companyGuard(
    ctx,
    attendanceSiteCondition(ctx, personId, siteId),
    changed
  );
}

/** Revalidate the disclosed page and access revision at the response boundary. */
export function attendanceDiscoveryGuard(
  ctx: HrContext,
  discovery: AttendanceSiteDiscovery,
  proof: string
): AtomicStep {
  const ids = [
    ...new Set([
      ...discovery.items.map((item) => item.id),
      ...(discovery.recommendedSiteId ? [discovery.recommendedSiteId] : []),
    ]),
  ];
  const sameAccess =
    discovery.version === 0
      ? sql`not exists(select 1 from ${hrAttendanceSiteAccess} a where a.company_id=${ctx.companyId} and a.person_id=${discovery.personId})`
      : sql`exists(select 1 from ${hrAttendanceSiteAccess} a where a.company_id=${ctx.companyId} and a.person_id=${discovery.personId} and a.version=${discovery.version} and a.mode=${discovery.mode})`;
  return companyGuard(
    ctx,
    sql`${sameAccess}
      and not exists(select 1 from json_each(${JSON.stringify(ids)}) chosen where not (${attendanceSiteCondition(ctx, discovery.personId, sql`chosen.value`)}))
      and (select count(*) from ${hrSite} candidate where candidate.company_id=${ctx.companyId} and (${attendanceSiteCondition(ctx, discovery.personId, sql`candidate.id`)})) = json_array_length(${proof})
      and not exists(select 1 from json_each(${proof}) j where not exists (
        select 1 from ${hrSite} candidate where candidate.id=json_extract(j.value,'$.id') and candidate.company_id=${ctx.companyId}
          and (${attendanceSiteCondition(ctx, discovery.personId, sql`candidate.id`)})
          and candidate.version=json_extract(j.value,'$.version') and candidate.name=json_extract(j.value,'$.name')
          and candidate.address=json_extract(j.value,'$.address') and candidate.latitude is json_extract(j.value,'$.latitude') and candidate.longitude is json_extract(j.value,'$.longitude')
          and ((json_extract(j.value,'$.fenceId') is null and not exists(select 1 from ${hrAttendanceFence} f where f.company_id=${ctx.companyId} and f.site_id=candidate.id and f.is_current=1))
            or exists(select 1 from ${hrAttendanceFence} f where f.company_id=${ctx.companyId} and f.site_id=candidate.id and f.is_current=1
              and f.id=json_extract(j.value,'$.fenceId') and f.version=json_extract(j.value,'$.fenceVersion')
              and f.status=json_extract(j.value,'$.fenceStatus') and f.definition_json=json_extract(j.value,'$.fenceJson')))
      ))`,
    changed
  );
}

export async function assertAttendanceSite(
  ctx: HrContext,
  personId: string,
  siteId: string
): Promise<void> {
  await current(ctx);
  assertPermission(ctx, 'self.clock');
  if (ctx.personId !== personId)
    throw new HrError('Attendance site access denied.', 403);
  const [row] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, personId),
        attendanceSiteCondition(ctx, personId, siteId)
      )
    )
    .limit(1);
  if (!row) throw new HrError('Attendance site access denied.', 403);
}

async function accessRow(ctx: HrContext, personId: string) {
  const [row] = await db()
    .select()
    .from(hrAttendanceSiteAccess)
    .where(
      and(
        eq(hrAttendanceSiteAccess.companyId, ctx.companyId),
        eq(hrAttendanceSiteAccess.personId, personId)
      )
    )
    .limit(1);
  return row as typeof hrAttendanceSiteAccess.$inferSelect | undefined;
}
function accessDto(
  personId: string,
  row?: typeof hrAttendanceSiteAccess.$inferSelect
): AttendanceSiteAccess {
  return {
    personId,
    mode: row?.mode === 'selected' ? 'selected' : 'company_all',
    siteIds: row ? JSON.parse(row.siteIdsJson) : [],
    version: row?.version ?? 0,
  };
}
async function accessReader(ctx: HrContext, personId: string) {
  await current(ctx);
  if (personId !== ctx.personId)
    assertPermission(ctx, 'attendance.sites.manage');
  else if (
    !ctx.permissions.includes('self.read') &&
    !ctx.permissions.includes('attendance.sites.manage')
  )
    throw new HrError('Permission denied.', 403);
  const [p] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    )
    .limit(1);
  if (!p) throw new HrError('Record not found in this company', 404);
}
export async function attendanceSiteAccess(
  ctx: HrContext,
  personId: string,
  sessionId?: string
): Promise<AttendanceSiteAccess> {
  identifier.parse(personId);
  await accessReader(ctx, personId);
  const stored = await accessRow(ctx, personId);
  const result = accessDto(personId, stored);
  if (result.mode === 'selected') {
    const sites: Array<{ id: string; name: string; status: string }> = result
      .siteIds.length
      ? await db()
          .select({ id: hrSite.id, name: hrSite.name, status: hrSite.status })
          .from(hrSite)
          .where(
            and(
              eq(hrSite.companyId, ctx.companyId),
              sql`exists(select 1 from json_each(${JSON.stringify(result.siteIds)}) selected where selected.type='text' and selected.value=${hrSite.id})`
            )
          )
      : [];
    const byId = new Map(sites.map((site) => [site.id, site]));
    result.selectedSites = result.siteIds.map((id) => {
      const site = byId.get(id);
      return {
        id,
        name: site?.name ?? null,
        status:
          site?.status === 'active' || site?.status === 'inactive'
            ? site.status
            : 'unknown',
      };
    });
  }
  if (sessionId) {
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrPerson} p where p.id=${personId} and p.company_id=${ctx.companyId}) and ${stored ? sql`exists(select 1 from ${hrAttendanceSiteAccess} a where a.id=${stored.id} and a.company_id=${ctx.companyId} and a.person_id=${personId} and a.version=${stored.version} and a.mode=${stored.mode} and a.site_ids_json=${stored.siteIdsJson})` : sql`not exists(select 1 from ${hrAttendanceSiteAccess} a where a.company_id=${ctx.companyId} and a.person_id=${personId})`}`,
        changed
      ),
    ]);
  } else {
    await current(ctx);
  }
  return result;
}

export async function saveAttendanceSiteAccess(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
): Promise<AttendanceSiteAccess> {
  await current(ctx);
  assertPermission(ctx, 'attendance.sites.manage');
  const input = z
    .object({
      personId: identifier,
      mode: z.enum(['company_all', 'selected']),
      siteIds: z.array(identifier).max(500),
      version: z.number().int().min(0),
      idempotencyKey,
    })
    .strict()
    .refine(
      (v) =>
        new Set(v.siteIds).size === v.siteIds.length &&
        (v.mode !== 'company_all' || v.siteIds.length === 0)
    )
    .parse(raw);
  await accessReader(ctx, input.personId);
  const action = 'attendance.site-access.save';
  const replay = await previous(ctx, action, input);
  if (replay) {
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
    ]);
    return accessReceipt.parse(replay);
  }
  const old = await accessRow(ctx, input.personId);
  if ((old?.version ?? 0) !== input.version) throw new HrError(changed, 409);
  const payload = JSON.stringify(input.siteIds);
  // One JSON parameter keeps arbitrarily many chosen sites below D1's binding limit.
  const validSites = sql`not exists(select 1 from json_each(${payload}) j where not exists(select 1 from ${hrSite} s where s.id=j.value and s.company_id=${ctx.companyId} and s.status='active'))`;
  const [valid] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, input.personId),
        validSites
      )
    )
    .limit(1);
  if (!valid)
    throw new HrError('Selected attendance site is unavailable.', 403);
  const now = Date.now(),
    result: AttendanceSiteAccess = {
      personId: input.personId,
      mode: input.mode,
      siteIds: input.siteIds,
      version: input.version + 1,
    };
  const values = {
    mode: input.mode,
    siteIdsJson: payload,
    version: result.version,
    updatedAt: now,
    updatedBy: ctx.userId,
  };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${input.personId} and ${hrPerson.companyId}=${ctx.companyId}) and ${validSites}`,
        changed
      ),
      companyGuard(
        ctx,
        old
          ? sql`exists(select 1 from ${hrAttendanceSiteAccess} where ${hrAttendanceSiteAccess.id}=${old.id} and ${hrAttendanceSiteAccess.companyId}=${ctx.companyId} and ${hrAttendanceSiteAccess.version}=${input.version})`
          : sql`not exists(select 1 from ${hrAttendanceSiteAccess} where ${hrAttendanceSiteAccess.companyId}=${ctx.companyId} and ${hrAttendanceSiteAccess.personId}=${input.personId})`,
        changed
      ),
      old
        ? q
            .update(hrAttendanceSiteAccess)
            .set(values)
            .where(eq(hrAttendanceSiteAccess.id, old.id))
        : q.insert(hrAttendanceSiteAccess).values({
            ...values,
            id: getUuid(),
            companyId: ctx.companyId,
            personId: input.personId,
            createdAt: now,
          }),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: input.idempotencyKey,
        action,
        fingerprint: stable(input),
        resultJson: JSON.stringify(result),
        createdAt: now,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'attendance_site_access',
          entityId: input.personId,
          action,
          sensitivity: 'attendance',
          before: accessDto(input.personId, old),
          after: result,
        })
      ),
    ]);
  } catch (e) {
    await current(ctx);
    assertPermission(ctx, 'attendance.sites.manage');
    const prior = await previous(ctx, action, input);
    if (prior) {
      await atomic(() => [
        permissionGuard(ctx),
        noticeSessionGuard(ctx, sessionId),
      ]);
      return accessReceipt.parse(prior);
    }
    throw e;
  }
  return result;
}

/** No writes: foreground caller supplies the evidence; absence is never manufactured into GPS. */
export async function discoverAttendanceSitesWithProof(
  ctx: HrContext,
  raw: unknown
): Promise<{ discovery: AttendanceSiteDiscovery; proof: string }> {
  await current(ctx);
  assertPermission(ctx, 'self.clock');
  const personId = ctx.personId;
  if (!personId)
    throw new HrError(
      'Your account is not linked to an employee. Contact HR.',
      403
    );
  const input = paging.extend({ location: locationInput }).strict().parse(raw);
  const access = await attendanceSiteAccess(ctx, personId),
    now = Date.now();
  const rows = await db()
    .select({ site: hrSite, fence: hrAttendanceFence })
    .from(hrSite)
    .leftJoin(
      hrAttendanceFence,
      and(
        eq(hrAttendanceFence.companyId, ctx.companyId),
        eq(hrAttendanceFence.siteId, hrSite.id),
        eq(hrAttendanceFence.isCurrent, true)
      )
    )
    .where(
      and(
        eq(hrSite.companyId, ctx.companyId),
        attendanceSiteCondition(ctx, personId, sql`${hrSite.id}`)
      )
    )
    .orderBy(asc(hrSite.id));
  const items = rows
    .map(
      ({
        site,
        fence: row,
      }: {
        site: typeof hrSite.$inferSelect;
        fence: typeof hrAttendanceFence.$inferSelect | null;
      }) => {
        const fence = row ? attendanceFenceDto(row) : null;
        const location = evaluateAttendanceLocation({
          eventCapturedAt: now,
          receivedAt: now,
          source: 'live_manual',
          location: input.location,
          fence: fence
            ? { ...fence.definition, id: fence.id, version: fence.version }
            : null,
          versionMatches: true,
        });
        return {
          id: site.id,
          name: site.name,
          address: site.address,
          latitude: site.latitude,
          longitude: site.longitude,
          fence,
          location,
          eligible: Boolean(
            fence &&
            location.geometry === 'within' &&
            location.flags.length === 0
          ),
        };
      }
    )
    .sort(
      (
        a: AttendanceSiteDiscovery['items'][number],
        b: AttendanceSiteDiscovery['items'][number]
      ) =>
        (a.location.distanceMeters ?? Infinity) -
          (b.location.distanceMeters ?? Infinity) || a.id.localeCompare(b.id)
    );
  const recommendedSiteId =
    items.find((s: AttendanceSiteDiscovery['items'][number]) => s.eligible)
      ?.id ?? null;
  // Recheck membership and the access version before returning a potentially sensitive site list.
  await current(ctx);
  const latest = await accessRow(ctx, personId);
  if ((latest?.version ?? 0) !== access.version)
    throw new HrError(changed, 409);
  const discovery: AttendanceSiteDiscovery = {
    personId,
    mode: access.mode,
    version: access.version,
    serverNow: now,
    unfencedFaceReview: true,
    snapshot: fingerprint({
      personId,
      mode: access.mode,
      version: access.version,
      items,
    }),
    items: items.slice(
      (input.page - 1) * input.pageSize,
      input.page * input.pageSize
    ),
    total: items.length,
    page: input.page,
    pageSize: input.pageSize,
    recommendedSiteId,
    reasonCodes: recommendedSiteId
      ? []
      : !items.length
        ? ['no_authorized_sites']
        : [
            'no_compliant_sites',
            ...new Set<string>(
              items.flatMap(
                (i: AttendanceSiteDiscovery['items'][number]) =>
                  i.location.flags
              )
            ),
          ],
  };
  const proof = JSON.stringify(
    rows.map(
      ({
        site,
        fence,
      }: {
        site: typeof hrSite.$inferSelect;
        fence: typeof hrAttendanceFence.$inferSelect | null;
      }) => ({
        id: site.id,
        version: site.version,
        name: site.name,
        address: site.address,
        latitude: site.latitude,
        longitude: site.longitude,
        fenceId: fence?.id ?? null,
        fenceVersion: fence?.version ?? null,
        fenceStatus: fence?.status ?? null,
        fenceJson: fence?.definitionJson ?? null,
      })
    )
  );
  return { discovery, proof };
}

/** Existing service callers receive only the public result. */
export async function discoverAttendanceSites(
  ctx: HrContext,
  raw: unknown
): Promise<AttendanceSiteDiscovery> {
  return (await discoverAttendanceSitesWithProof(ctx, raw)).discovery;
}

/**
 * Session start uses the same current fence and evaluator as final attendance.
 * Evidence is bound to the employee it was captured for, exactly as final
 * attendance events are, so a stale device binding cannot open a session.
 */
export async function prepareFaceLocation(
  ctx: HrContext,
  siteId: string,
  personId: string,
  evidence?: unknown
): Promise<{ steps: AtomicStep[] }> {
  if (evidence !== undefined) {
    const owner = z
      .object({ expectedPersonId: identifier })
      .safeParse(evidence);
    if (!owner.success || owner.data.expectedPersonId !== personId)
      throw new HrError(
        'Attendance identity changed. Sign in and review the captured employee.',
        403
      );
  }
  const [row] = await db()
    .select()
    .from(hrAttendanceFence)
    .where(
      and(
        eq(hrAttendanceFence.companyId, ctx.companyId),
        eq(hrAttendanceFence.siteId, siteId),
        eq(hrAttendanceFence.isCurrent, true)
      )
    )
    .limit(1);
  const guard = companyGuard(
    ctx,
    row
      ? sql`exists(select 1 from ${hrAttendanceFence} where ${hrAttendanceFence.id}=${row.id} and ${hrAttendanceFence.companyId}=${ctx.companyId} and ${hrAttendanceFence.siteId}=${siteId} and ${hrAttendanceFence.version}=${row.version} and ${hrAttendanceFence.isCurrent}=1)`
      : sql`not exists(select 1 from ${hrAttendanceFence} where ${hrAttendanceFence.companyId}=${ctx.companyId} and ${hrAttendanceFence.siteId}=${siteId} and ${hrAttendanceFence.isCurrent}=1)`,
    'Attendance fence changed. Start a new verification.'
  );
  if (!row) return { steps: [guard] };
  if (!evidence)
    throw new HrError(
      'This site requires attendance location evidence. Update the app and start a new verification.',
      422
    );
  const input = z
    .object({
      location: locationInput,
      deviceCapturedAt: timestamp,
      fenceId: identifier.optional(),
      fenceVersion: z.number().int().positive().optional(),
    })
    .parse(evidence);
  const fence = attendanceFenceDto(row),
    now = Date.now();
  const result = evaluateAttendanceLocation({
    eventCapturedAt: now,
    receivedAt: now,
    source: 'face_verified',
    location: input.location,
    fence: { ...fence.definition, id: fence.id, version: fence.version },
    versionMatches:
      input.fenceId === fence.id && input.fenceVersion === fence.version,
  });
  const captureIssue =
    Math.abs(now - input.deviceCapturedAt) > limits.maxFutureMinutes * 60000 ||
    (input.location.ageAtCaptureMs !== undefined &&
      input.location.capturedAt !== undefined &&
      Math.abs(
        input.deviceCapturedAt -
          input.location.capturedAt -
          input.location.ageAtCaptureMs
      ) > 5000);
  if (
    result.disposition === 'manual_review_required' ||
    (fence.definition.mode === 'required' && captureIssue)
  )
    throw new HrError(
      'Attendance location does not meet site requirements.',
      422
    );
  return { steps: [guard] };
}
