import type { ReactNode } from 'react';

// Build-time replacement: never access browser storage or candidate APIs.
export function PaymentReviewProvider({ children }: { children: ReactNode }) {
  return children;
}

export function usePaymentReview() {
  return null;
}

export function PaymentReviewPanel() {
  return null;
}
