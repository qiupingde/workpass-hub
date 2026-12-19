import type {
  EntitlementCarryRule,
  EntitlementExpiry,
  EntitlementUnit,
} from '@/config/hr/leave-entitlements';
import type { LeaveSegmentDto, LeaveUnit } from '@/config/hr/leave-management';

export const ENTITLEMENT_MATH_LIMITS = {
  maxLots: 250,
  maxAllocations: 500,
  maxRequestDates: 31,
  maxAutomaticPeriods: 2400,
  maxQuantityTicks: 2147483647,
} as const;
export type EntitlementMathCode =
  | 'entitlement_invalid_input'
  | 'entitlement_unit_mismatch'
  | 'entitlement_capacity'
  | 'entitlement_insufficient'
  | 'entitlement_cycle_required'
  | 'entitlement_cycle_settled';
export interface EntitlementMathLot {
  /** Stable persisted lot ID or explicit preview-only automatic period key. */
  key: string;
  unit: EntitlementUnit;
  validFrom: string;
  expiresOn: string | null;
  grantedTicks: number;
  reservedTicks: number;
  usedTicks: number;
  expiredTicks: number;
  revokedTicks: number;
  transferredOutTicks: number;
  status: 'active' | 'reversed';
  carryGeneration: number;
}
export interface EntitlementMathCycle {
  year: number;
  status: 'open' | 'settled';
  rule: EntitlementCarryRule;
}
export interface FundingChargeInput {
  unit: EntitlementUnit;
  requestUnit: LeaveUnit;
  dailyMinutes: number;
  segments: LeaveSegmentDto[];
}
export interface FundingCharge {
  unit: EntitlementUnit;
  requiredTicks: number;
  coverageMinutes: number;
  segments: Array<{ date: string; ticks: number; coverageMinutes: number }>;
}
export interface FundingAllocationInput {
  charge: FundingCharge;
  asOf: string;
  lots: EntitlementMathLot[];
}
export interface FundingAllocationPlan {
  requiredTicks: number;
  availableTicks: number;
  allocations: Array<{ lotKey: string; date: string; ticks: number }>;
}
export interface FundingRefundInput {
  unit: EntitlementUnit;
  asOf: string;
  mode: 'release_reserved' | 'reverse_used';
  lots: EntitlementMathLot[];
  /** Annual cycles of the account. A December 31 lot whose cycle is still
   * open keeps refunded ticks available for that cycle's settlement. */
  cycles: EntitlementMathCycle[];
  allocations: Array<{ lotKey: string; ticks: number }>;
}
export interface FundingRefundPlan {
  refundedTicks: number;
  availableRefundTicks: number;
  expiredRefundTicks: number;
  deltas: Array<{
    lotKey: string;
    reservedDelta: number;
    usedDelta: number;
    expiredDelta: number;
  }>;
}
export interface EntitlementMaintenanceMathInput {
  unit: EntitlementUnit;
  asOf: string;
  lots: EntitlementMathLot[];
  cycles: EntitlementMathCycle[];
  settleYear?: number;
}
export interface EntitlementMaintenanceMathPlan {
  expiryTicks: number;
  carryTicks: number;
  carriedImmediatelyExpiredTicks: number;
  carryValidFrom: string | null;
  carryExpiresOn: string | null;
  settlementYear: number | null;
  settlementEligibleTicks: number | null;
  otherSettlementDueYears: number[];
  items: Array<{ lotKey: string; expireTicks: number; carryTicks: number }>;
  children: Array<{
    parentLotKey: string;
    ticks: number;
    carryGeneration: number;
    validFrom: string;
    expiresOn: string;
    immediatelyExpired: boolean;
  }>;
}
export interface EntitlementEmploymentPeriod {
  startOn: string;
  endOn: string | null;
}
export interface EntitlementAutomaticInput {
  unit: EntitlementUnit;
  mode: 'manual' | 'annual' | 'monthly';
  grantTicks: number;
  grantStartOn: string;
  accountStartOn: string;
  asOf: string;
  expiry: EntitlementExpiry;
  employment: EntitlementEmploymentPeriod[];
  /** All prior period claim keys, including reversed/expired grants. */
  postedPeriodKeys: string[];
  cycles: EntitlementMathCycle[];
}
export interface EntitlementAutomaticPlan {
  totalTicks: number;
  periods: Array<{
    key: string;
    validFrom: string;
    expiresOn: string | null;
    ticks: number;
    /** Expired mid-year credits post grant and expiry together. December 31
     * credits await the explicit annual cycle, even when already unavailable. */
    immediatelyExpired: boolean;
  }>;
}
