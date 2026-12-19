import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrLeaveRequest } from './hr-leave-schema';

const identity = () => ({
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => hrCompany.id),
});
const counters = () => ({
  grantedTicks: integer('granted_ticks').notNull().default(0),
  reservedTicks: integer('reserved_ticks').notNull().default(0),
  usedTicks: integer('used_ticks').notNull().default(0),
  expiredTicks: integer('expired_ticks').notNull().default(0),
  revokedTicks: integer('revoked_ticks').notNull().default(0),
  transferredOutTicks: integer('transferred_out_ticks').notNull().default(0),
});
export const hrLeaveEntitlementAccount = sqliteTable(
  'hr_leave_entitlement_account',
  {
    ...identity(),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    policyKey: text('policy_key').notNull(),
    unit: text('unit').notNull(),
    ticksPerUnit: integer('ticks_per_unit').notNull(),
    version: integer('version').notNull().default(1),
    automaticGrantStartOn: text('automatic_grant_start_on').notNull(),
    legacyPolicyKey: text('legacy_policy_key'),
    legacyCoverageJson: text('legacy_coverage_json').notNull().default('[]'),
    closureJson: text('closure_json'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_entitlement_account_policy').on(
      t.companyId,
      t.personId,
      t.policyKey
    ),
    uniqueIndex('hr_entitlement_legacy_closed')
      .on(t.companyId, t.personId, t.legacyPolicyKey)
      .where(sql`legacy_policy_key is not null`),
    check(
      'hr_entitlement_account_state',
      sql`${t.version}>0 and ((${t.unit}='minute' and ${t.ticksPerUnit}=1) or (${t.unit}='day' and ${t.ticksPerUnit}=2)) and json_valid(${t.legacyCoverageJson}) and ((${t.legacyPolicyKey} is null and ${t.closureJson} is null) or (${t.legacyPolicyKey} is not null and ${t.closureJson} is not null and json_valid(${t.closureJson})))`
    ),
  ]
);
export const hrLeaveEntitlementCycle = sqliteTable(
  'hr_leave_entitlement_cycle',
  {
    ...identity(),
    accountId: text('account_id')
      .notNull()
      .references(() => hrLeaveEntitlementAccount.id),
    year: integer('year').notNull(),
    policyId: text('policy_id').notNull(),
    policyRevision: integer('policy_revision').notNull(),
    carryRuleJson: text('carry_rule_json').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('open'),
    eligibleTicks: integer('eligible_ticks'),
    carriedTicks: integer('carried_ticks'),
    expiredTicks: integer('expired_ticks'),
    settledAt: integer('settled_at'),
    settlementEventKey: text('settlement_event_key'),
  },
  (t) => [
    uniqueIndex('hr_entitlement_cycle_year').on(t.accountId, t.year),
    check(
      'hr_entitlement_cycle_state',
      sql`${t.version}>0 and ${t.year} between 2000 and 2199 and ${t.policyRevision}>0 and json_valid(${t.carryRuleJson}) and ((${t.status}='open' and ${t.settledAt} is null and ${t.eligibleTicks} is null and ${t.carriedTicks} is null and ${t.expiredTicks} is null and ${t.settlementEventKey} is null) or (${t.status}='settled' and ${t.settledAt} is not null and ${t.settlementEventKey} is not null and ${t.eligibleTicks} is not null and ${t.carriedTicks} is not null and ${t.expiredTicks} is not null and ${t.eligibleTicks}>=0 and ${t.carriedTicks}>=0 and ${t.expiredTicks}>=0 and ${t.carriedTicks}<=${t.eligibleTicks}))`
    ),
  ]
);
export const hrLeaveEntitlementLot = sqliteTable(
  'hr_leave_entitlement_lot',
  {
    ...identity(),
    accountId: text('account_id')
      .notNull()
      .references(() => hrLeaveEntitlementAccount.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    version: integer('version').notNull().default(1),
    validFrom: text('valid_from').notNull(),
    expiresOn: text('expires_on'),
    ...counters(),
    status: text('status').notNull().default('active'),
    parentLotId: text('parent_lot_id').references(
      (): AnySQLiteColumn => hrLeaveEntitlementLot.id
    ),
    carryGeneration: integer('carry_generation').notNull().default(0),
    cycleId: text('cycle_id').references(() => hrLeaveEntitlementCycle.id),
    policyId: text('policy_id').notNull(),
    policyRevision: integer('policy_revision').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceClaimKey: text('source_claim_key').notNull(),
    sourceJson: text('source_json').notNull(),
    policySnapshotJson: text('policy_snapshot_json').notNull(),
    applicabilityBasis: text('applicability_basis').notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_entitlement_source_claim').on(
      t.companyId,
      t.personId,
      t.sourceClaimKey
    ),
    index('hr_entitlement_lot_account').on(
      t.accountId,
      t.expiresOn,
      t.validFrom
    ),
    check(
      'hr_entitlement_lot_state',
      sql`${t.version}>0 and ${t.policyRevision}>0 and ${t.status} in ('active','reversed') and ${t.grantedTicks}>0 and ${t.grantedTicks}<=2147483647 and ${t.reservedTicks}>=0 and ${t.usedTicks}>=0 and ${t.expiredTicks}>=0 and ${t.revokedTicks}>=0 and ${t.transferredOutTicks}>=0 and ${t.reservedTicks}+${t.usedTicks}+${t.expiredTicks}+${t.revokedTicks}+${t.transferredOutTicks}<=${t.grantedTicks} and (${t.status}<>'reversed' or ${t.revokedTicks}=${t.grantedTicks}) and (${t.expiresOn} is null or ${t.expiresOn}>=${t.validFrom}) and ${t.carryGeneration}>=0 and json_valid(${t.sourceJson}) and json_valid(${t.policySnapshotJson})`
    ),
  ]
);
export const hrLeaveEntitlementAllocation = sqliteTable(
  'hr_leave_entitlement_allocation',
  {
    ...identity(),
    accountId: text('account_id')
      .notNull()
      .references(() => hrLeaveEntitlementAccount.id),
    lotId: text('lot_id')
      .notNull()
      .references(() => hrLeaveEntitlementLot.id),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    date: text('date').notNull(),
    ticks: integer('ticks').notNull(),
    status: text('status').notNull().default('reserved'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_entitlement_allocation_source').on(
      t.requestId,
      t.date,
      t.lotId
    ),
    index('hr_entitlement_allocation_lot').on(t.lotId, t.status),
    check(
      'hr_entitlement_allocation_state',
      sql`${t.ticks}>0 and ${t.version}>0 and ${t.status} in ('reserved','used','released','reversed')`
    ),
  ]
);
export const hrLeaveEntitlementEvent = sqliteTable(
  'hr_leave_entitlement_event',
  {
    ...identity(),
    accountId: text('account_id')
      .notNull()
      .references(() => hrLeaveEntitlementAccount.id),
    lotId: text('lot_id').references(() => hrLeaveEntitlementLot.id),
    eventKey: text('event_key').notNull(),
    kind: text('kind').notNull(),
    grantedDelta: integer('granted_delta').notNull().default(0),
    reservedDelta: integer('reserved_delta').notNull().default(0),
    usedDelta: integer('used_delta').notNull().default(0),
    expiredDelta: integer('expired_delta').notNull().default(0),
    revokedDelta: integer('revoked_delta').notNull().default(0),
    transferredOutDelta: integer('transferred_out_delta').notNull().default(0),
    requestId: text('request_id').references(() => hrLeaveRequest.id),
    relatedEventId: text('related_event_id').references(
      (): AnySQLiteColumn => hrLeaveEntitlementEvent.id
    ),
    transferId: text('transfer_id'),
    description: text('description').notNull(),
    reason: text('reason').notNull(),
    snapshotJson: text('snapshot_json').notNull().default('{}'),
    actorId: text('actor_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_entitlement_event_key').on(t.companyId, t.eventKey),
    index('hr_entitlement_event_account').on(t.accountId, t.createdAt),
    check('hr_entitlement_event_json', sql`json_valid(${t.snapshotJson})`),
  ]
);
export const hrLeaveRevocation = sqliteTable(
  'hr_leave_revocation',
  {
    ...identity(),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    requestVersion: integer('request_version').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('pending'),
    requestedBy: text('requested_by').notNull(),
    requestedAt: integer('requested_at').notNull(),
    reason: text('reason').notNull(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewReason: text('review_reason'),
    snapshotJson: text('snapshot_json').notNull(),
    refundJson: text('refund_json'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_revocation_pending')
      .on(t.requestId)
      .where(sql`status = 'pending'`),
    index('hr_leave_revocation_company').on(
      t.companyId,
      t.status,
      t.requestedAt
    ),
    check(
      'hr_leave_revocation_state',
      sql`${t.version}>0 and ${t.requestVersion}>0 and ${t.status} in ('pending','approved','rejected','cancelled') and json_valid(${t.snapshotJson}) and (${t.refundJson} is null or json_valid(${t.refundJson})) and (${t.status} not in ('approved','rejected') or (${t.reviewedAt} is not null and ${t.reviewedBy} is not null))`
    ),
  ]
);
