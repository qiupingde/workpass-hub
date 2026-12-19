import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrWorkQuantityClaim as claims } from '@/config/db/hr-work-quantity-schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantityPolicy,
  WorkQuantityPreview,
} from '@/config/hr/work-quantities';

import { HrError, quantityGuard } from './shared';

export interface QuantityClaim {
  key: string;
  kind: 'adjustment' | 'allowance';
  code: string;
  group: string | null;
  allowStacking: boolean;
  timesheetIds: string[];
}
/** Stable business occurrences survive new versions and overlapping query periods. */
export function quantityClaims(p: {
  preview: Pick<WorkQuantityPreview, 'adjustments' | 'allowances'>;
  allowancePolicies: Array<
    WorkQuantityPolicy<
      WorkQuantityAdjustmentDefinition | WorkQuantityAllowanceDefinition
    >
  >;
}): QuantityClaim[] {
  const byKey = new Map<string, QuantityClaim>();
  const add = (claim: QuantityClaim) => {
    const old = byKey.get(claim.key);
    if (old) {
      old.timesheetIds = [
        ...new Set([...old.timesheetIds, ...claim.timesheetIds]),
      ].sort();
      old.allowStacking = old.allowStacking && claim.allowStacking;
    } else byKey.set(claim.key, claim);
  };
  for (const row of p.preview.adjustments)
    add({
      key: `adjustment:${row.businessDate}`,
      kind: 'adjustment',
      code: 'adjustment',
      group: null,
      allowStacking: false,
      timesheetIds: row.timesheetIds,
    });
  for (const row of p.preview.allowances) {
    const policy = p.allowancePolicies.find((v) => v.id === row.policyId)!;
    const def = policy.definition;
    if (!('stackingGroup' in def)) throw new Error('Invalid allowance source');
    const common = {
      kind: 'allowance' as const,
      code: row.code,
      group: def.stackingGroup,
      allowStacking: def.allowStacking,
      timesheetIds: row.timesheetIds,
    };
    add({ ...common, key: `allowance:${row.code}:${row.occurrenceKey}` });
    // A version changing per-site/unit options cannot consume the same canonical row a second time.
    for (const id of row.timesheetIds)
      add({
        ...common,
        key: `allowance_source:${row.code}:${id}`,
        timesheetIds: [id],
      });
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}
export function claimsCondition(
  ctx: HrContext,
  personId: string,
  values: QuantityClaim[],
  replacesId: string | null
) {
  const payload = JSON.stringify(values);
  return sql`not exists(select 1 from ${claims} c join json_each(${payload}) n where c.company_id=${ctx.companyId} and c.person_id=${personId} and c.active=1 and (${replacesId} is null or c.statement_id<>${replacesId}) and (c.claim_key=json_extract(n.value,'$.key') or (json_extract(c.source_json,'$.kind')='allowance' and json_extract(n.value,'$.kind')='allowance' and json_extract(c.source_json,'$.group')=json_extract(n.value,'$.group') and json_extract(c.source_json,'$.code')<>json_extract(n.value,'$.code') and not(json_extract(c.source_json,'$.allowStacking')=1 and json_extract(n.value,'$.allowStacking')=1) and exists(select 1 from json_each(json_extract(c.source_json,'$.timesheetIds')) old_source join json_each(json_extract(n.value,'$.timesheetIds')) new_source on old_source.value=new_source.value))))`;
}
export const CLAIMED =
  'Quantity sources already belong to a confirmed statement or conflict with its stacking rules.';
export async function assertClaims(
  ctx: HrContext,
  personId: string,
  values: QuantityClaim[],
  replacesId: string | null
) {
  const [r] = await db()
    .select({ valid: claimsCondition(ctx, personId, values, replacesId) })
    .from(sql`(select 1)`);
  if (!r?.valid) throw new HrError(CLAIMED, 409);
}
