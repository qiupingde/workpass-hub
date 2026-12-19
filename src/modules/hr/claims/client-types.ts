import type { ClaimDisplayProjection } from './configured-text';
import type { Policy } from './types';

export interface ClaimReadCapabilities {
  edit: boolean;
  discardDraft?: boolean;
  discardUpload?: boolean;
  submit: boolean;
  withdraw: boolean;
  review: boolean;
  refreshPolicy: boolean;
}
export interface ClaimAllocationProjection {
  id: string;
  sourceKind: 'payroll' | 'expense';
  sourceId: string;
  sourceVersion: number;
  amountCents: number;
  currency: string;
  state: 'reserved' | 'paid' | 'released';
  evidenceId: string | null;
  evidenceAvailable: boolean;
  version: number;
}
export interface ClaimCategoryProjection {
  category: string;
  policyId: string;
  policyRevision: number;
  currency: string;
  definition: Policy;
  display: ClaimDisplayProjection;
}
export interface ClaimConfigurationProjection {
  personId: string | null;
  capabilities: {
    create: boolean;
    readOwn: boolean;
    review: boolean;
    readPending: boolean;
    pendingPagination: boolean;
    ownPagination: boolean;
    financePagination: boolean;
    managePolicies: boolean;
    pay: boolean;
  };
  categories: ClaimCategoryProjection[];
}
