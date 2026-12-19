import { useRef, useState } from 'react';

import { apiPost } from '@/lib/api-client';
import { payrollAdjustmentsPath } from '@/lib/hr-payroll-adjustments-client';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import type { AdjustmentContext } from './use-adjustments';

const text: Record<string, string[]> = {
  en: [
    'Correction disclosure',
    'Published',
    'Not published',
    'Reason',
    'I confirm this action. It only changes employee visibility; no money is transferred.',
    'Publish correction',
    'Withdraw disclosure',
    'The operation failed; refresh and try again.',
  ],
  zh: [
    '补假更正公开',
    '已公开',
    '未公开',
    '原因',
    '我确认此操作仅改变员工的查看权限，不会转账。',
    '公开更正',
    '撤回公开',
    '操作失败，请刷新后重试。',
  ],
  bn: [
    'সংশোধন প্রকাশ',
    'প্রকাশিত',
    'প্রকাশিত নয়',
    'কারণ',
    'আমি নিশ্চিত করছি যে এটি শুধু কর্মীর দেখার অনুমতি বদলায়; টাকা স্থানান্তর হয় না।',
    'সংশোধন প্রকাশ',
    'প্রকাশ প্রত্যাহার',
    'কাজটি ব্যর্থ হয়েছে; আবার চেষ্টা করুন।',
  ],
  ms: [
    'Pendedahan pembetulan',
    'Diterbitkan',
    'Belum diterbitkan',
    'Sebab',
    'Saya sahkan tindakan ini hanya mengubah akses pekerja; tiada wang dipindahkan.',
    'Terbitkan pembetulan',
    'Tarik balik pendedahan',
    'Operasi gagal; muat semula dan cuba lagi.',
  ],
  th: [
    'การเปิดเผยการแก้ไข',
    'เผยแพร่แล้ว',
    'ยังไม่เผยแพร่',
    'เหตุผล',
    'ข้าพเจ้ายืนยันว่าการดำเนินการนี้เปลี่ยนสิทธิการดูเท่านั้น ไม่มีการโอนเงิน',
    'เผยแพร่การแก้ไข',
    'ถอนการเผยแพร่',
    'ดำเนินการไม่สำเร็จ โปรดโหลดใหม่และลองอีกครั้ง',
  ],
  hi: [
    'सुधार का प्रकटीकरण',
    'प्रकाशित',
    'प्रकाशित नहीं',
    'कारण',
    'मैं पुष्टि करता हूँ कि यह केवल कर्मचारी की देखने की अनुमति बदलता है; धन हस्तांतरण नहीं होता।',
    'सुधार प्रकाशित करें',
    'प्रकटीकरण वापस लें',
    'कार्रवाई विफल हुई; पुनः लोड करके प्रयास करें।',
  ],
  my: [
    'ပြင်ဆင်ချက် ထုတ်ပြန်ခြင်း',
    'ထုတ်ပြန်ပြီး',
    'မထုတ်ပြန်ရသေး',
    'အကြောင်းရင်း',
    'ဤလုပ်ဆောင်ချက်သည် ဝန်ထမ်းကြည့်ရှုခွင့်ကိုသာ ပြောင်းလဲပြီး ငွေလွှဲခြင်း မရှိကြောင်း အတည်ပြုပါသည်။',
    'ပြင်ဆင်ချက် ထုတ်ပြန်ရန်',
    'ထုတ်ပြန်မှု ပြန်ရုပ်သိမ်းရန်',
    'မအောင်မြင်ပါ။ ပြန်လည်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။',
  ],
  ta: [
    'திருத்தத்தை வெளியிடுதல்',
    'வெளியிடப்பட்டது',
    'வெளியிடப்படவில்லை',
    'காரணம்',
    'இது பணியாளரின் பார்வை அணுகலை மட்டும் மாற்றும்; பணப் பரிமாற்றம் இல்லை என உறுதிப்படுத்துகிறேன்.',
    'திருத்தத்தை வெளியிடு',
    'வெளியீட்டைத் திரும்பப் பெறு',
    'செயல்பாடு தோல்வியடைந்தது; மீண்டும் முயற்சிக்கவும்.',
  ],
};
export function LeaveSourceDisclosure({
  ctx,
  postingId,
  publication,
  onRefresh,
}: {
  ctx: AdjustmentContext;
  postingId: string;
  publication: { id: string; version: number } | null;
  onRefresh: () => void;
}) {
  const l = text[getLocale()] ?? text.en,
    [reason, setReason] = useState(''),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const key = useRef<{ fingerprint: string; id: string } | null>(null);
  const run = async () => {
    if (!reason.trim() || !confirm || busy) return;
    const fingerprint = JSON.stringify([
      ctx.companyId,
      postingId,
      publication,
      reason.trim(),
    ]);
    if (key.current?.fingerprint !== fingerprint)
      key.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true);
    setFailed(false);
    try {
      await apiPost(payrollAdjustmentsPath, {
        companyId: ctx.companyId,
        action: publication
          ? 'leaveSource.publication.withdraw'
          : 'leaveSource.publication.publish',
        data: publication
          ? {
              id: publication.id,
              version: publication.version,
              reason: reason.trim(),
              idempotencyKey: key.current.id,
            }
          : {
              postingId,
              reason: reason.trim(),
              confirmedRelease: true,
              idempotencyKey: key.current.id,
            },
      });
      key.current = null;
      setConfirm(false);
      setReason('');
      onRefresh();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-2 rounded border p-3">
      <h4 className="font-medium">{l[0]}</h4>
      <p>{publication ? l[1] : l[2]}</p>
      <label className="block">
        {l[3]}
        <textarea
          className="block w-full rounded border p-2"
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={confirm}
          onChange={(e) => setConfirm(e.target.checked)}
        />
        {l[4]}
      </label>
      <Button disabled={busy || !reason.trim() || !confirm} onClick={run}>
        {publication ? l[6] : l[5]}
      </Button>
      {failed && <p role="alert">{l[7]}</p>}
    </section>
  );
}
