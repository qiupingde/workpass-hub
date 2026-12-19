import { and, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrPerson } from '@/config/db/hr-core-schema';
import { hrOrganizationUnit } from '@/config/db/hr-org-schema';
import type { HrContext } from '@/config/hr/types';

import { getContext, HrError } from '../core/context';
import {
  companyGuard,
  organizationPerson,
  profileDto,
  profileRow,
  profileVersionCondition,
  type OrganizationKind,
} from './shared';

export interface OrganizationUnitSnapshot {
  id: string;
  kind: string;
  version: number | null;
  active: boolean;
}

/** Resolve on the server. Never construct this object from a leave request body. */
export interface PersonOrganizationFacts {
  companyId: string;
  personId: string;
  departmentIds: string[];
  positionIds: string[];
  groupIds: string[];
  customRoleIds: string[];
  version: number;
  personVersion: number;
  unitSnapshots: OrganizationUnitSnapshot[];
}

export async function resolvePersonOrganization(
  ctx: HrContext,
  personId: string
): Promise<PersonOrganizationFacts> {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  const person = await organizationPerson(fresh, personId);
  const profile = profileDto(personId, await profileRow(fresh, personId));
  const references: { id: string; kind: OrganizationKind }[] = [
    ...(profile.departmentId
      ? [{ id: profile.departmentId, kind: 'department' as const }]
      : []),
    ...(profile.positionId
      ? [{ id: profile.positionId, kind: 'position' as const }]
      : []),
    ...profile.groupIds.sort().map((id) => ({ id, kind: 'group' as const })),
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
              references.map((r) => r.id)
            )
          )
        )
    : [];
  const units = new Map(rows.map((row) => [row.id, row]));
  const activeIds = (kind: OrganizationKind) =>
    references
      .filter(
        (reference) =>
          reference.kind === kind &&
          units.get(reference.id)?.kind === kind &&
          units.get(reference.id)?.active
      )
      .map((reference) => reference.id);
  return {
    companyId: fresh.companyId,
    personId,
    departmentIds: activeIds('department'),
    positionIds: activeIds('position'),
    groupIds: activeIds('group'),
    customRoleIds: [],
    version: profile.version,
    personVersion: person.version,
    unitSnapshots: references.map(({ id, kind }) => {
      const unit = units.get(id);
      return {
        id,
        kind: unit?.kind ?? kind,
        version: unit?.version ?? null,
        active: unit?.active ?? false,
      };
    }),
  };
}

/** One bounded-parameter SQL predicate even with 50 group memberships (D1's 100 parameter limit). */
export function organizationUnitsCondition(
  ctx: HrContext,
  snapshots: OrganizationUnitSnapshot[]
) {
  return sql`not exists (
    select 1 from json_each(${JSON.stringify(snapshots)}) snapshot
    where (json_extract(snapshot.value, '$.version') is null and exists (
      select 1 from ${hrOrganizationUnit} unit where unit.company_id = ${ctx.companyId} and unit.id = json_extract(snapshot.value, '$.id')
    )) or (json_extract(snapshot.value, '$.version') is not null and not exists (
      select 1 from ${hrOrganizationUnit} unit where unit.company_id = ${ctx.companyId}
        and unit.id = json_extract(snapshot.value, '$.id')
        and unit.kind = json_extract(snapshot.value, '$.kind')
        and unit.version = json_extract(snapshot.value, '$.version')
        and unit.active = json_extract(snapshot.value, '$.active')
    ))
  )`;
}

/** Include this in the same atomic batch as leave submission; preview is not an authorization grant. */
export function personOrganizationGuard(
  ctx: HrContext,
  facts: PersonOrganizationFacts
): AtomicStep {
  if (facts.companyId !== ctx.companyId)
    throw new HrError('Organization facts belong to another company.', 403);
  return companyGuard(
    ctx,
    and(
      sql`exists (select 1 from ${hrPerson} where ${hrPerson.companyId} = ${ctx.companyId} and ${hrPerson.id} = ${facts.personId} and ${hrPerson.version} = ${facts.personVersion} and ${hrPerson.status} <> 'inactive')`,
      profileVersionCondition(ctx, facts.personId, facts.version),
      organizationUnitsCondition(ctx, facts.unitSnapshots)
    )!
  );
}
