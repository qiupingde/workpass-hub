import type { PayrollSettlementCurrentPayment } from '@/config/hr/payroll-settlement';

import { amount, at } from '../payroll-adjustments/common';
import { Notice, pt, Summary, timestamp } from './common';

export function PayrollCurrentPayment({
  value,
  timezone = 'Asia/Singapore',
  legacy = false,
}: {
  value: PayrollSettlementCurrentPayment;
  timezone?: string;
  legacy?: boolean;
}) {
  return (
    <section className="space-y-3 rounded border p-4">
      <h3>{pt('currentPayment')}</h3>
      <Notice>{pt(legacy ? 'legacyPaymentHelp' : 'paymentHelp')}</Notice>
      {value.status === 'unavailable' ? (
        <Notice>{at('settlementUnavailable')}</Notice>
      ) : (
        <Summary
          rows={[
            [pt('status'), pt('paymentStatus.' + value.status)],
            [pt('paid'), amount(value.paidCents)],
            [pt('bankReserved'), amount(value.bankReservedCents)],
            [pt('outstanding'), amount(value.outstandingCents)],
            [pt('availableToPay'), amount(value.availableToPayCents)],
          ]}
        />
      )}
      <p className="text-muted-foreground text-sm">
        {pt('observedAt')}: {timestamp(value.observedAt, timezone)}
      </p>
    </section>
  );
}
