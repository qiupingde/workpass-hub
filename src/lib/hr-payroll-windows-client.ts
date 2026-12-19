import type {
  PayrollWindowsCommand,
  PayrollWindowsCommandResult,
  PayrollWindowsReadResult,
} from '@/config/hr/payroll-windows';
import { getLocale } from '@/paraglide/runtime.js';

import { ApiError, apiGet, apiPost } from './api-client';
import { parsePayrollComparison } from './payroll-comparison-contract';

const comparisonError: Record<string, string> = {
  en: 'Payroll comparison is unavailable or requires a server update. Refresh and try again.',
  zh: '工资比较数据不可用或服务端需要更新，请刷新后重试。',
  bn: 'বেতন তুলনা অনুপলব্ধ বা সার্ভার আপডেট প্রয়োজন। রিফ্রেশ করে আবার চেষ্টা করুন।',
  ms: 'Perbandingan gaji tidak tersedia atau pelayan perlu dikemas kini. Muat semula dan cuba lagi.',
  th: 'ไม่สามารถเปรียบเทียบเงินเดือนหรือต้องอัปเดตเซิร์ฟเวอร์ โปรดรีเฟรชแล้วลองอีกครั้ง',
  hi: 'वेतन तुलना उपलब्ध नहीं है या सर्वर अपडेट चाहिए। रीफ़्रेश करके फिर प्रयास करें।',
  my: 'လစာနှိုင်းယှဉ်ချက် မရနိုင်ပါ သို့မဟုတ် ဆာဗာကို အပ်ဒိတ်လုပ်ရန် လိုသည်။ ပြန်လည်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။',
  ta: 'ஊதிய ஒப்பீடு கிடைக்கவில்லை அல்லது சேவையகப் புதுப்பிப்பு தேவை. புதுப்பித்து மீண்டும் முயற்சிக்கவும்.',
};

const upgradeMessage: Record<string, string> = {
  en: 'Update your app or browser client to view payroll details.',
  zh: '请更新应用或网页客户端后查看工资详情。',
  bn: 'বেতনের বিবরণ দেখতে অ্যাপ বা ব্রাউজার ক্লায়েন্ট আপডেট করুন।',
  ms: 'Kemas kini aplikasi atau klien pelayar untuk melihat butiran gaji.',
  th: 'โปรดอัปเดตแอปหรือไคลเอนต์เบราว์เซอร์เพื่อดูรายละเอียดเงินเดือน',
  hi: 'वेतन विवरण देखने के लिए ऐप या ब्राउज़र क्लाइंट अपडेट करें।',
  my: 'လစာအသေးစိတ်ကို ကြည့်ရန် အက်ပ် သို့မဟုတ် ဘရောက်ဇာကို အပ်ဒိတ်လုပ်ပါ။',
  ta: 'ஊதிய விவரங்களைப் பார்க்க செயலி அல்லது உலாவி கிளையண்டைப் புதுப்பிக்கவும்.',
};

const coverageUpgradeMessage: Record<string, string> = {
  en: 'Payroll coverage search requires a server update.',
  zh: '工资覆盖月份筛选需要更新服务端。',
  bn: 'বেতনের সময়কাল অনুসন্ধানের জন্য সার্ভার আপডেট প্রয়োজন।',
  ms: 'Carian tempoh gaji memerlukan kemas kini pelayan.',
  th: 'การค้นหางวดเงินเดือนต้องอัปเดตเซิร์ฟเวอร์',
  hi: 'वेतन अवधि खोज के लिए सर्वर अपडेट आवश्यक है।',
  my: 'လစာကာလရှာဖွေရန် ဆာဗာကို အပ်ဒိတ်လုပ်ရန် လိုသည်။',
  ta: 'ஊதியக் காலத் தேடலுக்கு சேவையகப் புதுப்பிப்பு தேவை.',
};
const legacyFilterUpgradeMessage: Record<string, string> = {
  en: 'The historical payroll filter requires a server update.',
  zh: '旧工资筛选需要更新服务端。',
  bn: 'পুরোনো বেতন ফিল্টারের জন্য সার্ভার আপডেট প্রয়োজন।',
  ms: 'Penapis gaji lama memerlukan kemas kini pelayan.',
  th: 'ตัวกรองเงินเดือนเก่าต้องอัปเดตเซิร์ฟเวอร์',
  hi: 'पुराने वेतन फ़िल्टर के लिए सर्वर अपडेट आवश्यक है।',
  my: 'လစာဟောင်း စစ်ထုတ်ရန် ဆာဗာကို အပ်ဒိတ်လုပ်ရန် လိုသည်။',
  ta: 'பழைய ஊதிய வடிகட்டிக்கு சேவையகப் புதுப்பிப்பு தேவை.',
};

export const readPayrollWindows = <V extends keyof PayrollWindowsReadResult>(
  companyId: string,
  view: V,
  params: Record<string, string> = {},
  signal?: AbortSignal
) => {
  const employee = params.scope === 'mine';
  return apiGet<PayrollWindowsReadResult[V]>(
    '/api/hr/payroll-windows?' +
      new URLSearchParams({
        ...params,
        ...(view === 'payrolls' && params.coverageMonth
          ? { coverageFilterSemantics: 'candidates_v1' }
          : {}),
        companyId,
        view,
        settlementRepresentation: employee
          ? 'published_financial_v4'
          : 'adjustments_v3',
      }),
    { signal }
  ).then((value) => {
    if (view === 'comparison') {
      try {
        if (params.scope !== 'management') throw Error('Invalid scope');
        parsePayrollComparison(value, params.postingMonth ?? '');
      } catch {
        throw new ApiError(
          -1,
          comparisonError[getLocale()] ?? comparisonError.en,
          undefined,
          409,
          'payroll_comparison_invalid',
          true
        );
      }
    }
    if (params.expectedPublicationId || params.expectedPayrollVersion) {
      const stamp = (
        value as unknown as { sectionReadStamp?: Record<string, unknown> }
      )?.sectionReadStamp;
      const valid =
        !!stamp &&
        stamp.payrollId === params.id &&
        (params.expectedPublicationId
          ? stamp.publicationId === params.expectedPublicationId &&
            stamp.publicationContentVersion ===
              Number(params.expectedPublicationContentVersion) &&
            (!params.calculationId ||
              stamp.calculationId === params.calculationId)
          : stamp.payrollVersion === Number(params.expectedPayrollVersion) &&
            (!params.calculationId ||
              stamp.calculationId === params.calculationId));
      if (!valid)
        throw new ApiError(
          -1,
          upgradeMessage[getLocale()] ?? upgradeMessage.en,
          undefined,
          409,
          'payroll_upgrade_required',
          true
        );
    }
    if (view === 'payrolls' && params.legacyReview) {
      const row = (value && typeof value === 'object'
        ? value
        : {}) as unknown as Record<string, unknown>;
      if (
        params.scope !== 'management' ||
        params.legacyReview !== 'approved_v1' ||
        row.legacyReview !== 'approved_v1' ||
        !Array.isArray(row.items) ||
        !row.items.every(
          (item: Record<string, unknown>) =>
            item.mode === 'legacy_manual' && item.status === 'approved'
        )
      )
        throw new ApiError(
          -1,
          legacyFilterUpgradeMessage[getLocale()] ??
            legacyFilterUpgradeMessage.en,
          undefined,
          409,
          'payroll_upgrade_required',
          true
        );
    }
    if (
      view === 'payrolls' &&
      params.coverageMonth &&
      (value as unknown as Record<string, unknown>)?.coverageFilterSemantics !==
        'candidates_v1'
    )
      throw new ApiError(
        -1,
        coverageUpgradeMessage[getLocale()] ?? coverageUpgradeMessage.en,
        undefined,
        409,
        'payroll_coverage_filter_upgrade_required',
        true
      );
    if (
      employee &&
      [
        'payrolls',
        'payroll',
        'lines',
        'sources',
        'timeProvenances',
        'timeSlices',
        'roundingAllocations',
        'deferredAllowances',
        'historicalAllocations',
      ].includes(view)
    ) {
      const row = (value && typeof value === 'object'
        ? value
        : {}) as unknown as Record<string, unknown>;
      let valid =
        row.settlementRepresentation === 'published_financial_v4' &&
        ((view !== 'payroll' && view !== 'payrolls') ||
          row.publicVersionBasis === 'payroll_publication_revision') &&
        (view !== 'historicalAllocations' ||
          row.basis === 'payroll_approval_snapshot');
      if (view === 'payrolls')
        valid =
          valid &&
          Array.isArray(row.items) &&
          row.items.every(
            (x: Record<string, unknown>) =>
              x.settlementRepresentation === 'published_financial_v4' &&
              x.publicVersionBasis === 'payroll_publication_revision' &&
              Number.isSafeInteger(x.version) &&
              typeof x.publicationId === 'string'
          );
      if (view === 'payroll') {
        const snapshot = row.publishedFinancialSnapshot as
          | { asOf?: unknown; payments?: unknown }
          | null
          | undefined;
        const payment = row.currentPayment as
          | Record<string, unknown>
          | null
          | undefined;
        valid =
          valid &&
          !!payment &&
          payment.status === 'unavailable' &&
          payment.paidCents === null &&
          payment.outstandingCents === null &&
          payment.bankReservedCents === null &&
          payment.availableToPayCents === null &&
          (snapshot == null
            ? row.paymentCount === null && row.paymentCountAsOf === null
            : Array.isArray(snapshot.payments) &&
              row.paymentCount === snapshot.payments.length &&
              row.paymentCountAsOf === snapshot.asOf);
      }
      if (!valid)
        throw new ApiError(
          -1,
          upgradeMessage[getLocale()] ?? upgradeMessage.en,
          undefined,
          409,
          'payroll_upgrade_required',
          true
        );
    }
    return value;
  });
};

export const previewPayrollWindows = (
  companyId: string,
  data: Extract<PayrollWindowsCommand, { action: 'preview' }>['data'],
  signal?: AbortSignal
) =>
  apiPost<PayrollWindowsCommandResult['preview']>(
    '/api/hr/payroll-windows',
    { companyId, action: 'preview', data },
    { signal }
  );
