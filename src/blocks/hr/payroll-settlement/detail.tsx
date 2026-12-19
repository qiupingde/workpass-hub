import { useState } from 'react';

import type {
  PayrollSettlementConfiguration,
  PayrollSettlementScope,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowsDetail } from '@/config/hr/payroll-windows';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { at } from '../payroll-adjustments/common';
import { Settlement } from '../payroll-adjustments/results';
import { t } from '../workspace/helpers';
import { AdvanceAllocation } from './advance-allocation';
import { CalculationHistory } from './calculation-history';
import { Field, Issues, Notice, pt, QueryBody, selectClass } from './common';
import { PayrollDetailHeading } from './detail-heading';
import { PayrollDetailOverview } from './detail-overview';
import { DetailPages } from './detail-pages';
import { PaymentForm } from './finance-actions';
import { HistoricalAllocations } from './historical-allocations';
import { NormalWindowProjectWage } from './normal-project-wage';
import { NormalTimeReadiness } from './normal-time-readiness';
import { PayrollPreview } from './preview';
import { ProjectSalaryAllocation } from './project-salary-allocation';
import { LeaveSnapshot } from './results';
import { usePayrollQuery, type PayrollContext } from './use-payroll';
import { WindowDetailPages } from './window-results';

type EvidenceView =
  | 'sources'
  | 'timeProvenances'
  | 'timeSlices'
  | 'allocations'
  | 'leave'
  | 'history'
  | 'roundingAllocations'
  | 'deferredAllowances';

const printUnavailable: Record<string, string> = {
  en: 'This payslip cannot currently be printed. Please contact HR.',
  zh: '此工资条暂不支持打印，请联系 HR。',
  bn: 'এই বেতন বিবরণী এখন প্রিন্ট করা যাচ্ছে না। অনুগ্রহ করে HR-এর সাথে যোগাযোগ করুন।',
  ms: 'Penyata gaji ini belum boleh dicetak. Sila hubungi HR.',
  th: 'ยังไม่สามารถพิมพ์สลิปนี้ได้ โปรดติดต่อฝ่ายบุคคล',
  hi: 'यह वेतन पर्ची अभी प्रिंट नहीं की जा सकती। कृपया HR से संपर्क करें।',
  my: 'ဤလစာရှင်းတမ်းကို လောလောဆယ် ပရင့်ထုတ်၍မရပါ။ HR ကို ဆက်သွယ်ပါ။',
  ta: 'இந்த ஊதிய விவரத்தை தற்போது அச்சிட முடியாது. HR-ஐ தொடர்புகொள்ளவும்.',
};
const closePayslip: Record<string, string> = {
  en: 'Close payslip',
  zh: '关闭工资单',
  bn: 'বেতন বিবরণী বন্ধ করুন',
  ms: 'Tutup penyata gaji',
  th: 'ปิดสลิปเงินเดือน',
  hi: 'वेतन पर्ची बंद करें',
  my: 'လစာရှင်းတမ်းကို ပိတ်ရန်',
  ta: 'ஊதிய விவரத்தை மூடு',
};

function useDetailNavigation() {
  const [primary, setPrimary] = useState<'overview' | 'lines' | 'payments'>(
    'overview'
  );
  const [evidence, setEvidence] = useState<EvidenceView>('leave');
  const [expanded, setExpanded] = useState(false);
  return { primary, setPrimary, evidence, setEvidence, expanded, setExpanded };
}

function PayrollDetailContent({
  value: d,
  ctx,
  scope,
  open,
  refresh,
  edit,
  navigation,
  config,
}: {
  value: PayrollWindowsDetail;
  ctx: PayrollContext;
  scope: PayrollSettlementScope;
  open: (id: string) => void;
  refresh: () => void;
  edit: () => void;
  navigation: ReturnType<typeof useDetailNavigation>;
  config: PayrollSettlementConfiguration;
}) {
  const { primary, setPrimary, evidence, setEvidence, expanded, setExpanded } =
    navigation;
  const [showPayslip, setShowPayslip] = useState(false);
  const sectionBinding =
    scope === 'management'
      ? { expectedPayrollVersion: d.version }
      : d.mode === 'source'
        ? {
            requirePublicationBinding: true,
            expectedPublicationId: d.publicationId ?? undefined,
            expectedPublicationContentVersion:
              d.publicationVersion ?? undefined,
          }
        : {};
  const views: EvidenceView[] =
    d.period.kind === 'adjustment_payable'
      ? []
      : [
          'leave',
          'allocations',
          ...(d.canReadSources
            ? (['sources', 'timeProvenances', 'timeSlices'] as const)
            : []),
          ...(d.period.kind === 'regular_window'
            ? (['roundingAllocations', 'deferredAllowances'] as const)
            : []),
          ...(d.projection === 'management' ? (['history'] as const) : []),
        ];
  const activeEvidence = views.includes(evidence) ? evidence : views[0];
  return (
    <section className="space-y-5">
      <PayrollDetailHeading value={d} />
      {((scope === 'mine' && d.canPrintEmployeePayslip === true) ||
        (scope === 'management' &&
          d.canPrintPublishedPayslipAsManager === true)) && (
        <div className="space-y-3">
          <Button
            type="button"
            variant="outline"
            aria-expanded={showPayslip}
            onClick={() => setShowPayslip((visible) => !visible)}
          >
            {showPayslip
              ? (closePayslip[getLocale()] ?? closePayslip.en)
              : t('payslip')}
          </Button>
          {showPayslip && (
            <iframe
              title={t('payslip')}
              className="h-[min(80vh,900px)] min-h-[480px] w-full rounded-lg border bg-white"
              src={`/api/hr/payslip?${new URLSearchParams({ companyId: ctx.companyId, id: d.id, scope: scope === 'mine' ? 'mine' : 'published-management' })}`}
              referrerPolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin allow-modals"
            />
          )}
        </div>
      )}
      {scope === 'mine' &&
        d.mode === 'source' &&
        d.status === 'approved' &&
        d.period.kind === 'regular_window' &&
        d.publicationStatus === 'published' &&
        d.canPrintEmployeePayslip !== true && (
          <p role="status" className="text-muted-foreground text-sm">
            {printUnavailable[getLocale()] ?? printUnavailable.en}
          </p>
        )}
      {d.publicationStatus === 'withdrawn' && (
        <div
          role="status"
          className="text-destructive border-destructive/30 bg-destructive/5 rounded-xl border p-4"
        >
          {pt('withdrawn')}
        </div>
      )}
      {d.status === 'void' && (
        <div
          role="status"
          className="text-destructive border-destructive/30 bg-destructive/5 rounded-xl border p-4"
        >
          {pt('voidHistory')}
        </div>
      )}
      {d.sourceCurrent === false && (
        <div
          role="status"
          className="text-destructive border-destructive/30 rounded-xl border p-4"
        >
          {pt('sourceChanged')}
        </div>
      )}
      {!!d.issueCodes.length && (
        <div
          role="status"
          className="text-destructive border-destructive/30 rounded-xl border p-4"
        >
          <Issues codes={d.issueCodes} />
        </div>
      )}
      {d.mode === 'legacy_manual' && d.period.kind !== 'adjustment_payable' && (
        <Notice>{pt('legacyHelp')}</Notice>
      )}
      {d.period.kind === 'adjustment_payable' && (
        <Notice>{at('payableHelp')}</Notice>
      )}
      {d.employeeNote && (
        <p className="rounded-xl border p-4 text-sm leading-7">
          {d.employeeNote}
        </p>
      )}
      {d.managementNote && (
        <p className="rounded-xl border p-4 text-sm leading-7">
          {pt('managementNote')}: {d.managementNote}
        </p>
      )}
      {d.adjustmentSettlement && (
        <Settlement
          value={d.adjustmentSettlement}
          management={scope === 'management'}
          timezone={d.period.timezone}
        />
      )}
      <nav
        aria-label={pt('readability.sections')}
        className="flex flex-wrap gap-2 border-b pb-4"
      >
        {(
          [
            'overview',
            ...(d.period.kind !== 'adjustment_payable'
              ? (['lines'] as const)
              : []),
            ...(scope === 'management' ? (['payments'] as const) : []),
          ] as const
        ).map((view) => (
          <Button
            key={view}
            variant={primary === view ? 'default' : 'outline'}
            aria-pressed={primary === view}
            onClick={() => setPrimary(view)}
          >
            {pt(view === 'overview' ? 'readability.overview' : view)}
          </Button>
        ))}
      </nav>
      {primary === 'overview' && (
        <PayrollDetailOverview
          value={d}
          ctx={ctx}
          scope={scope}
          onRefresh={edit}
        />
      )}
      {scope === 'management' &&
        d.mode === 'source' &&
        d.status === 'approved' &&
        (d.period.kind === 'source_month' ||
          d.period.kind === 'regular_window') &&
        !d.replacesPayrollId &&
        !d.adjustmentCaseId &&
        config.canReadManagement &&
        config.canCreate && (
          <ProjectSalaryAllocation
            ctx={ctx}
            payrollId={d.id}
            payrollVersion={d.version}
            refreshPayroll={refresh}
          />
        )}
      {scope === 'management' &&
        d.mode === 'source' &&
        d.status === 'approved' &&
        d.period.kind === 'regular_window' &&
        !d.replacesPayrollId &&
        !d.adjustmentCaseId &&
        config.canViewProjectTimeReadiness && (
          <NormalWindowProjectWage
            ctx={ctx}
            payrollId={d.id}
            payrollVersion={d.version}
          />
        )}
      {scope === 'management' &&
        d.mode === 'source' &&
        d.status === 'approved' &&
        d.period.kind === 'source_month' &&
        !d.replacesPayrollId &&
        !d.adjustmentCaseId &&
        config.canViewProjectTimeReadiness && (
          <NormalTimeReadiness
            ctx={ctx}
            payrollId={d.id}
            payrollVersion={d.version}
          />
        )}
      {primary === 'lines' && d.period.kind !== 'adjustment_payable' && (
        <DetailPages
          key={d.id + ':' + d.calculationId + ':lines'}
          ctx={ctx}
          scope={scope}
          id={d.id}
          view="lines"
          calculationId={d.calculationId ?? undefined}
          {...sectionBinding}
          timezone={d.period.timezone}
        />
      )}
      {primary === 'payments' && scope === 'management' && (
        <div className="space-y-5">
          <PaymentForm key={'pay:' + d.id + ':' + d.version} value={d} />
          <DetailPages
            ctx={ctx}
            scope={scope}
            id={d.id}
            view="payments"
            {...sectionBinding}
            timezone={d.period.timezone}
          />
        </div>
      )}
      {!!views.length && (
        <details
          open={expanded}
          className="rounded-xl border p-4"
          onToggle={(event) => setExpanded(event.currentTarget.open)}
        >
          <summary className="cursor-pointer leading-6 font-medium">
            {pt('readability.calculationDetails')}
          </summary>
          {expanded && (
            <div className="space-y-5 pt-5">
              <Field label={pt('readability.calculationDetails')}>
                <select
                  className={selectClass}
                  value={activeEvidence}
                  onChange={(event) =>
                    setEvidence(event.target.value as EvidenceView)
                  }
                >
                  {views.map((view) => (
                    <option key={view} value={view}>
                      {pt(view)}
                    </option>
                  ))}
                </select>
              </Field>
              {activeEvidence === 'roundingAllocations' ||
              activeEvidence === 'deferredAllowances' ? (
                <WindowDetailPages
                  key={d.id + ':' + activeEvidence}
                  ctx={ctx}
                  scope={scope}
                  id={d.id}
                  view={activeEvidence}
                  calculationId={d.calculationId ?? undefined}
                  {...sectionBinding}
                  timezone={d.period.timezone}
                />
              ) : activeEvidence === 'history' &&
                d.projection === 'management' ? (
                <CalculationHistory
                  ctx={ctx}
                  id={d.id}
                  expectedPayrollVersion={d.version}
                  window={d.period.kind === 'regular_window'}
                  timezone={d.period.timezone}
                />
              ) : activeEvidence === 'leave' ? (
                <LeaveSnapshot
                  value={d.leaveSnapshot}
                  timezone={d.period.timezone}
                />
              ) : activeEvidence === 'allocations' && scope === 'mine' ? (
                <HistoricalAllocations
                  ctx={ctx}
                  id={d.id}
                  calculationId={d.calculationId ?? undefined}
                  expectedPublicationId={d.publicationId ?? undefined}
                  expectedPublicationContentVersion={
                    d.publicationVersion ?? undefined
                  }
                  timezone={d.period.timezone}
                />
              ) : activeEvidence &&
                (activeEvidence === 'allocations' || d.canReadSources) ? (
                <div className="space-y-5">
                  {activeEvidence === 'allocations' && (
                    <AdvanceAllocation
                      key={'allocate:' + d.id + ':' + d.version}
                      ctx={ctx}
                      value={d}
                    />
                  )}
                  <DetailPages
                    key={d.id + ':' + d.calculationId + ':' + activeEvidence}
                    ctx={ctx}
                    scope={scope}
                    id={d.id}
                    view={
                      activeEvidence as
                        | 'sources'
                        | 'timeProvenances'
                        | 'timeSlices'
                        | 'allocations'
                    }
                    calculationId={d.calculationId ?? undefined}
                    {...sectionBinding}
                    timezone={d.period.timezone}
                  />
                </div>
              ) : null}
            </div>
          )}
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {d.replacesPayrollId && (
          <Button variant="outline" onClick={() => open(d.replacesPayrollId!)}>
            {pt('previousPayroll')}
          </Button>
        )}
        {d.replacedByPayrollId && (
          <Button
            variant="outline"
            onClick={() => open(d.replacedByPayrollId!)}
          >
            {pt('replacementPayroll')}
          </Button>
        )}
        <Button variant="outline" onClick={refresh}>
          {pt('refresh')}
        </Button>
      </div>
    </section>
  );
}

export function PayrollDetail({
  ctx,
  id,
  scope,
  config,
  open,
}: {
  ctx: PayrollContext;
  id: string;
  scope: PayrollSettlementScope;
  config: PayrollSettlementConfiguration;
  open: (id: string) => void;
}) {
  const q = usePayrollQuery<PayrollWindowsDetail>(ctx, 'payroll', {
    id,
    scope,
  });
  const [edit, setEdit] = useState(false);
  const navigation = useDetailNavigation();
  return (
    <QueryBody query={q}>
      {(d) =>
        edit && d.canRefresh && d.intent ? (
          <PayrollPreview
            key={d.id + ':' + d.version}
            ctx={ctx}
            config={config}
            existing={d}
            onClose={() => setEdit(false)}
          />
        ) : (
          <PayrollDetailContent
            key={
              d.id +
              ':' +
              d.calculationId +
              ':' +
              d.publicationId +
              ':' +
              d.version
            }
            value={d}
            ctx={ctx}
            scope={scope}
            open={open}
            refresh={() => {
              if (
                window.dispatchEvent(
                  new Event('hr:workspace-draft-navigation', {
                    cancelable: true,
                  })
                )
              )
                void q.refetch();
            }}
            edit={() => setEdit(true)}
            navigation={navigation}
            config={config}
          />
        )
      }
    </QueryBody>
  );
}
