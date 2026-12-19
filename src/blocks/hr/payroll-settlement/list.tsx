import { useState } from 'react';

import type {
  PayrollSettlementPage,
  PayrollSettlementScope,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowsSummary as PayrollSettlementSummary } from '@/config/hr/payroll-windows';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { BatchPersonIdentity } from './batch-person-identity';
import {
  Empty,
  Entry,
  money,
  Notice,
  Pager,
  pt,
  QueryBody,
  Select,
  timestamp,
} from './common';
import { importText } from './import-copy';
import { usePayrollQuery, type PayrollContext } from './use-payroll';
import { WindowSummary } from './window-fields';

const legacyNotice: Record<string, string> = {
  en: 'Some legacy payrolls cannot be shown here. Contact HR for their historical records.',
  zh: '部分旧工资记录无法在此显示，请联系 HR 获取历史记录。',
  bn: 'কিছু পুরোনো বেতন রেকর্ড এখানে দেখানো যায় না। ঐতিহাসিক রেকর্ডের জন্য HR-এর সাথে যোগাযোগ করুন।',
  ms: 'Sesetengah rekod gaji lama tidak boleh dipaparkan di sini. Hubungi HR untuk rekod sejarah.',
  th: 'ไม่สามารถแสดงข้อมูลเงินเดือนเก่าบางรายการได้ โปรดติดต่อฝ่ายบุคคล',
  hi: 'कुछ पुराने वेतन रिकॉर्ड यहाँ नहीं दिखाए जा सकते। पुराने रिकॉर्ड के लिए HR से संपर्क करें।',
  my: 'လစာမှတ်တမ်းအဟောင်းအချို့ကို ဤနေရာတွင် မပြနိုင်ပါ။ HR ကို ဆက်သွယ်ပါ။',
  ta: 'சில பழைய ஊதியப் பதிவுகளை இங்கு காட்ட முடியாது. பழைய பதிவுகளுக்கு HR-ஐத் தொடர்புகொள்ளவும்.',
};

export function PayrollList({
  ctx,
  scope,
  open,
}: {
  ctx: PayrollContext;
  scope: PayrollSettlementScope;
  open: (id: string) => void;
}) {
  const [postingMonth, setPostingMonth] = useState(''),
    [coverageMonth, setCoverageMonth] = useState(''),
    [status, setStatus] = useState(''),
    [legacyReview, setLegacyReview] = useState(false),
    [page, setPage] = useState(1);
  const q = usePayrollQuery<
    PayrollSettlementPage<PayrollSettlementSummary> & {
      unsupportedLegacyCount?: number;
    }
  >(ctx, 'payrolls', {
    scope,
    ...(postingMonth ? { postingMonth } : {}),
    ...(coverageMonth ? { coverageMonth } : {}),
    ...(status ? { status } : {}),
    ...(scope === 'management' && legacyReview
      ? { legacyReview: 'approved_v1' }
      : {}),
    page: String(page),
    pageSize: '20',
  });
  return (
    <section className="space-y-4">
      <Notice>
        {coverageMonth
          ? importText('coverageMonthCandidates')
          : pt('filterWindowHelp')}
      </Notice>
      <div className="grid gap-3 sm:grid-cols-3">
        <Entry
          label="postingMonth"
          type="month"
          value={postingMonth}
          onChange={(v) => {
            setPostingMonth(v);
            setPage(1);
          }}
        />
        <Entry
          label="coverageMonth"
          type="month"
          value={coverageMonth}
          onChange={(v) => {
            setCoverageMonth(v);
            setPage(1);
          }}
        />
        <Select
          label="status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <option value="">{pt('all')}</option>
          {['draft', 'approved', 'void'].map((x) => (
            <option key={x} value={x}>
              {pt(x)}
            </option>
          ))}
        </Select>
      </div>
      {scope === 'management' && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={legacyReview}
            onChange={(event) => {
              setLegacyReview(event.target.checked);
              setPage(1);
            }}
          />
          {pt('legacyReviewFilter')}
        </label>
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            {!!d.unsupportedLegacyCount && (
              <Notice>{legacyNotice[getLocale()] ?? legacyNotice.en}</Notice>
            )}
            {d.items.map((x) => (
              <article key={x.id} className="space-y-2 rounded border p-4">
                <header className="flex flex-wrap justify-between gap-3">
                  {scope === 'management' ? (
                    <BatchPersonIdentity
                      person={{
                        personId: x.personId,
                        name: x.personName,
                        personCode: x.personCode,
                      }}
                    />
                  ) : (
                    <strong>{x.personName}</strong>
                  )}
                  <span className="text-right text-lg font-semibold tabular-nums">
                    {pt('net')}: {money(x.totals.netCents)}
                  </span>
                </header>
                <WindowSummary value={x.period} compact />
                <p>
                  {pt(
                    x.period.kind === 'adjustment_payable'
                      ? 'adjustment_payable'
                      : x.mode
                  )}{' '}
                  · {pt(x.status)} · {pt(x.publicationStatus)}
                </p>
                {x.publishedAt !== null && (
                  <p>
                    {pt('publishedAt')}:{' '}
                    {timestamp(x.publishedAt, x.period.timezone)}
                  </p>
                )}
                {x.canOpenRecord && (
                  <Button variant="outline" onClick={() => open(x.id)}>
                    {pt('open')}
                  </Button>
                )}
              </article>
            ))}
            {!d.items.length && (
              <Empty kind="payroll">{pt('emptyPayrolls')}</Empty>
            )}
            <Pager
              page={d.page}
              total={d.total}
              pageSize={d.pageSize}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
