import { useState } from 'react';

import type {
  PayrollAdjustmentCashReturn,
  PayrollAdjustmentDetail,
} from '@/config/hr/payroll-adjustments';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { parseMoney, validDate } from '../payroll-settlement/validation';
import {
  amount,
  at,
  Entry,
  ErrorNotice,
  Field,
  Note,
  Notice,
  Select,
  Toggle,
} from './common';
import { useAdjustmentWrite } from './use-adjustments';

export function CashReturnForm({ value }: { value: PayrollAdjustmentDetail }) {
  const [opened, setOpened] = useState(false),
    [amountText, setAmount] = useState(''),
    [occurredOn, setDate] = useState(''),
    [method, setMethod] =
      useState<PayrollAdjustmentCashReturn['method']>('bank_transfer'),
    [reference, setReference] = useState(''),
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState<Error | null>(null);
  const ops = useAdjustmentWrite(),
    current = value.currentSettlement,
    cents = parseMoney(amountText);
  if (
    current.availability !== 'available' ||
    !current.canRecordReturn ||
    current.version === null ||
    current.recoverableCents === null
  )
    return null;
  const valid =
    cents !== null &&
    cents > 0 &&
    cents <= current.recoverableCents &&
    validDate(occurredOn) &&
    !!reason.trim();
  return (
    <section className="space-y-3">
      <Button
        variant="outline"
        disabled={ops.busy || ops.unresolved}
        onClick={() => setOpened(!opened)}
      >
        {at('recordCashReturn')}
      </Button>
      {opened && (
        <section className="space-y-3 rounded border p-4">
          <Notice>{at('cashReturnHelp')}</Notice>
          <p>
            {at('recoverable')}: {amount(current.recoverableCents)}
          </p>
          <Field label={at('amount')}>
            <Input
              inputMode="decimal"
              value={amountText}
              onChange={(e) => {
                setAmount(e.target.value);
                setConfirmed(false);
              }}
              required
            />
          </Field>
          <Entry
            label="occurredOn"
            type="date"
            value={occurredOn}
            onChange={(date) => {
              setDate(date);
              setConfirmed(false);
            }}
            required
          />
          <Select
            label="method"
            value={method}
            onChange={(method) => {
              setMethod(method as PayrollAdjustmentCashReturn['method']);
              setConfirmed(false);
            }}
          >
            {(['cash', 'bank_transfer', 'other'] as const).map((method) => (
              <option key={method} value={method}>
                {at('method.' + method)}
              </option>
            ))}
          </Select>
          <Entry
            label="reference"
            maxLength={200}
            value={reference}
            onChange={(reference) => {
              setReference(reference);
              setConfirmed(false);
            }}
          />
          <Note
            label="reason"
            value={reason}
            onChange={(reason) => {
              setReason(reason);
              setConfirmed(false);
            }}
          />
          <Toggle
            checked={confirmed}
            onChange={setConfirmed}
            label={at('confirmActualCashReturn')}
          />
          <ErrorNotice error={error} />
          <Button
            disabled={!valid || !confirmed || ops.busy || ops.unresolved}
            onClick={() => {
              if (!valid || cents === null) return;
              void ops
                .run(
                  'cashReturn.create',
                  {
                    caseId: value.id,
                    lineageVersion: current.version,
                    amountCents: cents,
                    occurredOn,
                    method,
                    reference,
                    reason,
                  },
                  value.id
                )
                .then(() => setOpened(false))
                .catch((e: unknown) =>
                  setError(e instanceof Error ? e : Error(at('requestFailed')))
                );
            }}
          >
            {at('confirm')}
          </Button>
        </section>
      )}
    </section>
  );
}

export function ReverseCashReturn({
  value,
  lineageVersion,
}: {
  value: PayrollAdjustmentCashReturn;
  lineageVersion: number | null;
}) {
  const [opened, setOpened] = useState(false),
    [reason, setReason] = useState(''),
    [occurredOn, setDate] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState<Error | null>(null);
  const ops = useAdjustmentWrite();
  if (!value.canReverse || lineageVersion === null) return null;
  const valid = validDate(occurredOn) && !!reason.trim();
  return (
    <section className="space-y-3">
      <Button
        variant="outline"
        disabled={ops.busy || ops.unresolved}
        onClick={() => setOpened(!opened)}
      >
        {at('reverseCashReturn')}
      </Button>
      {opened && (
        <section className="space-y-3 rounded border p-4">
          <Notice>{at('reverseReturnHelp')}</Notice>
          <p>
            {at('amount')}: {amount(value.amountCents)} · {value.occurredOn}
          </p>
          <Entry
            label="occurredOn"
            type="date"
            value={occurredOn}
            onChange={(date) => {
              setDate(date);
              setConfirmed(false);
            }}
            required
          />
          <Note
            label="reason"
            value={reason}
            onChange={(reason) => {
              setReason(reason);
              setConfirmed(false);
            }}
          />
          <Toggle
            checked={confirmed}
            onChange={setConfirmed}
            label={at('confirmAction')}
          />
          <ErrorNotice error={error} />
          <Button
            disabled={!valid || !confirmed || ops.busy || ops.unresolved}
            onClick={() => {
              if (!valid) return;
              void ops
                .run(
                  'cashReturn.reverse',
                  {
                    id: value.id,
                    version: value.version,
                    lineageVersion,
                    occurredOn,
                    reason,
                  },
                  value.caseId
                )
                .then(() => setOpened(false))
                .catch((e: unknown) =>
                  setError(e instanceof Error ? e : Error(at('requestFailed')))
                );
            }}
          >
            {at('confirm')}
          </Button>
        </section>
      )}
    </section>
  );
}
