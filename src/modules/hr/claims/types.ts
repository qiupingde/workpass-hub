import type { SQL } from 'drizzle-orm';

import type { AtomicStep } from '@/core/db/atomic';
import type {
  LanguagePolicy,
  PublishedText,
  ReviewEvidence,
  TextScope,
} from '@/lib/configured-text/core';

export type ClaimPermission =
  | 'claim.submit'
  | 'claim.proxy'
  | 'claim.review'
  | 'claim.policy.manage'
  | 'claim.pay'
  | 'claim.read';
export interface Actor {
  companyId: string;
  userId: string;
}
export interface PaymentPlan {
  guards: AtomicStep[];
  steps: (q: any) => AtomicStep[];
}
export interface Authority {
  /** Must resolve membership/person/effective permissions server-side and return commit-time CAS guards. */
  authorize(
    actor: Actor,
    permission: ClaimPermission,
    personId?: string
  ): Promise<{
    personId: string | null;
    guards: AtomicStep[];
    viewerEpoch: string;
  }>;
  /** Trusted SQL scope for pending-list pagination; never derived from request data. */
  pendingScope?(
    actor: Actor
  ): Promise<{ filter: SQL; guards: AtomicStep[]; viewerEpoch: string }>;
  /** Trusted current tenant policy and exact persisted/authorized review, guarded with publication. */
  configurationText(
    actor: Actor,
    scope: TextScope
  ): Promise<{
    policy: LanguagePolicy;
    review: ReviewEvidence;
    guards: AtomicStep[];
  }>;
  subject(
    actor: Actor,
    personId: string
  ): Promise<{
    userId: string;
    eligibleFrom: string;
    eligibleTo: string | null;
    guards: AtomicStep[];
  }>;
  /** Private object has been received, MIME sniffed, hashed and scanned by server. Never a client DTO. */
  attachment(
    actor: Actor,
    token: string,
    requestId: string
  ): Promise<{
    storageKey: string;
    sha256: string;
    mimeType: string;
    bytes: number;
    guards: AtomicStep[];
  }>;
  /** An OCR suggestion must come from a persisted recognition job bound to this claim and these private receipts. */
  ocrSuggestion(
    actor: Actor,
    requestId: string,
    suggestionId: string,
    attachmentIds: string[]
  ): Promise<AtomicStep[]>;
  /** Trusted adapter rechecks the persisted payroll/separate payment and immutable evidence in the same atomic batch. */
  payment(
    actor: Actor,
    input: {
      sourceKind: 'payroll' | 'expense';
      sourceId: string;
      sourceVersion: number;
      claimRequestId: string;
      allocationId: string;
      personId: string;
      currency: string;
      amountCents: number;
      phase: 'reserve' | 'confirm' | 'release';
      evidenceId?: string;
    }
  ): Promise<PaymentPlan>;
}
export type Limit =
  | { mode: 'unset' }
  | { mode: 'unlimited' }
  | { mode: 'limited'; cents: number };
export interface Policy {
  name: string;
  nameText?: PublishedText;
  instructionsText?: PublishedText;
  currency: string;
  perClaim: Limit;
  monthly: Limit;
  yearly: Limit;
  prorate: boolean;
  receiptRequired: boolean;
  mode: 'receipt' | 'mileage';
  mileageRateCentsPerKm?: number;
}
export interface Receipt {
  occurredOn: string;
  merchant: string;
  receiptNumber: string;
  originalCurrency: string;
  originalCents: number;
  entryMode: 'manual' | 'ocr_confirmed';
  ocrSuggestionId?: string;
  confirmedFields: boolean;
  fx?: {
    numerator: number;
    denominator: number;
    confirmed: boolean;
    reference: string;
  };
  attachmentIds: string[];
}
export interface Draft {
  receipts: Receipt[];
  purpose: string;
  mileage?: { meters: number; occurredOn: string; route: string };
  duplicateAcknowledgment?: string;
}
export interface Reservation {
  quotaId: string;
  bucket: string;
  amountCents: number;
  limitCents: number | null;
}
export class ClaimError extends Error {
  constructor(
    public code: string,
    public status = 400
  ) {
    super(code);
  }
}
