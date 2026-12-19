import type { PayrollWindowsDetail } from '@/config/hr/payroll-windows';

import { BatchPersonIdentity } from './batch-person-identity';
import { calendarMonth, calendarRange, money, periodLabel, pt } from './common';
import { importText } from './import-copy';

export function PayrollDetailHeading({
  value: d,
}: {
  value: PayrollWindowsDetail;
}) {
  const attention =
    d.status === 'void' ||
    d.publicationStatus === 'withdrawn' ||
    ['unavailable', 'not_payable'].includes(d.currentPayment.status);
  return (
    <header className="bg-card space-y-5 rounded-2xl border p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {d.projection === 'management' ? (
            <BatchPersonIdentity
              person={{
                personId: d.personId,
                name: d.personName,
                personCode: d.personCode,
              }}
            />
          ) : (
            <p className="text-muted-foreground text-sm">{d.personName}</p>
          )}
          <h2 className="text-2xl leading-snug font-semibold break-words">
            {d.period.kind === 'legacy_month'
              ? calendarMonth(d.period.postingMonth)
              : periodLabel(d.period.startOn, d.period.endOn)}
          </h2>
          <p className="text-muted-foreground text-sm leading-6">
            {d.period.kind === 'legacy_month'
              ? importText('legacyCoverageUnknown')
              : `${pt('readability.period')}: ${calendarRange(d.period.startOn, d.period.endOn)}`}
          </p>
          <p className="text-muted-foreground text-sm">
            {pt('periodKind.' + d.period.kind)} · {pt(d.status)} ·{' '}
            {pt(d.publicationStatus)}
          </p>
        </div>
        <p
          className={`max-w-full rounded-xl border px-3 py-2 text-sm leading-6 font-medium ${attention ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-primary/20 bg-primary/5 text-foreground'}`}
        >
          {pt('readability.paymentState')}:{' '}
          {pt('paymentStatus.' + d.currentPayment.status)}
        </p>
      </div>
      <div className="grid gap-5 border-t pt-5 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className="text-muted-foreground text-sm leading-6">{pt('net')}</p>
          <p className="text-primary mt-2 text-3xl leading-tight font-semibold break-words tabular-nums sm:text-4xl">
            {money(d.totals.netCents)}
          </p>
        </div>
        {(['paid', 'outstanding'] as const).map((key) => {
          const amount =
            key === 'paid'
              ? d.currentPayment.paidCents
              : d.currentPayment.outstandingCents;
          return (
            <div key={key}>
              <p className="text-muted-foreground text-sm leading-6">
                {pt(key)}
              </p>
              <p className="mt-2 text-xl leading-snug font-semibold break-words tabular-nums">
                {amount === null ? pt('notRecorded') : money(amount)}
              </p>
            </div>
          );
        })}
      </div>
    </header>
  );
}
