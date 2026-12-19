import { and, asc, eq, ne } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import type { HrContext } from '@/config/hr/types';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import { getContext, HrError } from '../core/context';
import { organizationManager, profileDto } from './shared';

export async function getOrganizationOptions(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  if (
    !fresh.permissions.includes('organization.manage') &&
    !fresh.permissions.includes('leave.manage')
  )
    throw new HrError('Permission denied: organization details', 403);
  const units: (typeof hrOrganizationUnit.$inferSelect)[] = await db()
    .select()
    .from(hrOrganizationUnit)
    .where(eq(hrOrganizationUnit.companyId, fresh.companyId))
    .orderBy(asc(hrOrganizationUnit.name), asc(hrOrganizationUnit.id));
  const options = (kind: string) =>
    units
      .filter((unit) => unit.kind === kind && unit.active)
      .map(({ id, name, version, nameTranslationsJson }) => ({
        id,
        name,
        version,
        nameTranslations: readTeamTranslations(nameTranslationsJson),
      }));
  return {
    departments: options('department'),
    positions: options('position'),
    groups: options('group'),
    customRoles: [],
  };
}

/** Management UI includes inactive units so users can repair/restore existing assignments explicitly. */
export async function getOrganizationManagement(ctx: HrContext) {
  const fresh = await organizationManager(ctx);
  const [units, profiles, people]: [
    (typeof hrOrganizationUnit.$inferSelect)[],
    (typeof hrPersonOrganization.$inferSelect)[],
    { id: string; fullName: string }[],
  ] = await Promise.all([
    db()
      .select()
      .from(hrOrganizationUnit)
      .where(eq(hrOrganizationUnit.companyId, fresh.companyId))
      .orderBy(asc(hrOrganizationUnit.kind), asc(hrOrganizationUnit.name)),
    db()
      .select()
      .from(hrPersonOrganization)
      .where(eq(hrPersonOrganization.companyId, fresh.companyId)),
    db()
      .select({ id: hrPerson.id, fullName: hrPerson.fullName })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, fresh.companyId),
          ne(hrPerson.status, 'inactive')
        )
      )
      .orderBy(asc(hrPerson.fullName), asc(hrPerson.id)),
  ]);
  return {
    organizationUnits: units.map(
      ({ id, kind, name, nameTranslationsJson, active, version }) => ({
        id,
        kind,
        name,
        nameTranslations: readTeamTranslations(nameTranslationsJson),
        active,
        version,
      })
    ),
    profiles: profiles.map((profile) => profileDto(profile.personId, profile)),
    people,
  };
}
