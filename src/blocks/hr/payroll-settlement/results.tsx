import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { PayrollDeductionDayResult } from '@/config/hr/payroll-calculation';
import type {
  PayrollSettlementLeaveSnapshot,
  PayrollSettlementLine,
  PayrollSettlementPolicyReference,
  PayrollSettlementSourceRow,
  PayrollSettlementTimeProvenance,
  PayrollSettlementTimeSlice,
  PayrollSettlementTotals,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowsLine } from '@/config/hr/payroll-windows';
import type { WorkQuantityBuckets } from '@/config/hr/work-quantities';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { buttonVariants } from '@/components/ui/button';

import { ExactLeave } from '../leave-entitlements/source-record';
import { SourceRows } from '../work-quantities/sources';
import { claimPickerText } from './claim-picker-copy';
import {
  calendarDate,
  calendarDates,
  clockMinute,
  exactQuantity,
  Issues,
  money,
  Notice,
  pt,
  Summary,
  timestamp,
} from './common';
import type { PayrollContext } from './use-payroll';
import { systemPayrollLineKey, systemPayrollSourceKey } from './validation';
import { WindowRounding } from './window-results';

export function Totals({ value: v }: { value: PayrollSettlementTotals }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[
        [pt('gross'), money(v.grossCents)],
        [pt('otherDeductions'), money(v.otherDeductionsCents)],
        [pt('advanceDeduction'), money(v.allocatedCents)],
        [pt('net'), money(v.netCents)],
      ].map(([label, value]) => (
        <div key={label} className="bg-card min-w-0 rounded-xl border p-4">
          <dt className="text-muted-foreground text-sm leading-6">{label}</dt>
          <dd className="mt-3 text-right text-lg font-semibold tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function Buckets({ value }: { value: WorkQuantityBuckets | null }) {
  return value ? (
    <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">
      {Object.entries(value).map(([k, v]) => (
        <div key={k}>
          <dt>{pt(k)}</dt>
          <dd>
            {v} {pt('minute')}
          </dd>
        </div>
      ))}
    </dl>
  ) : (
    <Notice>{pt('notRecorded')}</Notice>
  );
}
export function PolicyReference({
  value: p,
  showAppliedDates = true,
}: {
  value: PayrollSettlementPolicyReference;
  showAppliedDates?: boolean;
}) {
  return (
    <details className="rounded border p-3 text-sm">
      <summary>
        {p.name} · v{p.revision} · {calendarDate(p.effectiveFrom)} –
        {p.effectiveUntil ? calendarDate(p.effectiveUntil) : pt('openEnded')}
      </summary>
      <div className="space-y-3 pt-3">
        <p>
          {pt(p.timeBasis)} · {pt(p.actualDateAllocation)}
        </p>
        {p.rosterUnpaid && <Notice>{pt('rosterUnpaidPresetHelp')}</Notice>}
        {showAppliedDates && (
          <p>
            {pt('appliedDates')}: {calendarDates(p.appliedDates)}
          </p>
        )}
        {p.base.kind === 'monthly_salary' ? (
          <p>
            {pt('monthly_salary')}: {money(p.base.amountCents)} ·{' '}
            {pt('calendar_days')} · {pt(p.base.rounding)}
          </p>
        ) : (
          <p>
            {pt('normal_time')}: {money(p.base.rate.minorUnits)} /{' '}
            {exactQuantity(p.base.rate.per)} {pt(p.base.unit)} ·{' '}
            {pt(p.base.rate.rounding)}
          </p>
        )}
        {p.premiumRates.map((r) => (
          <p key={r.bucket}>
            {pt(r.bucket)}: {money(r.rate.minorUnits)} /{' '}
            {exactQuantity(r.rate.per)} {pt(r.unit)} · {pt(r.rate.rounding)}
          </p>
        ))}
        {p.deductions.kind === 'explicit_coverage' && (
          <>
            <p>{pt('deductionHelp')}</p>
            {(['unpaidLeave', 'absence'] as const).map((k) => {
              const x =
                p.deductions.kind === 'explicit_coverage'
                  ? p.deductions[k]
                  : null;
              return (
                x && (
                  <p key={k}>
                    {pt(k)}:{' '}
                    {x.enabled && x.rate
                      ? money(x.rate.minorUnits) +
                        ' / ' +
                        exactQuantity(x.rate.per) +
                        ' ' +
                        pt(
                          p.deductions.kind === 'explicit_coverage'
                            ? p.deductions.unit
                            : 'minute'
                        )
                      : pt('disabled')}
                  </p>
                )
              );
            })}
            <p>
              {pt('normalAdjustment')}: {pt(p.deductions.normalAdjustment.kind)}
            </p>
            {p.deductions.normalAdjustment.kind === 'deduct_with_rate' && (
              <p>
                {money(p.deductions.normalAdjustment.rate.minorUnits)} /{' '}
                {exactQuantity(p.deductions.normalAdjustment.rate.per)}{' '}
                {pt(p.deductions.unit)}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}
export function LineCard({
  value: v,
}: {
  value: PayrollSettlementLine | PayrollWindowsLine;
}) {
  const systemKey = systemPayrollLineKey(v);
  const isClaimLine =
    v.kind === 'calculated' && v.systemLabel === 'expense_claim';
  const label = isClaimLine
    ? claimPickerText('approvedClaim')
    : systemKey
      ? pt(systemKey)
      : v.kind === 'calculated'
        ? configuredText(v.label, v.labelTranslations, getLocale())
        : v.label;
  const rounding = 'windowRounding' in v ? v.windowRounding : null;
  return (
    <article className="bg-card space-y-3 rounded-xl border p-4 sm:p-5">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <strong className="min-w-0 leading-6 break-words">{label}</strong>
        <span className="text-right text-lg font-semibold tabular-nums">
          {money(v.amountCents)}
        </span>
      </header>
      <p className="text-muted-foreground text-sm">
        {pt('lineType.' + v.type)} · {pt(v.category)}
      </p>
      {v.kind === 'legacy_manual' ? (
        <Notice>{pt('legacyHelp')}</Notice>
      ) : (
        <details className="rounded-lg border p-3 text-sm">
          <summary>{pt('lineExplanation')}</summary>
          <div className="space-y-3 pt-3">
            <p>
              {exactQuantity(v.quantity)} {pt(v.unit)} ×{' '}
              {money(v.rate.minorUnits)} / {exactQuantity(v.rate.per)}{' '}
              {pt(v.unit)}
            </p>
            <Summary
              rows={[
                [pt('quantity'), exactQuantity(v.quantity) + ' ' + pt(v.unit)],
                [
                  pt('rateAmount'),
                  money(v.rate.minorUnits) +
                    ' / ' +
                    exactQuantity(v.rate.per) +
                    ' ' +
                    pt(v.unit),
                ],
                [pt('rounding'), pt(v.rounding)],
                [pt('exactMinorUnits'), exactQuantity(v.exactMinorUnits)],
                [pt('sourceCount'), v.sourceCount],
                [pt('actualDates'), calendarDates(v.actualDates)],
              ]}
            />
            {v.policyReferences.map((p) => (
              <PolicyReference key={p.id} value={p} />
            ))}
            {rounding && <WindowRounding value={rounding} />}
          </div>
        </details>
      )}
      {v.employeeExplanation && (
        <p>
          {(systemKey || isClaimLine) && v.employeeExplanation === v.label
            ? label
            : v.employeeExplanation}
        </p>
      )}
      {v.managementReason && (
        <p className="text-muted-foreground">
          {pt('managementReason')}: {v.managementReason}
        </p>
      )}
    </article>
  );
}
export function SourceCard({
  ctx,
  value: v,
}: {
  ctx: PayrollContext;
  value: PayrollSettlementSourceRow;
}) {
  const r = v.reference;
  const sourceKey = systemPayrollSourceKey(r);
  return (
    <article className="space-y-3 rounded border p-4">
      <h4>
        {r.kind === 'expense_claim' ? (
          claimPickerText('approvedClaim')
        ) : (
          <>
            {pt('source.' + r.kind)} · {sourceKey ? pt(sourceKey) : r.label}
          </>
        )}
      </h4>
      <p>
        {pt(v.adopted ? 'adopted' : 'notAdopted')} ·{' '}
        {calendarDate(r.businessDate ?? r.actualDates[0])}
      </p>
      <details className="rounded border p-3 text-sm">
        <summary>{pt('sourceExplanation')}</summary>
        <div className="space-y-3 pt-3">
          <Summary
            rows={[
              [pt('businessDate'), calendarDate(r.businessDate)],
              [pt('actualDates'), calendarDates(r.actualDates)],
              [pt('adoption'), pt(v.adopted ? 'adopted' : 'notAdopted')],
              [
                pt('quantity'),
                v.quantity
                  ? exactQuantity(v.quantity) +
                    ' ' +
                    pt(v.quantityUnit ?? 'notRecorded')
                  : pt('notRecorded'),
              ],
            ]}
          />
          {v.canonicalMinutes && (
            <p>
              {pt('canonical')}: {pt('normal')} {v.canonicalMinutes.normal} ·{' '}
              {pt('canonical_overtime')} {v.canonicalMinutes.overtime}{' '}
              {pt('minute')}
            </p>
          )}
          {v.selectedMinutes && (
            <>
              <p>{pt('selectedMinutes')}</p>
              <Buckets value={v.selectedMinutes} />
            </>
          )}
        </div>
      </details>
      <Issues codes={v.issueCodes} />
      {r.canOpenRecord &&
      r.id &&
      ['timesheet', 'attendance_calculation'].includes(r.kind) ? (
        <SourceRows
          ctx={ctx}
          items={[
            {
              type:
                r.kind === 'timesheet' ? 'timesheet' : 'attendance_calculation',
              version: r.version,
              id: r.id,
              date: r.businessDate ?? r.actualDates[0] ?? '',
              canOpen: true,
            },
          ]}
        />
      ) : r.canOpenRecord && r.id && r.kind === 'quantity_statement' ? (
        <Link
          className={buttonVariants({ variant: 'outline' })}
          href={
            '/hr-work-quantities?' +
            new URLSearchParams({ companyId: ctx.companyId, statementId: r.id })
          }
        >
          {pt('openSource')}
        </Link>
      ) : r.canOpenRecord &&
        r.id &&
        r.kind === 'leave' &&
        r.leaveDetailScope ? (
        <LeaveSource ctx={ctx} id={r.id} scope={r.leaveDetailScope} />
      ) : (
        <Notice>{pt('sourceSummaryOnly')}</Notice>
      )}
    </article>
  );
}
export function Coverage({ rows }: { rows: PayrollDeductionDayResult[] }) {
  return rows.length ? (
    <details className="space-y-3 rounded border p-4">
      <summary>{pt('coverage')}</summary>
      {rows.map((x) => (
        <section key={x.date} className="space-y-3 py-3">
          <h4>{calendarDate(x.date)}</h4>
          <Summary
            rows={[
              [pt('unpaidLeave'), x.unpaidMinutes],
              [pt('originalAbsence'), x.originalAbsenceMinutes],
              [pt('overlapRemoved'), x.overlapRemovedMinutes],
              [pt('absence'), x.absenceMinutes],
              [pt('totalDeductible'), x.totalDeductibleMinutes],
            ]}
          />
          {x.slices.map((s, i) => (
            <p key={i}>
              {clockMinute(s.startMinute)}–{clockMinute(s.endMinute)} ·{' '}
              {pt(s.kind)}
            </p>
          ))}
        </section>
      ))}
    </details>
  ) : null;
}
export function ProvenanceCard({
  value: v,
}: {
  value: PayrollSettlementTimeProvenance;
}) {
  return (
    <article className="space-y-4 rounded border p-4">
      <h3>
        {calendarDate(v.businessDate)} · {pt(v.basis)}
      </h3>
      <Notice>{pt('provenanceHelp')}</Notice>
      <p>
        {pt(v.allocation)} · {calendarDates(v.completeActualDates)}
      </p>
      <PolicyReference value={v.anchorPolicy} />
      {(
        [
          'raw',
          'counted',
          'adjustmentBefore',
          'adjustmentRemaining',
          'deduction',
          'allocatedBefore',
          'allocatedAfter',
        ] as const
      ).map((k) => (
        <div key={k}>
          <h4 className="font-medium">{pt(k)}</h4>
          <Buckets value={v.fullDay[k]} />
        </div>
      ))}
      <details>
        <summary>
          {pt('completeReferences')} · {v.completeTimesheetReferences.length}
        </summary>
        {v.completeTimesheetReferences.map((x) => (
          <p key={x.id} className="text-sm break-all">
            {calendarDate(x.date)} · {x.id} · v{x.version}
          </p>
        ))}
      </details>
      {v.policyReferences.map((x) => (
        <PolicyReference key={x.id} value={x} />
      ))}
    </article>
  );
}
export function SliceCard({ value: v }: { value: PayrollSettlementTimeSlice }) {
  return (
    <article className="space-y-3 rounded border p-4">
      <h4>
        {calendarDate(v.actualDate)} · {clockMinute(v.startMinute)}–
        {clockMinute(v.endMinute)}
      </h4>
      <Notice>
        {pt(v.includedInPeriod ? 'includedInPeriod' : 'outsidePeriod')}
      </Notice>
      <p>
        {pt('businessDate')}: {calendarDate(v.businessDate)}
      </p>
      <p>{pt('before')}</p>
      <Buckets value={v.before} />
      <p>{pt('deduction')}</p>
      <Buckets value={v.deduction} />
      <p>{pt('after')}</p>
      <Buckets value={v.after} />
    </article>
  );
}
export function LeaveSnapshot({
  value: v,
  timezone = 'Asia/Singapore',
}: {
  value: PayrollSettlementLeaveSnapshot | null;
  timezone?: string;
}) {
  return !v ? (
    <Notice>{pt('noLeaveSnapshot')}</Notice>
  ) : (
    <section className="space-y-3">
      <h3>{pt('leaveSnapshot')}</h3>
      <Notice>
        {pt('leaveSnapshotHelp')} · {timestamp(v.asOf, timezone)} ·{' '}
        {calendarDate(v.effectiveDate)}
      </Notice>
      {v.balances.map((b, i) => {
        const quantity = (n: number | null) =>
          (n === null
            ? pt('unknown')
            : exactQuantity({ numerator: n, denominator: b.ticksPerUnit })) +
          ' ' +
          pt(b.unit);
        const shared: [string, React.ReactNode][] = [
          [pt('granted'), quantity(b.grantedTicks)],
          [pt('reserved'), quantity(b.reservedTicks)],
          [pt('used'), quantity(b.usedTicks)],
          [pt('available'), quantity(b.availableTicks)],
          [pt('accrualDue'), quantity(b.accrualDueTicks)],
        ];
        return (
          <article
            key={b.policyKey + i}
            className="space-y-3 rounded border p-4"
          >
            <h4>
              {configuredText(
                b.policyName.trim() || b.policyKey,
                b.policyNameTranslations,
                getLocale()
              )}{' '}
              · {pt(b.fundingKind)}
            </h4>
            {!b.includedInAvailable && <Notice>{pt('closedExcluded')}</Notice>}
            {b.accrualDueIssueCode && <Notice>{pt('accrualUnknown')}</Notice>}
            <Summary
              rows={
                b.fundingKind === 'entitlement_lots'
                  ? [
                      ...shared,
                      [pt('expired'), quantity(b.expiredTicks)],
                      [pt('revoked'), quantity(b.revokedTicks)],
                      [pt('transferredOut'), quantity(b.transferredOutTicks)],
                      [pt('future'), quantity(b.futureTicks)],
                      [pt('dueExpiry'), quantity(b.dueExpiryTicks)],
                      [pt('settlementDue'), b.settlementDueYears.join(', ')],
                    ]
                  : [
                      ...shared,
                      [pt('year'), b.year],
                      [pt('accrued'), quantity(b.accruedTicks)],
                      [pt('adjusted'), quantity(b.adjustedTicks)],
                    ]
              }
            />
          </article>
        );
      })}
    </section>
  );
}

function LeaveSource({
  ctx,
  id,
  scope,
}: {
  ctx: PayrollContext;
  id: string;
  scope: 'mine' | 'review';
}) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="rounded border p-3"
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>{pt('openSource')}</summary>
      {opened && <ExactLeave ctx={ctx} id={id} scope={scope} />}
    </details>
  );
}
