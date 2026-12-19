import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrAuditLog, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import {
  readTeamTranslations,
  teamTranslationsSchema,
} from '@/lib/hr-team-translations';

import { auditLogValues } from '../core/audit';
import { HrError, permissionGuard } from '../core/context';
import { organizationUnitsCondition } from './facts';
import {
  changed,
  companyGuard,
  groupIds,
  identifier,
  ORGANIZATION_KINDS,
  organizationManager,
  organizationPerson,
  profileDto,
  profileRow,
  profileVersionCondition,
  unitVersionCondition,
  version,
  type OrganizationKind,
} from './shared';

const unitInput = z
  .object({
    id: identifier.optional(),
    version,
    kind: z.enum(ORGANIZATION_KINDS),
    name: z.string().trim().min(1).max(120),
    nameTranslations: teamTranslationsSchema.optional(),
    active: z.boolean(),
  })
  .strict();
const profileInput = z
  .object({
    personId: identifier,
    version,
    departmentId: identifier.nullable(),
    positionId: identifier.nullable(),
    groupIds,
  })
  .strict();

async function saveUnit(ctx: HrContext, input: unknown) {
  const fresh = await organizationManager(ctx);
  const p = unitInput.parse(input);
  const [old] = p.id
    ? await db()
        .select()
        .from(hrOrganizationUnit)
        .where(
          and(
            eq(hrOrganizationUnit.id, p.id),
            eq(hrOrganizationUnit.companyId, fresh.companyId)
          )
        )
        .limit(1)
    : [];
  if (p.id && !old)
    throw new HrError('Organization unit not found in this company.', 404);
  if ((old?.version ?? 0) !== p.version) throw new HrError(changed, 409);
  if (old && old.kind !== p.kind)
    throw new HrError('An organization unit cannot change its type.');
  const id = old?.id ?? getUuid();
  const t = Date.now();
  const values = {
    id,
    companyId: fresh.companyId,
    kind: p.kind,
    name: p.name,
    nameTranslationsJson:
      p.nameTranslations === undefined
        ? (old?.nameTranslationsJson ?? null)
        : JSON.stringify(p.nameTranslations),
    nameKey: p.name.normalize('NFKC').toLocaleLowerCase('en-US'),
    active: p.active,
    version: (old?.version ?? 0) + 1,
    createdAt: old?.createdAt ?? t,
    updatedAt: t,
  };
  const [duplicate] = await db()
    .select({ id: hrOrganizationUnit.id })
    .from(hrOrganizationUnit)
    .where(
      and(
        eq(hrOrganizationUnit.companyId, fresh.companyId),
        eq(hrOrganizationUnit.kind, p.kind),
        eq(hrOrganizationUnit.nameKey, values.nameKey)
      )
    )
    .limit(1);
  if (duplicate && duplicate.id !== id)
    throw new HrError(
      'An organization unit with this name already exists.',
      409
    );
  await atomic((q) => [
    permissionGuard(fresh),
    companyGuard(
      fresh,
      and(
        unitVersionCondition(fresh, id, p.version),
        sql`not exists (select 1 from ${hrOrganizationUnit} where ${hrOrganizationUnit.companyId} = ${fresh.companyId} and ${hrOrganizationUnit.kind} = ${p.kind} and ${hrOrganizationUnit.nameKey} = ${values.nameKey} and ${hrOrganizationUnit.id} <> ${id})`
      )!
    ),
    old
      ? q
          .update(hrOrganizationUnit)
          .set(values)
          .where(
            and(
              eq(hrOrganizationUnit.id, id),
              eq(hrOrganizationUnit.companyId, fresh.companyId)
            )
          )
      : q.insert(hrOrganizationUnit).values(values),
    q.insert(hrAuditLog).values(
      auditLogValues(fresh, {
        entityType: 'organization_unit',
        entityId: id,
        action: 'organization.unit.save',
        before: old ?? null,
        after: values,
        sensitivity: 'admin',
      })
    ),
  ]);
  return {
    id,
    kind: values.kind,
    name: values.name,
    nameTranslations: readTeamTranslations(values.nameTranslationsJson),
    active: values.active,
    version: values.version,
  };
}

async function saveProfile(ctx: HrContext, input: unknown) {
  const fresh = await organizationManager(ctx);
  const p = profileInput.parse(input);
  const person = await organizationPerson(fresh, p.personId);
  const old = await profileRow(fresh, p.personId);
  if ((old?.version ?? 0) !== p.version) throw new HrError(changed, 409);
  const references: { id: string; kind: OrganizationKind }[] = [
    ...(p.departmentId
      ? [{ id: p.departmentId, kind: 'department' as const }]
      : []),
    ...(p.positionId ? [{ id: p.positionId, kind: 'position' as const }] : []),
    ...p.groupIds.sort().map((id) => ({ id, kind: 'group' as const })),
  ];
  const rows: (typeof hrOrganizationUnit.$inferSelect)[] = references.length
    ? await db()
        .select()
        .from(hrOrganizationUnit)
        .where(
          and(
            eq(hrOrganizationUnit.companyId, fresh.companyId),
            inArray(
              hrOrganizationUnit.id,
              references.map((reference) => reference.id)
            )
          )
        )
    : [];
  const units = new Map(rows.map((row) => [row.id, row]));
  for (const reference of references) {
    const unit = units.get(reference.id);
    if (!unit || !unit.active || unit.kind !== reference.kind)
      throw new HrError(
        'Choose an active organization unit of the correct type in this company.'
      );
  }
  const t = Date.now();
  const values = {
    id: old?.id ?? getUuid(),
    companyId: fresh.companyId,
    personId: p.personId,
    departmentId: p.departmentId,
    positionId: p.positionId,
    groupIdsJson: JSON.stringify(p.groupIds),
    version: (old?.version ?? 0) + 1,
    createdAt: old?.createdAt ?? t,
    updatedAt: t,
  };
  await atomic((q) => [
    permissionGuard(fresh),
    companyGuard(
      fresh,
      and(
        profileVersionCondition(fresh, p.personId, p.version),
        sql`exists (select 1 from ${hrPerson} where ${hrPerson.id} = ${p.personId} and ${hrPerson.companyId} = ${fresh.companyId} and ${hrPerson.version} = ${person.version} and ${hrPerson.status} <> 'inactive')`,
        organizationUnitsCondition(
          fresh,
          rows.map(({ id, kind, active, version }) => ({
            id,
            kind,
            active,
            version,
          }))
        )
      )!
    ),
    old
      ? q
          .update(hrPersonOrganization)
          .set(values)
          .where(
            and(
              eq(hrPersonOrganization.companyId, fresh.companyId),
              eq(hrPersonOrganization.personId, p.personId)
            )
          )
      : q.insert(hrPersonOrganization).values(values),
    q.insert(hrAuditLog).values(
      auditLogValues(fresh, {
        personId: p.personId,
        entityType: 'person_organization',
        entityId: p.personId,
        action: 'organization.person.save',
        before: profileDto(p.personId, old),
        after: profileDto(p.personId, values),
        sensitivity: 'person',
      })
    ),
  ]);
  return profileDto(p.personId, values);
}

export async function organizationCommand(
  ctx: HrContext,
  action: string,
  input: unknown
) {
  if (action === 'unit.save') return saveUnit(ctx, input);
  if (action === 'person.save') return saveProfile(ctx, input);
  throw new HrError('Unknown organization command.');
}
