import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { tenantDomainGuardPredicate } from '@/core/tenant-domains/guard';
import { hrMembership, hrPerson } from '@/config/db/hr-core-schema';
import { hrLeaveSourcePublication } from '@/config/db/hr-leave-source-publication-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollAdjustmentPublication } from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollPublicFinancialSnapshot } from '@/config/db/hr-payroll-public-financial-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
  hrPayrollPublication,
} from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import { hrTenantRolePolicy } from '@/config/db/hr-tenant-templates-schema';
import { payslipLanguage } from '@/config/hr/payslip-language';
import type { HrContext } from '@/config/hr/types';
import { intlLocale, type AppLocale } from '@/config/locale';
import { contextAuthorization } from '@/modules/hr/core/context';
import {
  payloadSchema as financialSchema,
  readPublishedFinancialSnapshot,
} from '@/modules/hr/payroll-adjustments/public-financial';
import {
  employeePayrollCondition,
  requirePayrollRead,
} from '@/modules/hr/payroll-settlement/access';
import { payrollSnapshot } from '@/modules/hr/payroll-settlement/read-model';
import { HrError } from '@/modules/hr/payroll-settlement/shared';
import { parseWindowIntent } from '@/modules/hr/payroll-windows/validation';
import { displayDateTimeFormat, displayNumberFormat } from '@/lib/display-intl';
import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import { hrDictionary } from './localized-text';
import { noticeSessionPredicate } from './notice-session';

const lineSchema = z.object({
  kind: z.literal('calculated'),
  label: z.string(),
  category: z.string().optional(),
  systemLabel: z.literal('expense_claim').optional(),
  labelTranslations: teamTranslationsSchema.optional(),
  type: z.enum(['earning', 'deduction']),
  amountCents: z.number().int().nonnegative().max(100_000_000),
  unit: z.enum(['minute', 'hour', 'day', 'occurrence', 'period']),
  quantity: z.object({
    numerator: z.string().regex(/^\d+$/),
    denominator: z.string().regex(/^[1-9]\d*$/),
  }),
  rate: z.object({
    currency: z.literal('SGD'),
    minorUnits: z.number().int().nonnegative(),
    per: z.object({
      numerator: z.number().int().nonnegative(),
      denominator: z.number().int().positive(),
    }),
  }),
});
const snapshotSchema = z.object({
  frozenIdentity: z.object({
    companyName: z.string(),
    personName: z.string(),
    personCode: z.string(),
  }),
  leaveSnapshot: z.object({
    asOf: z.number().int().nonnegative(),
    effectiveDate: z.string(),
    basis: z.literal('posted_ledger_at_approval'),
    balances: z
      .array(
        z.object({
          policyKey: z.string(),
          policyName: z.string(),
          policyNameTranslations: teamTranslationsSchema.optional(),
          year: z.number().int().nullish(),
          unit: z.enum(['minute', 'day']),
          ticksPerUnit: z.number().int().positive(),
          availableTicks: z.number().int(),
          includedInAvailable: z.boolean(),
        })
      )
      .max(2700),
  }),
  grossCents: z.number().int().nonnegative(),
  otherDeductionsCents: z.number().int().nonnegative(),
  allocatedCents: z.number().int().nonnegative(),
  netCents: z.number().int().nonnegative(),
  lines: z
    .array(
      z.object({
        label: z.string(),
        type: z.enum(['earning', 'deduction']),
        amountCents: z.number().int().nonnegative(),
      })
    )
    .max(250),
});
type PrintableLine = z.infer<typeof lineSchema>;

// Only immutable original publication contents are returned. Live payments,
// obligations and correction lineage never participate in this projection.
export async function readEmployeePrintablePayslip(
  ctx: HrContext,
  id: string,
  scope: 'mine' | 'management' = 'mine',
  sessionId?: string
) {
  const first = (await requirePayrollRead(ctx, id, scope)).payroll;
  if (
    first.mode !== 'source' ||
    first.status !== 'approved' ||
    !first.windowId ||
    first.adjustmentCaseId ||
    !first.currentCalculationId
  )
    throw new HrError('Published payroll statement is unavailable.', 409);
  const snapshot = snapshotSchema.parse(payrollSnapshot(first));
  const readPublication = async () =>
    (
      await db()
        .select()
        .from(hrPayrollPublication)
        .where(
          and(
            eq(hrPayrollPublication.companyId, ctx.companyId),
            eq(hrPayrollPublication.payrollId, first.id)
          )
        )
        .orderBy(desc(hrPayrollPublication.revision))
        .limit(1)
    )[0];
  const pub = await readPublication();
  if (
    !pub ||
    pub.status !== 'published' ||
    pub.personId !== first.personId ||
    pub.calculationId !== first.currentCalculationId
  )
    throw new HrError('Published payroll statement is unavailable.', 409);
  const [window] = await db()
    .select()
    .from(hrPayrollWindow)
    .where(
      and(
        eq(hrPayrollWindow.companyId, ctx.companyId),
        eq(hrPayrollWindow.id, first.windowId),
        eq(hrPayrollWindow.personId, first.personId)
      )
    );
  const [calc] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.companyId, ctx.companyId),
        eq(hrPayrollCalculation.payrollId, first.id),
        eq(hrPayrollCalculation.id, pub.calculationId)
      )
    );
  if (
    !window ||
    !calc ||
    window.kind !== 'regular' ||
    window.postingMonth !== first.period
  )
    throw new HrError('Published payroll statement is unavailable.', 409);
  const savedWindow = parseWindowIntent(JSON.parse(calc.inputJson)).window;
  if (
    savedWindow.startOn !== window.startOn ||
    savedWindow.endOn !== window.endOn ||
    savedWindow.postingMonth !== window.postingMonth
  )
    throw new HrError('Published payroll statement is unavailable.', 409);
  const rows: Array<typeof hrPayrollCalculationLine.$inferSelect> = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.companyId, ctx.companyId),
        eq(hrPayrollCalculationLine.calculationId, pub.calculationId)
      )
    )
    .orderBy(asc(hrPayrollCalculationLine.ordinal))
    .limit(251);
  if (rows.length !== snapshot.lines.length || rows.length > 250)
    throw new HrError('Published payroll statement is unavailable.', 409);
  const calculated = z
    .object({
      lines: z
        .array(
          z
            .object({ labelTranslations: teamTranslationsSchema.optional() })
            .passthrough()
        )
        .max(250),
    })
    .parse(JSON.parse(calc.resultJson));
  if (calculated.lines.length !== rows.length)
    throw new HrError('Published payroll statement is unavailable.', 409);
  const lines = rows.map((row, i) => {
    const line = lineSchema.parse(JSON.parse(row.lineJson));
    const expected = snapshot.lines[i]!;
    if (
      row.ordinal !== i ||
      line.label !== expected.label ||
      line.type !== expected.type ||
      line.amountCents !== expected.amountCents ||
      JSON.stringify(line.labelTranslations ?? null) !==
        JSON.stringify(calculated.lines[i]?.labelTranslations ?? null) ||
      row.type !== line.type ||
      row.amountCents !== line.amountCents
    )
      throw new HrError('Published payroll statement is unavailable.', 409);
    return line;
  });
  // Only an explicitly disclosed financial snapshot may accompany this
  // historical payroll. Live payment activity is never read by this view.
  const financial = await readPublishedFinancialSnapshot(ctx, id, scope);
  const finalFinancial = await readPublishedFinancialSnapshot(ctx, id, scope);
  if (JSON.stringify(financial) !== JSON.stringify(finalFinancial))
    throw new HrError('Payroll statement changed.', 409);
  // Even a missing financial snapshot must be followed by an authorization
  // and publication check; that reader can return early when none exists.
  const final = (await requirePayrollRead(ctx, id, scope)).payroll;
  const finalPub = await readPublication();
  if (
    final.status !== 'approved' ||
    final.snapshotJson !== first.snapshotJson ||
    final.currentCalculationId !== first.currentCalculationId ||
    final.windowId !== first.windowId ||
    !finalPub ||
    finalPub.id !== pub.id ||
    finalPub.status !== 'published' ||
    finalPub.version !== pub.version ||
    finalPub.contentVersion !== pub.contentVersion
  )
    throw new HrError('Payroll statement changed.', 409);
  // Check the original publication, membership, latest disclosed snapshot and
  // all referenced disclosures in one database snapshot. Separate reads can
  // otherwise return an adjustment after its publication has been withdrawn.
  const authorization = contextAuthorization(ctx);
  const [guarded] = await db()
    .select({
      payslipLocale: sql<
        string | null
      >`(select p.payslip_locale from ${hrPerson} p where p.id=${first.personId} and p.company_id=${ctx.companyId})`,
      nationality: sql<
        string | null
      >`(select p.nationality from ${hrPerson} p where p.id=${first.personId} and p.company_id=${ctx.companyId})`,
      homeRegion: sql<
        string | null
      >`(select p.home_region from ${hrPerson} p where p.id=${first.personId} and p.company_id=${ctx.companyId})`,
      payload: sql<
        string | null
      >`(select f.payload_json from ${hrPayrollPublicFinancialSnapshot} f
      where f.company_id=${ctx.companyId} and f.person_id=${first.personId} and f.payroll_id=${id} and f.publication_id=${pub.id}
      order by f.revision desc limit 1)`,
    })
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.id, id),
        scope === 'mine'
          ? employeePayrollCondition(ctx)
          : eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.personId, first.personId),
        eq(hrPayroll.status, 'approved'),
        eq(hrPayroll.currentCalculationId, first.currentCalculationId),
        eq(hrPayroll.windowId, first.windowId),
        sql`${hrPayroll.snapshotJson} is ${first.snapshotJson}`,
        sql`exists(select 1 from ${hrPayrollCalculation} c where c.id=${calc.id} and c.company_id=${ctx.companyId} and c.payroll_id=${id} and c.result_json is ${calc.resultJson})`,
        sql`(select count(*) from ${hrPayrollCalculationLine} l where l.company_id=${ctx.companyId} and l.calculation_id=${calc.id})=${rows.length} and not exists(select 1 from json_each(${JSON.stringify(rows.map((row) => ({ id: row.id, line: row.lineJson })))}) j where not exists(select 1 from ${hrPayrollCalculationLine} l where l.id=json_extract(j.value,'$.id') and l.company_id=${ctx.companyId} and l.calculation_id=${calc.id} and l.line_json is json_extract(j.value,'$.line')))`,
        tenantDomainGuardPredicate(ctx.companyId),
        noticeSessionPredicate(ctx, sessionId),
        sql`exists(select 1 from ${hrMembership} m where m.id=${ctx.membershipId} and m.company_id=${ctx.companyId} and m.user_id=${ctx.userId} and m.active=1 and m.role=${ctx.role} and m.person_id is ${ctx.personId} ${authorization ? sql`and m.version=${authorization.membershipVersion}` : sql``})`,
        authorization?.roleVersion
          ? sql`exists(select 1 from ${hrTenantRolePolicy} r where r.company_id=${ctx.companyId} and r.role=${ctx.role} and r.version=${authorization.roleVersion})`
          : sql`not exists(select 1 from ${hrTenantRolePolicy} r where r.company_id=${ctx.companyId} and r.role=${ctx.role})`,
        sql`exists(select 1 from ${hrPayrollPublication} p where p.id=${pub.id} and p.company_id=${ctx.companyId} and p.person_id=${first.personId} and p.payroll_id=${id} and p.calculation_id=${first.currentCalculationId} and p.status='published' and p.version=${pub.version} and p.content_version=${pub.contentVersion})`,
        financial
          ? sql`not exists(select 1 from json_each(${JSON.stringify(financial.cases)}) j where not exists(select 1 from ${hrPayrollAdjustmentPublication} a where a.company_id=${ctx.companyId} and a.person_id=${first.personId} and a.id=json_extract(j.value,'$.publicationId') and a.case_id=json_extract(j.value,'$.caseId') and a.calculation_id=json_extract(j.value,'$.calculationId') and a.status='published'))
      and not exists(select 1 from json_each(${JSON.stringify(financial.sources)}) j where not exists(select 1 from ${hrLeaveSourcePublication} s where s.company_id=${ctx.companyId} and s.person_id=${first.personId} and s.payroll_id=${id} and s.id=json_extract(j.value,'$.publicationId') and s.posting_id=json_extract(j.value,'$.postingId') and s.correction_id=json_extract(j.value,'$.correctionId') and s.status='published'))`
          : sql`1`
      )
    );
  if (
    !guarded ||
    guarded.payslipLocale === null ||
    guarded.nationality === null ||
    guarded.homeRegion === null ||
    !payslipLanguage(
      guarded.payslipLocale,
      guarded.nationality,
      guarded.homeRegion
    ) ||
    (financial &&
      (!guarded.payload ||
        JSON.stringify(financialSchema.parse(JSON.parse(guarded.payload))) !==
          JSON.stringify(financial)))
  )
    throw new HrError('Payroll statement changed.', 409);
  return {
    payslipLocale: payslipLanguage(
      guarded.payslipLocale!,
      guarded.nationality!,
      guarded.homeRegion!
    )!,
    detail: {
      frozenIdentity: snapshot.frozenIdentity,
      leaveSnapshot: snapshot.leaveSnapshot,
      period: { startOn: savedWindow.startOn, endOn: savedWindow.endOn },
      totals: {
        grossCents: snapshot.grossCents,
        otherDeductionsCents: snapshot.otherDeductionsCents,
        allocatedCents: snapshot.allocatedCents,
        netCents: snapshot.netCents,
      },
    },
    lines,
    financial,
  };
}

const labels: Record<AppLocale, string[]> = {
  en: [
    'Payslip',
    'Employee',
    'Employee number',
    'Period',
    'Earnings and deductions',
    'Gross earnings',
    'Deductions',
    'Advance allocations',
    'Published net amount',
    'Print / save as PDF',
    'Historical published version. These amounts do not represent the current balance or confirm payment.',
  ],
  zh: [
    '工资条',
    '员工',
    '工号',
    '工资期间',
    '收入与扣款明细',
    '收入合计',
    '其他扣款',
    '预支抵扣',
    '发布时净额',
    '打印 / 另存为 PDF',
    '这是发布时的历史版本，金额不代表当前应付，也不证明已付款。',
  ],
  bn: [
    'বেতন বিবরণী',
    'কর্মী',
    'কর্মী নম্বর',
    'বেতনের সময়কাল',
    'আয় ও কর্তন',
    'মোট আয়',
    'অন্যান্য কর্তন',
    'অগ্রিম সমন্বয়',
    'প্রকাশিত নিট পরিমাণ',
    'প্রিন্ট / PDF হিসেবে সংরক্ষণ',
    'এটি প্রকাশিত ঐতিহাসিক সংস্করণ; অঙ্ক বর্তমান বকেয়া বা অর্থপ্রদান নিশ্চিত করে না।',
  ],
  ms: [
    'Penyata gaji',
    'Pekerja',
    'Nombor pekerja',
    'Tempoh gaji',
    'Pendapatan dan potongan',
    'Jumlah pendapatan',
    'Potongan lain',
    'Peruntukan pendahuluan',
    'Jumlah bersih diterbitkan',
    'Cetak / simpan sebagai PDF',
    'Ini versi sejarah yang diterbitkan; jumlah bukan baki semasa dan tidak mengesahkan pembayaran.',
  ],
  th: [
    'สลิปเงินเดือน',
    'พนักงาน',
    'รหัสพนักงาน',
    'งวดเงินเดือน',
    'รายได้และรายการหัก',
    'รายได้รวม',
    'รายการหักอื่น',
    'หักเงินล่วงหน้า',
    'ยอดสุทธิที่เผยแพร่',
    'พิมพ์ / บันทึกเป็น PDF',
    'นี่คือฉบับย้อนหลังที่เผยแพร่ ยอดเงินไม่ใช่ยอดคงค้างปัจจุบันและไม่ยืนยันการชำระเงิน',
  ],
  hi: [
    'वेतन पर्ची',
    'कर्मचारी',
    'कर्मचारी संख्या',
    'वेतन अवधि',
    'आय और कटौती',
    'कुल आय',
    'अन्य कटौती',
    'अग्रिम समायोजन',
    'प्रकाशित शुद्ध राशि',
    'प्रिंट / PDF में सहेजें',
    'यह प्रकाशित ऐतिहासिक संस्करण है; राशि वर्तमान देय राशि या भुगतान की पुष्टि नहीं करती।',
  ],
  my: [
    'လစာရှင်းတမ်း',
    'ဝန်ထမ်း',
    'ဝန်ထမ်းအမှတ်',
    'လစာကာလ',
    'ဝင်ငွေနှင့် ဖြတ်တောက်မှု',
    'စုစုပေါင်းဝင်ငွေ',
    'အခြားဖြတ်တောက်မှု',
    'ကြိုတင်ငွေ ပြန်နှုတ်မှု',
    'ထုတ်ပြန်စဉ် အသားတင်',
    'ပရင့်ထုတ်ရန် / PDF သိမ်းရန်',
    'ဤသည် ထုတ်ပြန်ခဲ့သော မှတ်တမ်းဖြစ်ပြီး လက်ရှိပေးရန်ငွေ သို့မဟုတ် ငွေပေးချေမှုကို မဖော်ပြပါ။',
  ],
  ta: [
    'ஊதிய விவரம்',
    'பணியாளர்',
    'பணியாளர் எண்',
    'ஊதிய காலம்',
    'வருவாய் மற்றும் பிடித்தங்கள்',
    'மொத்த வருவாய்',
    'பிற பிடித்தங்கள்',
    'முன்பண ஒதுக்கீடு',
    'வெளியிடப்பட்ட நிகர தொகை',
    'அச்சிடு / PDF ஆக சேமி',
    'இது வெளியிடப்பட்ட வரலாற்றுப் பதிப்பு; தொகை தற்போதைய நிலுவையையோ பணம் செலுத்தியதையோ உறுதிப்படுத்தாது.',
  ],
};
const escape = (s: unknown) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!
  );
const lineKinds: Record<AppLocale, [string, string]> = {
  en: ['Earnings', 'Deductions'],
  zh: ['收入', '扣款'],
  bn: ['আয়', 'কর্তন'],
  ms: ['Pendapatan', 'Potongan'],
  th: ['รายได้', 'รายการหัก'],
  hi: ['आय', 'कटौती'],
  my: ['ဝင်ငွေ', 'ဖြတ်တောက်မှု'],
  ta: ['வருவாய்', 'பிடித்தங்கள்'],
};
const extra: Record<
  AppLocale,
  {
    quantity: string;
    rate: string;
    payments: string;
    payment: string;
    reversal: string;
    posted: string;
    reversed: string;
    units: Record<string, string>;
  }
> = {
  en: {
    quantity: 'Quantity',
    rate: 'Rate',
    payments: 'Recorded payment events',
    payment: 'Payment',
    reversal: 'Reversal',
    posted: 'Posted',
    reversed: 'Reversed',
    units: {
      minute: 'minute',
      hour: 'hour',
      day: 'day',
      occurrence: 'occurrence',
      period: 'period',
    },
  },
  zh: {
    quantity: '数量',
    rate: '费率',
    payments: '已登记付款记录',
    payment: '付款',
    reversal: '冲正',
    posted: '已入账',
    reversed: '已冲正',
    units: {
      minute: '分钟',
      hour: '小时',
      day: '天',
      occurrence: '次',
      period: '期',
    },
  },
  bn: {
    quantity: 'পরিমাণ',
    rate: 'হার',
    payments: 'নথিভুক্ত অর্থপ্রদানের ঘটনা',
    payment: 'অর্থপ্রদান',
    reversal: 'বাতিল',
    posted: 'নথিভুক্ত',
    reversed: 'বাতিল হয়েছে',
    units: {
      minute: 'মিনিট',
      hour: 'ঘণ্টা',
      day: 'দিন',
      occurrence: 'বার',
      period: 'মেয়াদ',
    },
  },
  ms: {
    quantity: 'Kuantiti',
    rate: 'Kadar',
    payments: 'Rekod pembayaran',
    payment: 'Pembayaran',
    reversal: 'Pembalikan',
    posted: 'Direkodkan',
    reversed: 'Dibatalkan',
    units: {
      minute: 'minit',
      hour: 'jam',
      day: 'hari',
      occurrence: 'kali',
      period: 'tempoh',
    },
  },
  th: {
    quantity: 'จำนวน',
    rate: 'อัตรา',
    payments: 'รายการชำระเงินที่บันทึก',
    payment: 'การชำระเงิน',
    reversal: 'การกลับรายการ',
    posted: 'บันทึกแล้ว',
    reversed: 'กลับรายการแล้ว',
    units: {
      minute: 'นาที',
      hour: 'ชั่วโมง',
      day: 'วัน',
      occurrence: 'ครั้ง',
      period: 'งวด',
    },
  },
  hi: {
    quantity: 'मात्रा',
    rate: 'दर',
    payments: 'दर्ज भुगतान घटनाएँ',
    payment: 'भुगतान',
    reversal: 'वापसी प्रविष्टि',
    posted: 'दर्ज',
    reversed: 'वापस किया गया',
    units: {
      minute: 'मिनट',
      hour: 'घंटा',
      day: 'दिन',
      occurrence: 'बार',
      period: 'अवधि',
    },
  },
  my: {
    quantity: 'ပမာဏ',
    rate: 'နှုန်း',
    payments: 'မှတ်တမ်းတင်ထားသော ငွေပေးချေမှုများ',
    payment: 'ငွေပေးချေမှု',
    reversal: 'ပြန်လည်ပြင်ဆင်မှု',
    posted: 'မှတ်တမ်းတင်ပြီး',
    reversed: 'ပြန်လည်ပြင်ဆင်ပြီး',
    units: {
      minute: 'မိနစ်',
      hour: 'နာရီ',
      day: 'ရက်',
      occurrence: 'ကြိမ်',
      period: 'ကာလ',
    },
  },
  ta: {
    quantity: 'அளவு',
    rate: 'விகிதம்',
    payments: 'பதிவுசெய்யப்பட்ட கட்டண நிகழ்வுகள்',
    payment: 'கட்டணம்',
    reversal: 'திரும்பப் பதிவு',
    posted: 'பதிவு செய்யப்பட்டது',
    reversed: 'திரும்பப் பதிவு செய்யப்பட்டது',
    units: {
      minute: 'நிமிடம்',
      hour: 'மணி',
      day: 'நாள்',
      occurrence: 'முறை',
      period: 'காலம்',
    },
  },
};
const financialNotice: Record<AppLocale, string> = {
  en: 'Disclosed snapshot time (UTC); recorded events are not bank confirmation of payment.',
  zh: '公开快照时间（UTC）；登记记录不代表银行确认付款。',
  bn: 'প্রকাশিত তথ্যের সময় (UTC); নথিভুক্ত ঘটনা ব্যাংকের অর্থপ্রদানের নিশ্চয়তা নয়।',
  ms: 'Masa syot kilat yang didedahkan (UTC); rekod bukan pengesahan pembayaran bank.',
  th: 'เวลาของข้อมูลที่เผยแพร่ (UTC); รายการที่บันทึกไม่ใช่การยืนยันการชำระเงินจากธนาคาร',
  hi: 'प्रकाशित स्नैपशॉट का समय (UTC); दर्ज घटनाएँ बैंक भुगतान की पुष्टि नहीं हैं।',
  my: 'ထုတ်ပြန်ထားသော မှတ်တမ်းအချိန် (UTC)၊ မှတ်တမ်းများသည် ဘဏ်ငွေပေးချေမှု အတည်ပြုချက်မဟုတ်ပါ။',
  ta: 'வெளியிடப்பட்ட பதிவின் நேரம் (UTC); பதிவுகள் வங்கி பணப்பரிவர்த்தனை உறுதிப்படுத்தல் அல்ல.',
};
// Historical publications can predate employee-number issuance. Do not read
// the current personnel record into an immutable published payslip.
const missingCode: Record<AppLocale, string> = {
  en: 'Not recorded',
  zh: '未记录',
  bn: 'নথিভুক্ত নেই',
  ms: 'Tidak direkodkan',
  th: 'ไม่มีข้อมูล',
  hi: 'दर्ज नहीं',
  my: 'မှတ်တမ်းမရှိပါ',
  ta: 'பதிவு செய்யப்படவில்லை',
};
export function renderEmployeePrintablePayslip(
  input: Awaited<ReturnType<typeof readEmployeePrintablePayslip>>,
  locale: AppLocale,
  fontCss: string
) {
  const dual = (english: string, translated: string) =>
    locale === 'en' || english === translated
      ? english
      : `${english} / ${translated}`;
  const { detail: d, lines, financial } = input,
    l = labels.en.map((value, i) => dual(value, labels[locale][i]!)),
    f = d.frozenIdentity!,
    translated = extra[locale],
    english = extra.en,
    e = {
      quantity: dual(english.quantity, translated.quantity),
      rate: dual(english.rate, translated.rate),
      payments: dual(english.payments, translated.payments),
      payment: dual(english.payment, translated.payment),
      reversal: dual(english.reversal, translated.reversal),
      posted: dual(english.posted, translated.posted),
      reversed: dual(english.reversed, translated.reversed),
      units: Object.fromEntries(
        Object.entries(english.units).map(([unit, label]) => [
          unit,
          dual(label, translated.units[unit] ?? label),
        ])
      ) as Record<string, string>,
    };
  const money = (n: number) =>
    new Intl.NumberFormat('en-SG', {
      style: 'currency',
      currency: 'SGD',
    }).format(n / 100);
  const row = (name: string, value: string) =>
    `<tr><th>${escape(name)}</th><td>${escape(value)}</td></tr>`;
  // Business dates are calendar days, not instants: format them in UTC so
  // timezone conversion cannot move a payment or salary period to another day.
  const calendarDate = (value: string) => {
    const parsed = new Date(`${value}T12:00:00.000Z`);
    const label =
      Number.isNaN(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== value
        ? value
        : displayDateTimeFormat(intlLocale('en'), {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
          }).format(parsed);
    return `<time datetime="${escape(value)}">${escape(label)}</time>`;
  };
  const fraction = (v: {
    numerator: string | number;
    denominator: string | number;
  }) =>
    String(v.denominator) === '1'
      ? String(v.numerator)
      : `${v.numerator}/${v.denominator}`;
  const lineRow = (x: PrintableLine) => {
    // A label alone is not a reliable system identifier: HR can use the same
    // text for a bonus or an allowance. Older lines without category stay verbatim.
    const knownLabels: Record<string, Record<string, string>> = {
      monthly_salary: { 'Monthly salary': 'monthly_salary' },
      normal_time: { 'Normal time': 'normal' },
      unpaid_leave: { unpaid_leave: 'unpaid_leave' },
      normal_adjustment: {
        'Confirmed normal-time adjustment': 'normal_adjustment',
      },
      premium_time: {
        canonical_overtime: 'canonical_overtime',
        early_ot: 'early_ot',
        late_ot: 'late_ot',
        rest_day: 'rest_day',
        public_holiday: 'public_holiday',
      },
    };
    const category = x.category ?? '';
    const categoryLabels = Object.prototype.hasOwnProperty.call(
      knownLabels,
      category
    )
      ? knownLabels[category]
      : undefined;
    const code =
      x.systemLabel === 'expense_claim' &&
      category === 'reimbursement' &&
      x.label === 'Approved reimbursement'
        ? 'reimbursement'
        : categoryLabels &&
            Object.prototype.hasOwnProperty.call(categoryLabels, x.label)
          ? categoryLabels[x.label]
          : undefined;
    const label = code
      ? dual(
          hrDictionary('en')[`hr.payrollSettlement.${code}`] ?? x.label,
          hrDictionary(locale)[`hr.payrollSettlement.${code}`] ?? x.label
        )
      : x.labelTranslations
        ? dual(
            x.labelTranslations.en ?? x.label,
            x.labelTranslations[locale] ?? x.label
          )
        : x.label;
    const info = `${e.quantity}: ${fraction(x.quantity)} ${e.units[x.unit]} · ${e.rate}: ${money(x.rate.minorUnits)} / ${fraction(x.rate.per)} ${e.units[x.unit]}`;
    return `<tr><th>${escape(label)}${info ? `<br><small>${escape(info)}</small>` : ''}</th><td>${escape(money(x.amountCents))}</td></tr>`;
  };
  const leaveText = (key: string) =>
    dual(
      hrDictionary('en')[`hr.payrollSettlement.${key}`]!,
      hrDictionary(locale)[`hr.payrollSettlement.${key}`]!
    );
  const leaveRows = d.leaveSnapshot.balances.filter(
    (balance) => balance.includedInAvailable
  );
  const leave = `<section><div class="print-intro"><h2>${escape(leaveText('leaveSnapshot'))}</h2><p>${escape(leaveText('leaveSnapshotHelp'))} ${calendarDate(d.leaveSnapshot.effectiveDate)}</p></div>${
    leaveRows.length
      ? `<table><tr><th>${escape(leaveText('policyName'))}</th><th>${escape(leaveText('available'))}</th></tr>${leaveRows
          .map((balance) => {
            const original = balance.policyName.trim() || balance.policyKey;
            const name = balance.policyNameTranslations
              ? dual(
                  balance.policyNameTranslations.en ?? original,
                  balance.policyNameTranslations[locale] ?? original
                )
              : original;
            const year =
              balance.year == null
                ? ''
                : ` · ${leaveText('year')} ${balance.year}`;
            const amount = displayNumberFormat(intlLocale('en'), {
              maximumFractionDigits: 6,
            }).format(balance.availableTicks / balance.ticksPerUnit);
            return `<tr><th>${escape(name + year)}</th><td>${escape(amount + ' ' + leaveText(balance.unit))}</td></tr>`;
          })
          .join('')}</table>`
      : `<p>${escape(leaveText('noPostedLeaveBalances'))}</p>`
  }</section>`;
  const disclosed = financial
    ? `<section><h2>${escape(e.payments)}</h2><p>${escape(dual(financialNotice.en, financialNotice[locale]))} <time datetime="${escape(new Date(financial.asOf).toISOString())}">${escape(displayDateTimeFormat(intlLocale('en'), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(financial.asOf)))}</time></p><table>${financial.payments.map((p) => `<tr><th>${escape(p.kind === 'payroll_payment' ? e.payment : e.reversal)} · ${escape(p.status === 'posted' ? e.posted : e.reversed)} · ${calendarDate(p.paidOn)}</th><td>${escape(money(p.kind === 'payroll_reversal' ? -p.amountCents : p.amountCents))}</td></tr>`).join('')}</table></section>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(l[0])}</title><style>${fontCss}\nbody{font-family:"Payslip Tamil","Noto Sans Bengali","Noto Sans Myanmar","Noto Sans Thai","Noto Sans Devanagari","Noto Sans Tamil",system-ui,sans-serif;max-width:800px;margin:2rem auto;padding:0 1rem;color:#172033}table{width:100%;border-collapse:collapse;margin:1rem 0}th,td{text-align:left;border-bottom:1px solid #ddd;padding:.6rem}td:last-child{text-align:right}button{padding:.7rem 1rem} @media print{button{display:none}body{margin:0}h1,h2{page-break-after:avoid;break-after:avoid-page}tr,.print-intro{page-break-inside:avoid;break-inside:avoid}}</style></head><body><button onclick="window.print()">${escape(l[9])}</button><h1>${escape(l[0])}</h1><h2>${escape(f.companyName)}</h2><p>${escape(l[1])}: ${escape(f.personName)} · ${escape(l[2])}: ${escape(f.personCode.trim() || dual(missingCode.en, missingCode[locale]))}</p><p>${escape(l[3])}: ${calendarDate(d.period.startOn)} – ${calendarDate(d.period.endOn)}</p><h2>${escape(dual(lineKinds.en[0], lineKinds[locale][0]))}</h2><table>${lines
    .filter((x) => x.type === 'earning')
    .map(lineRow)
    .join(
      ''
    )}</table><h2>${escape(dual(lineKinds.en[1], lineKinds[locale][1]))}</h2><table>${lines
    .filter((x) => x.type === 'deduction')
    .map(lineRow)
    .join(
      ''
    )}</table><table>${row(l[5], money(d.totals.grossCents))}${row(l[6], money(d.totals.otherDeductionsCents))}${row(l[7], money(d.totals.allocatedCents))}${row(l[8], money(d.totals.netCents))}</table><p>${escape(l[10])}</p>${leave}${disclosed}</body></html>`;
}
