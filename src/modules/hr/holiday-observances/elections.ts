import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrHolidayComponentElection as elections,
  hrHolidayOccurrence as occurrences,
} from '@/config/db/hr-holiday-observance-schema';
import type { HrContext } from '@/config/hr/types';

import { holidayGuard } from './shared';

/** The original date key is retained, including pre-C3E lots with no occurrence FK. */
export async function prepareComponentElection(
  ctx: HrContext,
  personId: string,
  occurrence: { id: string; originalOn: string } | null,
  originalOn: string,
  componentKey: string | null,
  replacesId?: string
) {
  if (!componentKey)
    return {
      blocked: false,
      guards: (): AtomicStep[] => [],
      write: (
        _q: ReturnType<typeof db>,
        _kind: 'lot' | 'observance',
        _id: string
      ): AtomicStep[] => [],
    };
  const legacyClaim = `ph:${originalOn}:${componentKey}`;
  const permitted = replacesId
    ? sql`e.kind='observance' and e.observance_id=${replacesId}`
    : sql`0`;
  const condition = sql`not exists(select 1 from hr_leave_entitlement_lot l where l.company_id=${ctx.companyId} and l.person_id=${personId} and l.source_claim_key=${legacyClaim})
    and not exists(select 1 from hr_holiday_component_election e join hr_holiday_occurrence o on o.id=e.occurrence_id and o.company_id=e.company_id where e.company_id=${ctx.companyId} and e.person_id=${personId} and o.original_on=${originalOn} and e.component_key=${componentKey} and not (${permitted}))
    and not exists(select 1 from hr_personal_holiday_observance o where o.company_id=${ctx.companyId} and o.person_id=${personId} and o.original_on=${originalOn} and o.status='confirmed' and o.component_key=${componentKey} ${replacesId ? sql`and o.id<>${replacesId}` : sql``})`;
  const [check] = await db()
    .select({ valid: sql<number>`case when ${condition} then 1 else 0 end` })
    .from(occurrences)
    .where(occurrence ? eq(occurrences.id, occurrence.id) : sql`0`);
  // A legacy unmaterialized root cannot have an observance/election. Legacy lot
  // duplicate detection remains the permanent source-claim uniqueness rule.
  return {
    blocked: occurrence ? !check?.valid : false,
    guards: () => [
      holidayGuard(
        ctx,
        condition,
        'This public-holiday component has already been selected.'
      ),
    ],
    write(
      q: ReturnType<typeof db>,
      kind: 'lot' | 'observance',
      targetId: string
    ): AtomicStep[] {
      if (!occurrence) return [];
      const now = Date.now();
      return [
        q
          .insert(elections)
          .values({
            companyId: ctx.companyId,
            personId,
            occurrenceId: occurrence.id,
            componentKey,
            version: 1,
            kind,
            lotId: kind === 'lot' ? targetId : null,
            observanceId: kind === 'observance' ? targetId : null,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              elections.companyId,
              elections.personId,
              elections.occurrenceId,
              elections.componentKey,
            ],
            set: {
              kind,
              lotId: kind === 'lot' ? targetId : null,
              observanceId: kind === 'observance' ? targetId : null,
              version: sql`${elections.version}+1`,
              updatedAt: now,
            },
          }),
      ];
    },
  };
}

export function releaseObservanceElection(
  ctx: HrContext,
  q: ReturnType<typeof db>,
  observanceId: string
): AtomicStep {
  return q
    .delete(elections)
    .where(
      and(
        eq(elections.companyId, ctx.companyId),
        eq(elections.kind, 'observance'),
        eq(elections.observanceId, observanceId)
      )
    );
}
