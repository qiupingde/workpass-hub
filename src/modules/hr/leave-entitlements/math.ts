/** Pure entitlement arithmetic. Callers own authorization, current source and
 * policy validation, exact fingerprinting, and the single atomic persistence. */
export {
  entitlementTicksPerUnit,
  entitlementExpiryOn,
  EntitlementMathError,
} from './math-shared';
export {
  chargeLeaveFunding,
  allocateLeaveFunding,
  refundLeaveFunding,
} from './math-funding';
export { planEntitlementMaintenance } from './math-maintenance';
export { planAutomaticEntitlements } from './math-automatic';
