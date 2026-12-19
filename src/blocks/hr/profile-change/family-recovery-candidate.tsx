import { useEffect, useState } from 'react';
import { z } from 'zod';

import { ApiError, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import {
  familyRecoveryScope,
  listFamilyRecovery,
  removeFamilyRecovery,
  saveFamilyRecovery,
  type FamilyRecoveryToken,
} from './family-recovery-storage';

const eventName = 'hr:family-recovery-changed';
type State = {
  identity: string;
  scope: string;
  tokens: FamilyRecoveryToken[];
  error: boolean;
};
export type FamilyRecoveryController = {
  ready: boolean;
  error: boolean;
  tokens: FamilyRecoveryToken[];
  remember: (token: FamilyRecoveryToken) => void;
  forget: (token: FamilyRecoveryToken) => void;
};
/** Each identity has a distinct opaque scope. No proposal, reason or family name is persisted. */
export function useFamilyRecovery(
  enabled: boolean,
  companyId: string,
  userId: string,
  personId: string
): FamilyRecoveryController {
  const identity = JSON.stringify([companyId, userId, personId]);
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let live = true,
      scope = '';
    const refresh = () => {
      if (!live || !scope) return;
      try {
        setState({
          identity,
          scope,
          tokens: listFamilyRecovery(window.localStorage, scope),
          error: false,
        });
      } catch {
        setState({ identity, scope, tokens: [], error: true });
      }
    };
    void familyRecoveryScope(companyId, userId, personId)
      .then((s) => {
        if (live) {
          scope = s;
          refresh();
        }
      })
      .catch(() => {
        if (live) setState({ identity, scope: '', tokens: [], error: true });
      });
    window.addEventListener('storage', refresh);
    window.addEventListener(eventName, refresh);
    return () => {
      live = false;
      window.removeEventListener('storage', refresh);
      window.removeEventListener(eventName, refresh);
    };
  }, [enabled, companyId, userId, personId, identity]);
  const current = enabled && state?.identity === identity ? state : null;
  const change = (token: FamilyRecoveryToken, remove: boolean) => {
    if (!current || current.error || !current.scope)
      throw new Error('Recovery storage unavailable');
    try {
      const storage = window.localStorage;
      if (remove) removeFamilyRecovery(storage, current.scope, token);
      else saveFamilyRecovery(storage, current.scope, token);
    } finally {
      window.dispatchEvent(new Event(eventName));
    }
  };
  return {
    ready: !!current && !current.error,
    error: !!current?.error,
    tokens: current?.tokens ?? [],
    remember: (v) => change(v, false),
    forget: (v) => change(v, true),
  };
}
const words: Record<string, string[]> = {
  en: [
    'Unconfirmed family requests',
    'Check result',
    'Submitted request',
    'Withdrawal',
    'Confirmed by server. Check the request history for its current status.',
    'Not confirmed yet. It may still complete; do not assume it failed.',
    'Remove reminder',
    'Forget this reminder? The original request may still complete. Check the history before submitting again.',
    'Recovery information is unavailable. New requests are disabled.',
    'Could not check. Try again.',
  ],
  zh: [
    '待核实的家庭资料请求',
    '核对结果',
    '提交申请',
    '撤回申请',
    '服务端已确认操作；请在申请记录查看当前状态。',
    '尚未确认，原操作仍可能完成，请勿认为已经失败。',
    '移除提醒',
    '确定移除此提醒？原操作仍可能完成，请重新提交前先核对申请记录。',
    '本机恢复信息不可用，暂时不能发起新请求。',
    '核对失败，请重试。',
  ],
  bn: [
    'যাচাই বাকি পারিবারিক অনুরোধ',
    'ফল যাচাই',
    'আবেদন পাঠানো',
    'আবেদন প্রত্যাহার',
    'সার্ভার কাজটি নিশ্চিত করেছে। বর্তমান অবস্থা ইতিহাসে দেখুন।',
    'এখনও নিশ্চিত নয়; মূল কাজ সম্পন্ন হতে পারে।',
    'স্মরণ সরান',
    'স্মরণ সরাবেন? মূল অনুরোধ এখনও সম্পন্ন হতে পারে। আবার পাঠানোর আগে ইতিহাস দেখুন।',
    'পুনরুদ্ধারের তথ্য নেই; নতুন অনুরোধ বন্ধ।',
    'যাচাই করা যায়নি। আবার চেষ্টা করুন।',
  ],
  ms: [
    'Permintaan keluarga belum disahkan',
    'Semak hasil',
    'Hantar permohonan',
    'Tarik balik',
    'Operasi disahkan pelayan. Semak sejarah untuk status semasa.',
    'Belum disahkan. Operasi asal masih boleh selesai.',
    'Buang peringatan',
    'Buang peringatan? Operasi asal masih boleh selesai. Semak sejarah sebelum menghantar lagi.',
    'Maklumat pemulihan tidak tersedia; permintaan baharu disekat.',
    'Semakan gagal. Cuba lagi.',
  ],
  th: [
    'คำขอข้อมูลครอบครัวที่ยังไม่ยืนยัน',
    'ตรวจสอบผล',
    'ส่งคำขอ',
    'ถอนคำขอ',
    'เซิร์ฟเวอร์ยืนยันแล้ว โปรดดูสถานะปัจจุบันในประวัติ',
    'ยังไม่ยืนยัน คำขอเดิมอาจยังสำเร็จได้',
    'ลบการเตือน',
    'ลบการเตือนหรือไม่ คำขอเดิมอาจยังสำเร็จ โปรดตรวจสอบประวัติก่อนส่งใหม่',
    'ข้อมูลกู้คืนไม่พร้อมใช้งาน จึงปิดการส่งคำขอใหม่',
    'ตรวจสอบไม่ได้ โปรดลองอีกครั้ง',
  ],
  hi: [
    'असत्यापित परिवार अनुरोध',
    'परिणाम जाँचें',
    'अनुरोध भेजना',
    'वापस लेना',
    'सर्वर ने कार्रवाई की पुष्टि की। वर्तमान स्थिति इतिहास में देखें।',
    'अभी पुष्टि नहीं हुई। मूल कार्रवाई पूरी हो सकती है।',
    'अनुस्मारक हटाएँ',
    'अनुस्मारक हटाएँ? मूल अनुरोध अभी पूरा हो सकता है। फिर भेजने से पहले इतिहास जाँचें।',
    'रिकवरी जानकारी उपलब्ध नहीं; नए अनुरोध बंद हैं।',
    'जाँच विफल। फिर प्रयास करें।',
  ],
  my: [
    'မသေချာသေးသော မိသားစုတောင်းဆိုချက်များ',
    'ရလဒ်စစ်ဆေးပါ',
    'တောင်းဆိုချက်ပို့ခြင်း',
    'ပြန်ရုပ်သိမ်းခြင်း',
    'ဆာဗာက အတည်ပြုပြီးပါပြီ။ လက်ရှိအခြေအနေကို မှတ်တမ်းတွင်ကြည့်ပါ။',
    'မသေချာသေးပါ။ မူလလုပ်ဆောင်ချက် ပြီးမြောက်နိုင်သေးသည်။',
    'သတိပေးချက်ဖယ်ရှားပါ',
    'သတိပေးချက်ဖယ်ရှားမလား။ မူလတောင်းဆိုချက် ပြီးမြောက်နိုင်သေးသည်။ ထပ်မပို့မီ မှတ်တမ်းစစ်ပါ။',
    'ပြန်လည်စစ်ဆေးရန် အချက်အလက်မရနိုင်သဖြင့် အသစ်ပို့၍မရပါ။',
    'စစ်ဆေး၍မရပါ။ ထပ်ကြိုးစားပါ။',
  ],
  ta: [
    'உறுதிசெய்யாத குடும்பக் கோரிக்கைகள்',
    'முடிவைச் சரிபார்',
    'கோரிக்கை அனுப்புதல்',
    'திரும்பப் பெறுதல்',
    'சேவையகம் உறுதிசெய்தது. தற்போதைய நிலையை வரலாற்றில் காணவும்.',
    'இன்னும் உறுதியாகவில்லை. முந்தைய செயல் நிறைவடையலாம்.',
    'நினைவூட்டலை நீக்கு',
    'நினைவூட்டலை நீக்கவா? முந்தைய செயல் நிறைவடையலாம். மீண்டும் அனுப்பும் முன் வரலாற்றைப் பார்க்கவும்.',
    'மீட்புத் தகவல் கிடைக்கவில்லை; புதிய கோரிக்கைகள் தடுக்கப்பட்டுள்ளன.',
    'சரிபார்க்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.',
  ],
};
export const familyRecoveryText = (locale: string, n: number) =>
  (words[locale] ?? words.en)[n];
const l = (n: number) => familyRecoveryText(getLocale(), n);
const response = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('unresolved') }).strict(),
  z
    .object({
      outcome: z.literal('confirmed'),
      operation: z.enum(['submit', 'cancel']),
      requestId: z.string().min(1).max(100),
      version: z.number().int().positive(),
    })
    .strict(),
]);
export function FamilyRecoveryCandidate({
  companyId,
  controller,
  disabled,
  onAccessDenied,
}: {
  companyId: string;
  controller: FamilyRecoveryController;
  disabled: boolean;
  onAccessDenied: () => void;
}) {
  const [busy, setBusy] = useState(''),
    [results, setResults] = useState<
      Record<string, 'confirmed' | 'unresolved' | 'error'>
    >({});
  const check = async (token: FamilyRecoveryToken) => {
    if (busy || disabled) return;
    setBusy(token.requestKey);
    try {
      const value = response.parse(
        await apiPost('/api/hr/family-correction-candidate', {
          companyId,
          action: 'recover',
          data: { operation: token.operation, requestKey: token.requestKey },
        })
      );
      if (
        value.outcome === 'confirmed' &&
        (value.operation !== token.operation ||
          (token.operation === 'submit' && value.version !== 1) ||
          (token.operation === 'cancel' && value.version < 2))
      )
        throw new Error('Invalid response');
      setResults((v) => ({ ...v, [token.requestKey]: value.outcome }));
    } catch (e) {
      if (
        e instanceof ApiError &&
        (e.httpStatus === 401 || e.httpStatus === 403)
      )
        onAccessDenied();
      else setResults((v) => ({ ...v, [token.requestKey]: 'error' }));
    } finally {
      setBusy('');
    }
  };
  const remove = (token: FamilyRecoveryToken) => {
    if (busy || disabled) return;
    if (results[token.requestKey] !== 'confirmed' && !window.confirm(l(7)))
      return;
    try {
      controller.forget(token);
      setResults((v) => {
        const next = { ...v };
        delete next[token.requestKey];
        return next;
      });
    } catch {
      setResults((v) => ({ ...v, [token.requestKey]: 'error' }));
    }
  };
  if (controller.error) return <p role="alert">{l(8)}</p>;
  if (!controller.tokens.length) return null;
  return (
    <section className="space-y-2 rounded-lg border p-3">
      <h3>{l(0)}</h3>
      {controller.tokens.map((token) => (
        <div key={token.requestKey} className="space-y-2 rounded border p-2">
          <p>
            {l(token.operation === 'submit' ? 2 : 3)} ·{' '}
            {token.requestKey.slice(0, 8)}
          </p>
          {results[token.requestKey] && (
            <p role="status">
              {l(
                results[token.requestKey] === 'confirmed'
                  ? 4
                  : results[token.requestKey] === 'unresolved'
                    ? 5
                    : 9
              )}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !!busy}
              onClick={() => void check(token)}
            >
              {l(1)}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !!busy}
              onClick={() => remove(token)}
            >
              {l(6)}
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}
