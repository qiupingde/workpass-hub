import { useRef, useState } from 'react';

import type { PayrollWindowsDetail } from '@/config/hr/payroll-windows';
import { apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { calendarDate, money, timestamp } from './common';
import type { PayrollContext } from './use-payroll';

const copy: Record<string, string[]> = {
  en: [
    'Published financial snapshot',
    'Historical values at publication; not the current balance or proof of payment.',
    'No historical financial snapshot is available.',
    'Published at',
    'Net amount',
    'Paid amount',
    'Payable',
    'Recoverable',
    'Bank reserved',
    'Publish financial snapshot',
    'Reason for publication',
    'I confirm I am disclosing this historical financial snapshot to the employee.',
    'Publish',
    'Unable to publish. Publish all approved corrections first, including leave-source corrections.',
    'Published.',
    'This action only publishes information; it does not transfer money.',
  ],
  zh: [
    '已发布财务快照',
    '发布时的历史数据，不是当前余额，也不证明付款。',
    '暂无可用的历史财务快照。',
    '发布时间',
    '净额',
    '已登记付款',
    '应付金额',
    '应收回金额',
    '银行预留',
    '发布财务快照',
    '发布原因',
    '我确认向员工公开此历史财务快照。',
    '发布',
    '发布失败。请先公开全部已批准更正，包括补假工资更正。',
    '已发布。',
    '此操作仅公开信息，不会转账。',
  ],
  bn: [
    'প্রকাশিত আর্থিক স্ন্যাপশট',
    'প্রকাশের সময়কার তথ্য; বর্তমান বকেয়া বা অর্থপ্রদানের প্রমাণ নয়।',
    'ঐতিহাসিক আর্থিক স্ন্যাপশট নেই।',
    'প্রকাশের সময়',
    'নিট পরিমাণ',
    'নথিভুক্ত প্রদান',
    'প্রদেয়',
    'ফেরতযোগ্য',
    'ব্যাংকে সংরক্ষিত',
    'আর্থিক স্ন্যাপশট প্রকাশ',
    'প্রকাশের কারণ',
    'আমি কর্মীর কাছে এই ঐতিহাসিক আর্থিক স্ন্যাপশট প্রকাশ নিশ্চিত করছি।',
    'প্রকাশ',
    'প্রকাশ ব্যর্থ। আগে ছুটি-সংক্রান্ত সব অনুমোদিত সংশোধন প্রকাশ করুন।',
    'প্রকাশিত।',
    'এটি শুধু তথ্য প্রকাশ করে; অর্থ স্থানান্তর করে না।',
  ],
  ms: [
    'Penyata kewangan diterbitkan',
    'Nilai sejarah pada masa penerbitan; bukan baki semasa atau bukti bayaran.',
    'Tiada penyata kewangan sejarah tersedia.',
    'Masa penerbitan',
    'Jumlah bersih',
    'Bayaran direkodkan',
    'Perlu dibayar',
    'Perlu dipulihkan',
    'Rizab bank',
    'Terbitkan penyata kewangan',
    'Sebab penerbitan',
    'Saya mengesahkan pendedahan penyata kewangan sejarah ini kepada pekerja.',
    'Terbitkan',
    'Penerbitan gagal. Terbitkan semua pembetulan diluluskan termasuk pembetulan cuti dahulu.',
    'Diterbitkan.',
    'Tindakan ini hanya menerbitkan maklumat; tiada pemindahan wang.',
  ],
  th: [
    'ข้อมูลการเงินที่เผยแพร่',
    'ข้อมูลย้อนหลัง ณ เวลาเผยแพร่ ไม่ใช่ยอดปัจจุบันหรือหลักฐานการชำระเงิน',
    'ไม่มีข้อมูลการเงินย้อนหลัง',
    'เวลาเผยแพร่',
    'ยอดสุทธิ',
    'ยอดชำระที่บันทึก',
    'ยอดต้องจ่าย',
    'ยอดเรียกคืน',
    'ยอดสำรองธนาคาร',
    'เผยแพร่ข้อมูลการเงิน',
    'เหตุผลในการเผยแพร่',
    'ข้าพเจ้ายืนยันการเปิดเผยข้อมูลย้อนหลังนี้แก่พนักงาน',
    'เผยแพร่',
    'เผยแพร่ไม่สำเร็จ โปรดเผยแพร่รายการแก้ไขที่อนุมัติทั้งหมดรวมถึงการแก้ไขการลาก่อน',
    'เผยแพร่แล้ว',
    'การดำเนินการนี้เผยแพร่ข้อมูลเท่านั้น ไม่โอนเงิน',
  ],
  hi: [
    'प्रकाशित वित्तीय स्नैपशॉट',
    'प्रकाशन के समय के ऐतिहासिक आँकड़े; वर्तमान बकाया या भुगतान का प्रमाण नहीं।',
    'ऐतिहासिक वित्तीय स्नैपशॉट उपलब्ध नहीं है।',
    'प्रकाशन का समय',
    'शुद्ध राशि',
    'दर्ज भुगतान',
    'देय',
    'वसूल योग्य',
    'बैंक आरक्षित',
    'वित्तीय स्नैपशॉट प्रकाशित करें',
    'प्रकाशन का कारण',
    'मैं कर्मचारी को यह ऐतिहासिक वित्तीय स्नैपशॉट दिखाने की पुष्टि करता हूँ।',
    'प्रकाशित करें',
    'प्रकाशन विफल। पहले छुट्टी सहित सभी स्वीकृत संशोधन प्रकाशित करें।',
    'प्रकाशित।',
    'यह केवल जानकारी प्रकाशित करता है; धन हस्तांतरण नहीं करता।',
  ],
  my: [
    'ထုတ်ပြန်ထားသော ငွေကြေးမှတ်တမ်း',
    'ထုတ်ပြန်ချိန်ရှိ ယခင်အချက်အလက်ဖြစ်ပြီး လက်ရှိလက်ကျန် သို့မဟုတ် ပေးချေမှုအထောက်အထား မဟုတ်ပါ။',
    'ယခင်ငွေကြေးမှတ်တမ်း မရှိပါ။',
    'ထုတ်ပြန်ချိန်',
    'အသားတင်',
    'မှတ်တမ်းတင် ပေးချေငွေ',
    'ပေးရန်',
    'ပြန်လည်ရယူရန်',
    'ဘဏ်တွင် သီးသန့်ထားငွေ',
    'ငွေကြေးမှတ်တမ်း ထုတ်ပြန်ရန်',
    'ထုတ်ပြန်ရသည့် အကြောင်းရင်း',
    'ဤယခင်ငွေကြေးမှတ်တမ်းကို ဝန်ထမ်းထံ ထုတ်ပြန်ရန် အတည်ပြုပါသည်။',
    'ထုတ်ပြန်ရန်',
    'ထုတ်ပြန်၍မရပါ။ ခွင့်ပြင်ဆင်ချက်အပါအဝင် အတည်ပြုပြင်ဆင်ချက်အားလုံးကို ဦးစွာ ထုတ်ပြန်ပါ။',
    'ထုတ်ပြန်ပြီး။',
    'အချက်အလက်သာ ထုတ်ပြန်ပြီး ငွေမလွှဲပါ။',
  ],
  ta: [
    'வெளியிடப்பட்ட நிதி விவரம்',
    'வெளியிட்ட நேரத்தின் வரலாற்று மதிப்புகள்; தற்போதைய நிலுவையோ கட்டணச் சான்றோ அல்ல.',
    'வரலாற்று நிதி விவரம் கிடைக்கவில்லை.',
    'வெளியிட்ட நேரம்',
    'நிகர தொகை',
    'பதிவு செய்த கட்டணம்',
    'செலுத்த வேண்டியது',
    'திரும்பப் பெற வேண்டியது',
    'வங்கியில் ஒதுக்கப்பட்டது',
    'நிதி விவரத்தை வெளியிடு',
    'வெளியிடுவதற்கான காரணம்',
    'இந்த வரலாற்று நிதி விவரத்தை பணியாளருக்கு வெளியிட உறுதிப்படுத்துகிறேன்.',
    'வெளியிடு',
    'வெளியிட முடியவில்லை. விடுப்பு திருத்தங்கள் உட்பட அங்கீகரிக்கப்பட்ட எல்லா திருத்தங்களையும் முதலில் வெளியிடவும்.',
    'வெளியிடப்பட்டது.',
    'இது தகவலை மட்டும் வெளியிடுகிறது; பணம் பரிமாற்றாது.',
  ],
};
const paymentCopy: Record<string, string[]> = {
  en: [
    'Payment records at publication',
    'Payment',
    'Reversal',
    'Posted',
    'Reversed',
  ],
  zh: ['发布时的付款记录', '付款', '冲正', '已登记', '已冲正'],
  bn: [
    'প্রকাশের সময় অর্থপ্রদানের রেকর্ড',
    'অর্থপ্রদান',
    'বাতিল',
    'নথিভুক্ত',
    'বাতিল',
  ],
  ms: [
    'Rekod bayaran semasa penerbitan',
    'Pembayaran',
    'Pembalikan',
    'Direkodkan',
    'Dibatalkan',
  ],
  th: [
    'รายการชำระเงิน ณ เวลาเผยแพร่',
    'การชำระเงิน',
    'การกลับรายการ',
    'บันทึกแล้ว',
    'กลับรายการแล้ว',
  ],
  hi: [
    'प्रकाशन के समय भुगतान रिकॉर्ड',
    'भुगतान',
    'वापसी प्रविष्टि',
    'दर्ज',
    'वापस',
  ],
  my: [
    'ထုတ်ပြန်ချိန် ငွေပေးချေမှုမှတ်တမ်း',
    'ငွေပေးချေမှု',
    'ပြန်လည်ပြင်ဆင်မှု',
    'မှတ်တမ်းတင်ပြီး',
    'ပြန်လည်ပြင်ဆင်ပြီး',
  ],
  ta: [
    'வெளியிட்ட நேரத்தில் கட்டணப் பதிவுகள்',
    'கட்டணம்',
    'திரும்பப் பதிவு',
    'பதிவு செய்யப்பட்டது',
    'திரும்பப் பதிவு செய்யப்பட்டது',
  ],
};
const sourceCopy: Record<string, string> = {
  en: 'Published leave correction',
  zh: '已公开的补假工资更正',
  bn: 'প্রকাশিত ছুটি সংশোধন',
  ms: 'Pembetulan cuti diterbitkan',
  th: 'การแก้ไขการลาที่เผยแพร่',
  hi: 'प्रकाशित छुट्टी सुधार',
  my: 'ထုတ်ပြန်ထားသော ခွင့်ပြင်ဆင်ချက်',
  ta: 'வெளியிடப்பட்ட விடுப்பு திருத்தம்',
};
export function PublicFinancialSnapshot({
  value: d,
  ctx,
  scope,
  onRefresh,
}: {
  value: PayrollWindowsDetail;
  ctx: PayrollContext;
  scope: 'mine' | 'management';
  onRefresh: () => void;
}) {
  const l = copy[getLocale()] ?? copy.en,
    pl = paymentCopy[getLocale()] ?? paymentCopy.en,
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [state, setState] = useState<'idle' | 'failed' | 'done'>('idle');
  const key = useRef<{ fingerprint: string; id: string } | null>(null),
    snapshot = d.publishedFinancialSnapshot;
  const publish = async () => {
    if (
      !d.canPublishFinancialSnapshot ||
      !d.publication ||
      !confirmed ||
      !reason.trim() ||
      busy
    )
      return;
    if (
      typeof window !== 'undefined' &&
      !window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      )
    )
      return;
    const fingerprint = [
      ctx.userId,
      ctx.companyId,
      d.id,
      d.publication.id,
      reason.trim(),
    ].join('|');
    if (key.current?.fingerprint !== fingerprint)
      key.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true);
    try {
      await apiPost('/api/hr/payroll-adjustments', {
        companyId: ctx.companyId,
        action: 'financialSnapshot.publish',
        data: {
          id: d.id,
          publicationId: d.publication.id,
          reason: reason.trim(),
          confirmedRelease: true,
          idempotencyKey: key.current.id,
        },
      });
      setState('done');
      setConfirmed(false);
      setReason('');
      key.current = null;
      onRefresh();
    } catch {
      setState('failed');
    } finally {
      setBusy(false);
    }
  };
  if (scope === 'management' && !d.canPublishFinancialSnapshot) return null;
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{l[0]}</h3>
      <p className="text-muted-foreground text-sm">{l[1]}</p>
      {scope === 'mine' ? (
        snapshot ? (
          <>
            <dl className="grid gap-2 text-sm">
              <div>
                {l[3]}: {timestamp(snapshot.asOf, d.period.timezone)}
              </div>
              <div>
                {l[4]}: {money(snapshot.targetNetCents)}
              </div>
              <div>
                {l[5]}: {money(snapshot.paidCents)}
              </div>
              <div>
                {l[6]}: {money(snapshot.payableCents)}
              </div>
              <div>
                {l[7]}: {money(snapshot.recoverableCents)}
              </div>
              <div>
                {l[8]}: {money(snapshot.bankReservedCents)}
              </div>
            </dl>
            {snapshot.sources?.map((source, i) => (
              <div key={i} className="text-sm">
                {sourceCopy[getLocale()] ?? sourceCopy.en}:{' '}
                {money(source.signedDeltaCents)} ·{' '}
                {timestamp(source.approvedAt, d.period.timezone)}
              </div>
            ))}
            {snapshot.payments.length > 0 && (
              <div>
                <h4 className="font-medium">{pl[0]}</h4>
                <ul className="space-y-1 text-sm">
                  {snapshot.payments.map((p, i) => (
                    <li key={i}>
                      {calendarDate(p.paidOn)} ·{' '}
                      {p.kind === 'payroll_reversal' ? pl[2] : pl[1]} ·{' '}
                      {p.status === 'reversed' ? pl[4] : pl[3]} ·{' '}
                      {money(
                        p.kind === 'payroll_reversal'
                          ? -p.amountCents
                          : p.amountCents
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <p>{l[2]}</p>
        )
      ) : (
        <>
          <p className="text-sm">{l[15]}</p>
          <label className="block text-sm">
            {l[10]}
            <textarea
              className="mt-1 block w-full rounded border p-2"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
            />
          </label>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {l[11]}
          </label>
          <Button
            onClick={publish}
            disabled={busy || !reason.trim() || !confirmed}
          >
            {l[12]}
          </Button>
          {state === 'failed' && <p role="alert">{l[13]}</p>}
          {state === 'done' && <p role="status">{l[14]}</p>}
        </>
      )}
    </section>
  );
}
