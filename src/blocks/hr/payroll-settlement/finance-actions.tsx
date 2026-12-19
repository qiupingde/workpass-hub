import { useState } from 'react';

import type { PayrollSettlementPayment } from '@/config/hr/payroll-settlement';
import type { PayrollWindowsDetail as PayrollSettlementDetail } from '@/config/hr/payroll-windows';
import { Button } from '@/components/ui/button';

import { Entry, ErrorNotice, Note, Notice, pt, Select, Toggle } from './common';
import { MoneyInput } from './fields';
import { usePaymentReview } from './payment-review-candidate';
import { reviewStoragePrivacy, reviewText } from './payment-review-text';
import { usePayrollWrite } from './use-payroll';
import { validDate } from './validation';

export function PaymentForm({ value: d }: { value: PayrollSettlementDetail }) {
  const [opened, setOpened] = useState(false),
    [amount, setAmount] = useState(NaN),
    [paidOn, setDate] = useState(''),
    [method, setMethod] = useState('bank'),
    [reference, setReference] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState<unknown>();
  const ops = usePayrollWrite();
  const review = usePaymentReview();
  const candidate = review?.mode === 'enabled';
  const reviewBlocked =
    !!review &&
    (review.mode === 'checking' ||
      review.mode === 'blocked' ||
      review.unresolved ||
      review.busy);
  const available = d.currentPayment.availableToPayCents;
  if (
    !d.currentPayment.canRecordPayment ||
    d.currentPayment.status === 'unavailable' ||
    available === null
  )
    return null;
  const run = async () => {
    if (
      (review && !review.canAct()) ||
      !confirmed ||
      !validDate(paidOn) ||
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      amount > available
    )
      return;
    try {
      const data = {
        payrollId: d.id,
        version: d.version,
        amountCents: amount,
        paidOn,
        method,
        reference,
      };
      if (candidate) await review!.run('payment.review.draft', data);
      else await ops.run('payment.create', data, d.id);
      setOpened(false);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <section className="space-y-3">
      <Button
        variant="outline"
        disabled={ops.busy || ops.unresolved || reviewBlocked}
        onClick={() => setOpened(!opened)}
      >
        {candidate ? reviewText('submit') : pt('recordPayment')}
      </Button>
      {opened && (
        <div className="space-y-3 rounded border p-4">
          <Notice>
            {candidate ? reviewText('draftHelp') : pt('recordPaymentHelp')}
          </Notice>
          {candidate && <Notice>{reviewStoragePrivacy()}</Notice>}
          <MoneyInput
            label="amount"
            value={amount}
            onChange={(n) => {
              setAmount(n);
              setConfirmed(false);
            }}
          />
          <Entry
            label="paidOn"
            type="date"
            value={paidOn}
            onChange={setDate}
            required
          />
          <Select label="method" value={method} onChange={setMethod}>
            {['bank', 'cash', 'paynow', 'other'].map((x) => (
              <option key={x} value={x}>
                {pt(x)}
              </option>
            ))}
          </Select>
          <Entry label="reference" value={reference} onChange={setReference} />
          <Toggle
            checked={confirmed}
            onChange={setConfirmed}
            label={candidate ? reviewText('draftHelp') : pt('confirmPayment')}
          />
          <ErrorNotice error={error} />
          <Button
            disabled={
              !confirmed ||
              !validDate(paidOn) ||
              !Number.isSafeInteger(amount) ||
              amount <= 0 ||
              amount > available ||
              ops.busy ||
              ops.unresolved ||
              reviewBlocked
            }
            onClick={() => void run()}
          >
            {pt('confirm')}
          </Button>
        </div>
      )}
    </section>
  );
}
export function ReversePayment({
  value: p,
  payrollId,
}: {
  value: PayrollSettlementPayment;
  payrollId: string;
}) {
  const [opened, setOpened] = useState(false),
    [reason, setReason] = useState(''),
    [occurredOn, setDate] = useState(''),
    [check, setCheck] = useState(false),
    [error, setError] = useState<unknown>();
  const ops = usePayrollWrite();
  if (!p.canReverse) return null;
  return (
    <section className="space-y-3">
      <Button
        variant="outline"
        disabled={ops.busy || ops.unresolved}
        onClick={() => setOpened(!opened)}
      >
        {pt('reversePayment')}
      </Button>
      {opened && (
        <>
          <Notice>{pt('reverseHelp')}</Notice>
          <Note label="reason" value={reason} onChange={setReason} />
          <Entry
            label="paidOn"
            type="date"
            value={occurredOn}
            onChange={setDate}
          />
          <Toggle
            checked={check}
            onChange={setCheck}
            label={pt('confirmAction')}
          />
          <ErrorNotice error={error} />
          <Button
            disabled={
              !check ||
              !reason.trim() ||
              !validDate(occurredOn) ||
              ops.busy ||
              ops.unresolved
            }
            onClick={() =>
              void ops
                .run(
                  'payment.reverse',
                  { id: p.id, version: p.version, occurredOn, reason },
                  payrollId
                )
                .then(() => setOpened(false))
                .catch(setError)
            }
          >
            {pt('confirm')}
          </Button>
        </>
      )}
    </section>
  );
}
