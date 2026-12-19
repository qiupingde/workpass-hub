import type {
  PayrollAdjustmentLine,
  PayrollAdjustmentOriginal,
  PayrollAdjustmentSettlement,
} from '@/config/hr/payroll-adjustments';

import { calendarDates, pt } from '../payroll-settlement/common';
import { systemPayrollLineKey } from '../payroll-settlement/validation';
import { WindowSummary } from '../payroll-settlement/window-fields';
import {
  amount,
  at,
  Effect,
  exactQuantity,
  Issues,
  Notice,
  Summary,
  timestamp,
} from './common';

export function Settlement({
  value,
  management,
  timezone = 'Asia/Singapore',
}: {
  value: PayrollAdjustmentSettlement;
  management: boolean;
  timezone?: string;
}) {
  return (
    <section className="space-y-3 rounded border p-4">
      <h3 className="font-semibold">{at('currentSettlement')}</h3>
      <Notice>{at('settlementHelp')}</Notice>
      {value.availability !== 'available' ? (
        <Notice>{at('settlementUnavailable')}</Notice>
      ) : (
        <Summary
          rows={[
            ...(management
              ? ([
                  [at('earned'), amount(value.earnedCents)],
                  [at('settledAdvance'), amount(value.settledAdvanceCents)],
                  [at('targetNet'), amount(value.targetNetCents)],
                  [at('netCash'), amount(value.netCashCents)],
                ] as [string, string][])
              : []),
            [at('paid'), amount(value.paidCents)],
            [at('returned'), amount(value.returnedCents)],
            [at('payable'), amount(value.payableCents)],
            [at('bankReserved'), amount(value.bankReservedCents)],
            [at('availableToPay'), amount(value.availableToPayCents)],
            [at('recoverable'), amount(value.recoverableCents)],
          ]}
        />
      )}
      <p className="text-muted-foreground text-sm">
        {at('observedAt')}: {timestamp(value.observedAt, timezone)}
      </p>
    </section>
  );
}

export function OriginalSummary({
  value,
}: {
  value: PayrollAdjustmentOriginal;
}) {
  return (
    <section className="space-y-3 rounded border p-4">
      <h3 className="font-semibold">
        {at('originalPayroll')} · {value.person.name} ·{' '}
        {value.person.personCode}
      </h3>
      <WindowSummary value={value.period} compact />
      <Summary
        rows={[
          [at('originalGross'), amount(value.frozenGrossCents)],
          [at('originalDeductions'), amount(value.frozenDeductionsCents)],
          [at('settledAdvance'), amount(value.frozenAdvanceCents)],
          [at('originalNet'), amount(value.frozenNetCents)],
        ]}
      />
      <Issues codes={value.blockerCodes} />
    </section>
  );
}

export function AdjustmentLine({
  value,
  management,
}: {
  value: PayrollAdjustmentLine;
  management: boolean;
}) {
  const systemKey = systemPayrollLineKey({
    kind: 'calculated',
    category: value.category,
    label: value.label,
  });
  return (
    <article className="space-y-3 rounded border p-4">
      <header className="flex flex-wrap justify-between gap-2">
        <strong>{systemKey ? pt(systemKey) : value.label}</strong>
        <Effect {...value.effect} />
      </header>
      <p>
        {pt('lineType.' + value.type)} · {calendarDates(value.actualDates)}
      </p>
      <p>
        {at('frozenQuantity')}: {exactQuantity(value.quantity)} {pt(value.unit)}
      </p>
      {value.rateSegments.length ? (
        value.rateSegments.map((segment, index) => (
          <section key={index} className="space-y-1 rounded border p-3 text-sm">
            <p>{calendarDates(segment.actualDates)}</p>
            <p>
              {exactQuantity(segment.quantity)} {pt(value.unit)} ×{' '}
              {amount(segment.rate.minorUnits)} /{' '}
              {exactQuantity(segment.rate.per)} {pt(value.unit)} ·{' '}
              {pt(segment.rate.rounding)}
            </p>
          </section>
        ))
      ) : (
        <Notice>{at('sourceUnavailable')}</Notice>
      )}
      {management && (
        <Summary
          rows={[
            [at('beforeAmount'), amount(value.beforeCents)],
            [at('targetAmount'), amount(value.targetCents)],
          ]}
        />
      )}
      {value.employeeExplanation && <p>{value.employeeExplanation}</p>}
    </article>
  );
}
