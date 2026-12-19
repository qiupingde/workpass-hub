import { z } from 'zod';

import type {
  HrAllocation,
  HrPayment,
  HrPayroll,
} from '@/config/db/hr-operations-schema';
import { intlLocale, type AppLocale } from '@/config/locale';
import { displayDateTimeFormat, displayNumberFormat } from '@/lib/display-intl';
import { hrCalendarDate, hrCalendarMonth } from '@/lib/hr-date-display';
import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import { localizedHrText } from './localized-text';

const cents = z.number().int().nonnegative();
const lineSchema = z.object({
  type: z.enum(['earning', 'deduction']),
  label: z.string(),
  labelTranslations: teamTranslationsSchema.optional(),
  amountCents: cents,
});
const snapshotSchema = z.object({
  person: z.object({
    id: z.string(),
    fullName: z.string(),
    personnelCode: z.string().optional(),
  }),
  company: z.object({ id: z.string(), name: z.string(), uen: z.string() }),
  payrollId: z.string(),
  period: z.string(),
  currency: z.literal('SGD'),
  lines: z.array(lineSchema),
  grossCents: cents,
  otherDeductionsCents: cents,
  allocatedCents: cents,
  netCents: cents,
  allocations: z.array(
    z.object({ id: z.string(), advanceId: z.string(), amountCents: cents })
  ),
  reviewedAt: z.number(),
  reviewedBy: z.string(),
  // Source payroll freezes the posted leave ledger at approval; legacy payroll has none.
  leaveSnapshot: z
    .object({
      asOf: z.number().int().nonnegative(),
      effectiveDate: z.string(),
      basis: z.literal('posted_ledger_at_approval'),
      balances: z.array(
        z.object({
          policyName: z.string(),
          unit: z.enum(['minute', 'day']),
          ticksPerUnit: z.number().int().positive(),
          grantedTicks: z.number().int(),
          reservedTicks: z.number().int(),
          usedTicks: z.number().int(),
          availableTicks: z.number().int(),
          includedInAvailable: z.boolean(),
        })
      ),
    })
    .optional(),
});

export interface PayrollStatementInput {
  payroll: HrPayroll;
  person: { id: string; fullName: string; personnelCode?: string };
  company: { id: string; name: string; uen: string };
  allocations: HrAllocation[];
  payments: HrPayment[];
}

/** Approved totals and identities are immutable; current payment state is live. */
export function payrollStatementView(input: PayrollStatementInput) {
  const { payroll, person, company, allocations, payments } = input;
  const snapshot = payroll.snapshotJson
    ? snapshotSchema.parse(JSON.parse(payroll.snapshotJson))
    : null;
  if (
    snapshot &&
    (snapshot.payrollId !== payroll.id ||
      snapshot.person.id !== payroll.personId ||
      snapshot.company.id !== payroll.companyId)
  )
    throw new Error('Payroll snapshot does not match settlement');
  if (payroll.status === 'approved' && !snapshot)
    throw new Error('Approved payroll is missing its historical snapshot');
  const lines =
    snapshot?.lines ?? z.array(lineSchema).parse(JSON.parse(payroll.linesJson));
  const grossCents = snapshot?.grossCents ?? payroll.grossCents;
  const otherDeductionsCents =
    snapshot?.otherDeductionsCents ?? payroll.otherDeductionsCents;
  const allocatedCents = snapshot?.allocatedCents ?? payroll.allocatedCents;
  const netCents =
    snapshot?.netCents ?? grossCents - otherDeductionsCents - allocatedCents;
  if (grossCents - otherDeductionsCents - allocatedCents !== netCents)
    throw new Error('Payroll snapshot totals are inconsistent');
  return {
    id: payroll.id,
    status: payroll.status,
    period: snapshot?.period ?? payroll.period,
    person: snapshot?.person ?? person,
    company: snapshot?.company ?? company,
    lines,
    grossCents,
    otherDeductionsCents,
    allocatedCents,
    netCents,
    allocations:
      snapshot?.allocations ??
      allocations.filter((a) => a.status !== 'reversed'),
    paidCents: payroll.paidCents,
    outstandingCents:
      payroll.status === 'approved'
        ? Math.max(0, netCents - payroll.paidCents)
        : 0,
    payments: [...payments]
      .sort(
        (a, b) => a.paidOn.localeCompare(b.paidOn) || a.createdAt - b.createdAt
      )
      .map((payment) => ({
        ...payment,
        signedAmountCents:
          payment.kind === 'payroll_reversal'
            ? -payment.amountCents
            : payment.amountCents,
      })),
    hasApprovedSnapshot: !!snapshot,
    reviewedAt: snapshot?.reviewedAt ?? null,
    leaveSnapshot: snapshot?.leaveSnapshot ?? null,
    notes: payroll.notes,
    voidReason: payroll.voidReason,
  };
}

const escape = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!
  );
const amount = (n: number, locale: AppLocale) =>
  `${n < 0 ? '-' : ''}S$${displayNumberFormat(intlLocale(locale), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(n) / 100)}`;

/** scriptFontCss must come only from the bundled application stylesheet, never request or stored user content. */
export function renderPayrollStatement(
  input: PayrollStatementInput,
  locale: AppLocale = 'en',
  scriptFontCss = ''
) {
  const t = (english: string, chinese: string) => {
    const translated = localizedHrText(locale, english, chinese);
    return locale === 'en' || translated === english
      ? english
      : `${english} / ${translated}`;
  };
  const displayAmount = (value: number) => amount(value, 'en');
  const calendarDate = (value: string) =>
    `<time datetime="${escape(value)}">${escape(hrCalendarDate(value, 'en', value))}</time>`;
  const v = payrollStatementView(input);
  const income = v.lines.filter((x) => x.type === 'earning');
  const deductions = v.lines.filter((x) => x.type === 'deduction');
  const rows = (items: typeof v.lines) =>
    items
      .map((x) => {
        const english = x.labelTranslations?.en || x.label;
        const translated = x.labelTranslations?.[locale];
        return `<tr><td>${escape(english)}${locale !== 'en' && translated && translated !== english ? ` / ${escape(translated)}` : ''}</td><td class="number">${escape(displayAmount(x.amountCents))}</td></tr>`;
      })
      .join('');
  const netLabel =
    v.status === 'void'
      ? v.hasApprovedSnapshot
        ? t('Original approved net', '原核准净额')
        : t('Voided draft estimate', '作废草稿净额')
      : v.status === 'draft'
        ? t('Draft net estimate', '试算净额')
        : t('Net payable', '应付净额');
  const statusNote =
    v.status === 'void'
      ? t(
          'This settlement is void. Historical details are retained for reference; no amount is payable under it.',
          '本结算已作废，以下历史明细仅供追溯，不构成待付款。'
        )
      : v.status === 'draft'
        ? t(
            'Draft amounts are unapproved estimates, not proof of salary payment.',
            '草稿尚未审核，金额仅供核对，不代表已发放工资。'
          )
        : t(
            'Settlement and identity details are frozen at approval; payments reflect the current ledger.',
            '结算金额及人员资料采用审核时的快照，实际付款按当前有效记录展示。'
          );
  const quantity = (ticks: number, b: { ticksPerUnit: number; unit: string }) =>
    `${displayNumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(ticks / b.ticksPerUnit)} ${b.unit === 'day' ? t('days', '天') : t('minutes', '分钟')}`;
  const leave = v.leaveSnapshot
    ? `<h2>${escape(t('Leave balance at approval', '审核时假期余额'))}</h2><p class="muted">${escape(t('Leave balances are the posted ledger frozen when this payroll was approved.', '假期余额为本工资审核时冻结的已入账流水。'))} ${escape(t('As of', '截至'))} ${calendarDate(v.leaveSnapshot.effectiveDate)}</p><table><tr><th>${escape(t('Leave type', '假期类型'))}</th><th class="number">${escape(t('Granted', '已授予'))}</th><th class="number">${escape(t('Reserved', '已预留'))}</th><th class="number">${escape(t('Used', '已使用'))}</th><th class="number">${escape(t('Available', '可用'))}</th></tr>${v.leaveSnapshot.balances
        .filter((b) => b.includedInAvailable)
        .map(
          (b) =>
            `<tr><td>${escape(b.policyName)}</td><td class="number">${escape(quantity(b.grantedTicks, b))}</td><td class="number">${escape(quantity(b.reservedTicks, b))}</td><td class="number">${escape(quantity(b.usedTicks, b))}</td><td class="number">${escape(quantity(b.availableTicks, b))}</td></tr>`
        )
        .join('')}</table>`
    : '';
  const methods: Record<string, string> = {
    bank: t('Bank', '银行'),
    cash: t('Cash', '现金'),
    paynow: 'PayNow',
    other: t('Other', '其他'),
  };
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(t('Payroll statement', '工资明细'))}</title><style>${scriptFontCss}body{font:14px/1.6 "Payslip Tamil",Arial,"PingFang SC","Noto Sans Bengali","Noto Sans Myanmar","Noto Sans Thai","Noto Sans Devanagari","Noto Sans Tamil",sans-serif;color:#132e36;background:#edf2f4;margin:0}main{max-width:800px;padding:40px;margin:30px auto;background:white}h1{font-size:26px;margin-bottom:0}h2{font-size:16px;margin-top:28px}p{margin:4px 0}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #d8e2e6;padding:10px;text-align:left;overflow-wrap:anywhere}.number{text-align:right;white-space:nowrap}button{padding:9px 18px;background:#116b68;color:white;border:0;border-radius:6px;cursor:pointer}.muted{color:#65777d}.total{font-weight:700}.status{font-weight:700;color:#9a5b1d}.notice{padding:12px;background:#f4f7f7;border-left:3px solid #9a5b1d}@media print{body{background:white}main{margin:0;padding:0;max-width:none}.print{display:none}tr{break-inside:avoid}}@media(max-width:600px){main{padding:18px;margin:0}}</style></head><body><main><button class="print" onclick="window.print()">${escape(t('Print / Save PDF', '打印 / 保存 PDF'))}</button><h1>${escape(t('Payroll statement', '工资明细'))}</h1><p>${escape(v.company.name)} · UEN ${escape(v.company.uen.trim() || '—')}</p><p class="status">${escape(v.status === 'draft' ? t('DRAFT', '草稿') : v.status === 'void' ? t('VOID', '已作废') : t('APPROVED', '已审核'))}</p><p class="notice">${escape(statusNote)}</p><h2>${escape(v.person.fullName)}</h2><p>${escape(t('Personnel code', '人员编号'))}: ${escape(v.person.personnelCode?.trim() || '—')}</p><p>${escape(t('Salary period', '工资期间'))}: ${escape(hrCalendarMonth(v.period, 'en', v.period))}</p><p class="muted">${escape(t('Settlement', '结算编号'))}: ${escape(v.id)}</p>${v.reviewedAt ? `<p class="muted">${escape(t('Approved at', '审核时间'))}: ${escape(displayDateTimeFormat(intlLocale('en'), { timeZone: 'Asia/Singapore', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v.reviewedAt)))} SGT</p>` : ''}<h2>${escape(t('Earnings', '收入'))}</h2><table>${income.length ? rows(income) : `<tr><td>${escape(t('Recorded earnings', '已登记收入'))}</td><td class="number">${escape(displayAmount(v.grossCents))}</td></tr>`}<tr class="total"><td>${escape(t('Gross', '收入合计'))}</td><td class="number">${escape(displayAmount(v.grossCents))}</td></tr></table><h2>${escape(t('Deductions', '扣款'))}</h2><table>${deductions.length ? rows(deductions) : `<tr><td>${escape(t('Other deductions', '其他扣款'))}</td><td class="number">${escape(displayAmount(v.otherDeductionsCents))}</td></tr>`}${v.allocations.map((a) => `<tr><td>${escape(v.status === 'draft' ? t('Reserved advance recovery', '预留预支抵扣') : t('Settlement advance recovery', '原结算预支抵扣'))}<br><small>${escape(a.advanceId)}</small></td><td class="number">${escape(displayAmount(a.amountCents))}</td></tr>`).join('')}<tr class="total"><td>${escape(netLabel)}</td><td class="number">${escape(displayAmount(v.netCents))}</td></tr></table><h2>${escape(t('Payments and reversals', '实际付款及冲正'))}</h2><table><tr><th>${escape(t('Date', '日期'))}</th><th>${escape(t('Method & reference', '方式及参考号'))}</th><th class="number">${escape(t('Amount', '金额'))}</th></tr>${v.payments.length ? v.payments.map((p) => `<tr><td>${calendarDate(p.paidOn)}<br><small>${escape(p.kind === 'payroll_reversal' ? t('Reversal', '冲正') : p.status === 'reversed' ? t('Original payment (reversed)', '原付款（已冲正）') : t('Payment', '付款'))}</small></td><td>${escape(methods[p.method] ?? p.method)}<br>${escape(p.reference)}${p.reversesPaymentId ? `<br><small>${escape(t('Reverses', '冲正原记录'))}: ${escape(p.reversesPaymentId)}</small>` : ''}${p.reason ? `<br><small>${escape(p.reason)}</small>` : ''}</td><td class="number">${escape(displayAmount(p.signedAmountCents))}</td></tr>`).join('') : `<tr><td colspan="3">${escape(t('No payment records', '暂无付款记录'))}</td></tr>`}<tr class="total"><td colspan="2">${escape(t('Effective paid', '当前有效已付'))}</td><td class="number">${escape(displayAmount(v.paidCents))}</td></tr><tr><td colspan="2">${escape(t('Currently outstanding', '当前待付'))}</td><td class="number">${escape(displayAmount(v.outstandingCents))}</td></tr></table><p class="muted">${escape(t('Settlement and actual payment are recorded separately; reversals are shown as negative amounts.', '工资结算与实际付款分别记录；冲正以负数展示。'))}</p>${leave}${v.voidReason ? `<h2>${escape(t('Void reason', '作废原因'))}</h2><p>${escape(v.voidReason)}</p>` : ''}${v.notes ? `<h2>${escape(t('Notes', '备注'))}</h2><p>${escape(v.notes)}</p>` : ''}</main></body></html>`;
}
