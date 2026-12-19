/** C3D client-safe quantities. A day has two half-day ticks; it is never
 * implicitly converted to minutes. Leave coverage remains a separate measure. */
export type EntitlementUnit = 'minute' | 'day';
export type EntitlementExpiry =
  | { kind: 'none' }
  | { kind: 'calendar_year_end' }
  | { kind: 'months_after_grant'; months: number };
export interface EntitlementCarryRule {
  enabled: boolean;
  ratioBasisPoints: number;
  capTicks: number | null;
  validMonths: number;
  maxGenerations: number;
}
export interface EntitlementFundingDefinition {
  kind: 'entitlement_lots';
  unit: EntitlementUnit;
  /** Annual/monthly quantity per complete eligible period; zero for manual. */
  grantTicks: number;
  grantStartOn: string;
  automaticExpiry: EntitlementExpiry;
  carry: EntitlementCarryRule;
  manualSourceKind:
    | 'manual_confirmation'
    | 'public_holiday'
    | 'approved_ph_work';
  /** Same PH occurrence/election group cannot be credited through a new policy. */
  electionGroup: string;
  applicabilityNote: string;
}
export interface EntitlementQuantity {
  unit: EntitlementUnit;
  ticksPerUnit: 1 | 2;
  ticks: number;
}
export interface EntitlementPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface EntitlementPerson {
  id: string;
  name: string;
  personCode: string;
}
export interface EntitlementPolicyReference {
  calculationMode?: 'roster';
  id: string;
  key: string;
  code: string;
  name: string;
  nameTranslations?: Partial<
    Record<import('@/config/locale').AppLocale, string>
  >;
  revision: number;
  unit: EntitlementUnit;
  ticksPerUnit: 1 | 2;
  entitlementMode: 'manual' | 'annual' | 'monthly';
  funding: EntitlementFundingDefinition;
}
export interface EntitlementConfiguration {
  canManage: boolean;
  canReviewRevocations: boolean;
  personId: string | null;
  timezone: string;
  today: string;
  policies: EntitlementPolicyReference[];
  limits: {
    pageSize: number;
    maxPageSize: number;
    maxLotsPerOperation: number;
    maxAllocationsPerRequest: number;
    maxLegacyYears: number;
    maxAutomaticPeriods: number;
  };
}
export interface EntitlementAccountSummary {
  calculationMode?: 'roster';
  id: string;
  personId: string;
  personName: string;
  policyKey: string;
  policyName: string;
  policyNameTranslations?: Partial<
    Record<import('@/config/locale').AppLocale, string>
  >;
  unit: EntitlementUnit;
  ticksPerUnit: 1 | 2;
  version: number;
  asOf: string;
  grantedTicks: number;
  reservedTicks: number;
  usedTicks: number;
  expiredTicks: number;
  revokedTicks: number;
  transferredOutTicks: number;
  /** Eligible posted balance today; excludes future-effective and due expiry. */
  availableTicks: number;
  futureTicks: number;
  dueExpiryTicks: number;
  accrualDueTicks: number;
  settlementDueYears: number[];
  legacyPolicyKey: string | null;
  automaticGrantStartOn: string;
  canAccrue: boolean;
  canMaintain: boolean;
}
export type EntitlementSourceInput =
  | { kind: 'manual_confirmation'; reference: string }
  | { kind: 'public_holiday'; holidayOn: string }
  | { kind: 'approved_ph_work'; holidayOn: string; calculationId: string };
export interface EntitlementSourceReference {
  kind: string;
  label: string;
  businessDate: string | null;
  holidayOn: string | null;
  calculationId: string | null;
  legacyBalanceId: string | null;
  requestId: string | null;
  canOpenRecord: boolean;
  sourceCurrent: boolean | null;
  verifiedRawPhMinutes: number | null;
}
export interface EntitlementPhSourceCandidate {
  calculationId: string;
  personId: string;
  businessDate: string;
  holidayOn: string;
  verifiedRawPhMinutes: number | null;
  canSelect: boolean;
  reasonCodes: string[];
  createdAt: number;
}
export interface EntitlementLot {
  calculationMode?: 'roster';
  id: string;
  accountId: string;
  version: number;
  unit: EntitlementUnit;
  ticksPerUnit: 1 | 2;
  validFrom: string;
  expiresOn: string | null;
  grantedTicks: number;
  reservedTicks: number;
  usedTicks: number;
  expiredTicks: number;
  revokedTicks: number;
  transferredOutTicks: number;
  availableTicks: number;
  status: 'active' | 'reversed';
  parentLotId: string | null;
  carryGeneration: number;
  source: EntitlementSourceReference;
  policyRevision: number;
  createdAt: number;
  /** Manager-only; never inferred from a readable source link. */
  managementReason: string | null;
  canReverse: boolean;
}
export interface EntitlementLotDetail {
  account: EntitlementAccountSummary;
  lot: EntitlementLot;
  cycle: EntitlementCycle | null;
  applicabilityBasis: string | null;
}
export interface LegacyEntitlementPolicy {
  calculationMode?: 'roster';
  key: string;
  code: string;
  name: string;
  nameTranslations?: Partial<
    Record<import('@/config/locale').AppLocale, string>
  >;
  closedToAccountId: string | null;
  years: number[];
}
export interface EntitlementLedgerEvent {
  calculationMode?: 'roster';
  id: string;
  accountId: string;
  lotId: string | null;
  kind: string;
  unit: EntitlementUnit;
  ticksPerUnit: 1 | 2;
  grantedDelta: number;
  reservedDelta: number;
  usedDelta: number;
  expiredDelta: number;
  revokedDelta: number;
  transferredOutDelta: number;
  requestId: string | null;
  relatedEventId: string | null;
  transferId: string | null;
  createdAt: number;
  description: string;
  managementReason: string | null;
}
export interface EntitlementCycle {
  calculationMode?: 'roster';
  id: string;
  accountId: string;
  year: number;
  version: number;
  status: 'open' | 'settled';
  policyId: string;
  policyRevision: number;
  carryRule: EntitlementCarryRule;
  eligibleTicks: number | null;
  carriedTicks: number | null;
  expiredTicks: number | null;
  settledAt: number | null;
}
export interface LeaveFundingAllocation {
  /** Preview-only due accrual has no persisted lot ID; submitted history does. */
  lotId: string | null;
  pendingAccrualPeriod: string | null;
  date: string;
  ticks: number;
  validFrom: string;
  expiresOn: string | null;
}
export interface LeaveFundingProjection {
  kind: 'entitlement_lots';
  accountId: string | null;
  unit: EntitlementUnit;
  ticksPerUnit: 1 | 2;
  requiredTicks: number;
  availableTicks: number;
  postedAvailableTicks: number;
  accrualDueTicks: number;
  coverageMinutes: number;
  allocations: LeaveFundingAllocation[];
  fingerprint: string;
  blockers: string[];
}
export interface EntitlementGrantInput {
  personId: string;
  policyId: string;
  ticks: number;
  validFrom: string;
  expiresOn: string | null;
  source: EntitlementSourceInput;
  applicabilityBasis: string;
  reason: string;
}
export interface EntitlementGrantPreview {
  canConfirm: boolean;
  blockers: string[];
  fingerprint: string;
  accountId: string | null;
  person: EntitlementPerson;
  policy: EntitlementPolicyReference;
  quantity: EntitlementQuantity;
  validFrom: string;
  expiresOn: string | null;
  source: EntitlementSourceReference;
  cycle: EntitlementCycle | null;
}
export interface EntitlementAccrualInput {
  personId: string;
  policyId: string;
}
export interface EntitlementAccrualPreview {
  canApply: boolean;
  blockers: string[];
  fingerprint: string;
  accountId: string | null;
  person: EntitlementPerson;
  policy: EntitlementPolicyReference;
  asOf: string;
  totalTicks: number;
  periods: Array<{
    key: string;
    validFrom: string;
    expiresOn: string | null;
    ticks: number;
    immediatelyExpired: boolean;
  }>;
}
export interface EntitlementMaintenanceInput {
  accountId: string;
  /** Expiry at today's company-local date; optional explicit annual settlement. */
  settleYear?: number;
}
export interface EntitlementMaintenancePreview {
  canApply: boolean;
  blockers: string[];
  fingerprint: string;
  account: EntitlementAccountSummary;
  asOf: string;
  cycle: EntitlementCycle | null;
  expiryTicks: number;
  carryTicks: number;
  /** Fixed carry validity is never extended when annual settlement is late. */
  carriedImmediatelyExpiredTicks: number;
  carryValidFrom: string | null;
  carryExpiresOn: string | null;
  items: Array<{ lotId: string; expireTicks: number; carryTicks: number }>;
}
export interface LegacyEntitlementTransferInput {
  personId: string;
  legacyPolicyKey: string;
  targetPolicyId: string;
  validFrom: string;
  expiresOn: string | null;
  automaticGrantStartOn: string;
  reason: string;
}
export interface LegacyEntitlementTransferPreview {
  sourceCalculationMode?: 'roster';
  canConfirm: boolean;
  blockers: string[];
  fingerprint: string;
  person: EntitlementPerson;
  targetPolicy: EntitlementPolicyReference;
  targetAccountId: string | null;
  totalMinutes: number;
  /** All existing years plus the current year's explicitly calculated due accrual. */
  years: Array<{
    year: number;
    balanceId: string | null;
    version: number;
    availableMinutes: number;
    reservedMinutes: number;
    usedMinutes: number;
    accrualDueMinutes: number;
  }>;
  permanentlyClosesLegacyPolicyForPerson: true;
  automaticGrantStartOn: string;
  refundRule: 'original_transfer_validity';
}
export interface LeaveRevocation {
  calculationMode?: 'roster';
  segments?: Array<{
    date: string;
    businessDate: string;
    startMinute: number;
    endMinute: number;
    chargeMinutes: number;
  }>;
  quotaMode?: 'unlimited';
  id: string;
  requestId: string;
  personId: string;
  personName: string;
  version: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requestedBy: string;
  requestedAt: number;
  reason: string;
  reviewedAt: number | null;
  reviewReason: string | null;
  leaveStartOn: string;
  leaveEndOn: string;
  coverageMinutes: number | null;
  refund: EntitlementQuantity | null;
  refundDestination:
    | 'legacy_balance'
    | 'original_lots'
    | 'closed_legacy_account'
    | 'none';
  expiredRefundTicks: number | null;
  canReview: boolean;
  canCancel: boolean;
  blockers: string[];
}
export interface EntitlementMutationResult {
  id: string;
  version: number;
}
/** Original M1 submit envelope, recovered without inventing a version. */
export interface LeaveSubmitReceipt {
  id: string;
}
export type EntitlementCommand =
  | { action: 'grant.preview'; data: EntitlementGrantInput }
  | {
      action: 'grant.confirm';
      data: EntitlementGrantInput & {
        fingerprint: string;
        idempotencyKey: string;
      };
    }
  | {
      action: 'grant.reverse';
      data: {
        id: string;
        version: number;
        reason: string;
        idempotencyKey: string;
      };
    }
  | { action: 'accrual.preview'; data: EntitlementAccrualInput }
  | {
      action: 'accrual.apply';
      data: EntitlementAccrualInput & {
        fingerprint: string;
        idempotencyKey: string;
      };
    }
  | { action: 'maintenance.preview'; data: EntitlementMaintenanceInput }
  | {
      action: 'maintenance.apply';
      data: EntitlementMaintenanceInput & {
        fingerprint: string;
        reason: string;
        idempotencyKey: string;
      };
    }
  | { action: 'legacyTransfer.preview'; data: LegacyEntitlementTransferInput }
  | {
      action: 'legacyTransfer.confirm';
      data: LegacyEntitlementTransferInput & {
        fingerprint: string;
        idempotencyKey: string;
      };
    }
  | {
      action: 'revocation.request';
      data: {
        requestId: string;
        version: number;
        reason: string;
        idempotencyKey: string;
      };
    }
  | {
      action: 'revocation.review';
      data: {
        id: string;
        version: number;
        decision: 'approved' | 'rejected';
        reason: string;
        idempotencyKey: string;
      };
    }
  | {
      action: 'revocation.cancel';
      data: {
        id: string;
        version: number;
        reason: string;
        idempotencyKey: string;
      };
    };
