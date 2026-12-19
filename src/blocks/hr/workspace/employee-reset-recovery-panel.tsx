import { useRef, useState } from 'react';
import { z } from 'zod';

import type { AppLocale } from '@/config/locale';
import { ApiError, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';

import type { useEmployeeResetRecovery } from './employee-reset-recovery';

const response = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unresolved') }).strict(),
  z.object({ status: z.literal('cancelled') }).strict(),
  z
    .object({
      status: z.literal('reset'),
      result: z
        .object({
          personId: z.string().min(1).max(100),
          employeeNumber: z.string().min(1).max(32),
          requiresPasswordChange: z.boolean(),
        })
        .strict(),
    })
    .strict(),
]);
const labels: Record<AppLocale, string[]> = {
  en: [
    'Unconfirmed password reset',
    'The previous request may still complete. Check its status or safely cancel it before starting another.',
    'Check status',
    'Cancel request',
    'No receipt yet; the request may still complete.',
    'Cancelled. A delayed request with this key cannot reset the password.',
    'Password reset completed',
    'The password cannot be recovered. If it was not received, an authorized manager must reset it again.',
    'Acknowledge',
    'Could not check or cancel. Try again.',
    'Recovery storage is unavailable. Passwords cannot be reset safely on this device.',
  ],
  zh: [
    '待核实的密码重置',
    '之前的请求可能仍会完成。请先核对状态或安全取消，再进行其他操作。',
    '核对状态',
    '取消请求',
    '暂未找到回执，请求仍可能完成。',
    '已取消；使用此编号迟到的请求不能重置密码。',
    '密码已重置',
    '密码无法找回；如未收到，请由授权人员再次重置。',
    '我已知悉',
    '无法核对或取消，请重试。',
    '恢复记录不可用，暂时无法在此设备安全重置密码。',
  ],
  bn: [
    'অনিশ্চিত পাসওয়ার্ড রিসেট',
    'আগের অনুরোধ এখনও সম্পন্ন হতে পারে। আগে অবস্থা যাচাই বা নিরাপদে বাতিল করুন।',
    'অবস্থা যাচাই',
    'অনুরোধ বাতিল',
    'রসিদ নেই; অনুরোধ সম্পন্ন হতে পারে।',
    'বাতিল হয়েছে; বিলম্বিত অনুরোধ পাসওয়ার্ড বদলাতে পারবে না।',
    'পাসওয়ার্ড রিসেট হয়েছে',
    'পাসওয়ার্ড ফেরত পাওয়া যাবে না। না পেলে অনুমোদিত ব্যবস্থাপককে আবার রিসেট করতে হবে।',
    'বুঝেছি',
    'যাচাই বা বাতিল করা যায়নি। আবার চেষ্টা করুন।',
    'পুনরুদ্ধার সংরক্ষণ অনুপলব্ধ; এই ডিভাইসে নিরাপদে রিসেট করা যাবে না।',
  ],
  ms: [
    'Tetapan semula kata laluan belum pasti',
    'Permintaan terdahulu mungkin masih selesai. Semak atau batalkan dengan selamat dahulu.',
    'Semak status',
    'Batalkan permintaan',
    'Belum ada resit; permintaan masih mungkin selesai.',
    'Dibatalkan; permintaan lewat dengan kunci ini tidak dapat menetapkan semula kata laluan.',
    'Kata laluan telah ditetapkan semula',
    'Kata laluan tidak boleh dipulihkan. Jika tidak diterima, pengurus yang dibenarkan perlu menetapkannya semula.',
    'Saya faham',
    'Tidak dapat menyemak atau membatalkan. Cuba lagi.',
    'Storan pemulihan tidak tersedia; kata laluan tidak boleh ditetapkan semula dengan selamat pada peranti ini.',
  ],
  th: [
    'การตั้งรหัสผ่านใหม่ที่ยังไม่ยืนยัน',
    'คำขอก่อนหน้าอาจยังดำเนินการอยู่ โปรดตรวจสอบหรือยกเลิกอย่างปลอดภัยก่อน',
    'ตรวจสอบสถานะ',
    'ยกเลิกคำขอ',
    'ยังไม่พบหลักฐาน คำขออาจยังดำเนินการอยู่',
    'ยกเลิกแล้ว คำขอที่มาช้าด้วยรหัสนี้จะตั้งรหัสผ่านใหม่ไม่ได้',
    'ตั้งรหัสผ่านใหม่แล้ว',
    'กู้รหัสผ่านไม่ได้ หากไม่ได้รับให้ผู้มีสิทธิ์ตั้งใหม่อีกครั้ง',
    'รับทราบ',
    'ตรวจสอบหรือยกเลิกไม่ได้ โปรดลองอีกครั้ง',
    'พื้นที่เก็บข้อมูลกู้คืนไม่พร้อม จึงตั้งรหัสผ่านใหม่อย่างปลอดภัยบนอุปกรณ์นี้ไม่ได้',
  ],
  hi: [
    'अपुष्ट पासवर्ड रीसेट',
    'पिछला अनुरोध अभी पूरा हो सकता है। पहले स्थिति जाँचें या सुरक्षित रूप से रद्द करें।',
    'स्थिति जाँचें',
    'अनुरोध रद्द करें',
    'अभी रसीद नहीं मिली; अनुरोध पूरा हो सकता है।',
    'रद्द हुआ; इस कुंजी वाला विलंबित अनुरोध पासवर्ड रीसेट नहीं कर सकता।',
    'पासवर्ड रीसेट हुआ',
    'पासवर्ड वापस नहीं मिल सकता। न मिलने पर अधिकृत प्रबंधक फिर रीसेट करे।',
    'समझ गया',
    'जाँच या रद्द नहीं कर सके। फिर प्रयास करें।',
    'रिकवरी भंडारण उपलब्ध नहीं है; इस उपकरण पर सुरक्षित रीसेट संभव नहीं है।',
  ],
  my: [
    'အတည်မပြုရသေးသော စကားဝှက်ပြန်သတ်မှတ်မှု',
    'ယခင်တောင်းဆိုမှု ပြီးစီးလာနိုင်သေးသည်။ အခြေအနေကိုစစ်ပါ သို့မဟုတ် လုံခြုံစွာပယ်ဖျက်ပါ။',
    'အခြေအနေစစ်ရန်',
    'တောင်းဆိုမှု ပယ်ဖျက်ရန်',
    'ပြေစာမတွေ့သေးပါ။ တောင်းဆိုမှု ပြီးစီးလာနိုင်သည်။',
    'ပယ်ဖျက်ပြီးပါပြီ။ ဤသော့ဖြင့် နောက်ကျလာသောတောင်းဆိုမှုက စကားဝှက်ပြန်မသတ်မှတ်နိုင်ပါ။',
    'စကားဝှက် ပြန်သတ်မှတ်ပြီး',
    'စကားဝှက်ကို ပြန်မရနိုင်ပါ။ မရရှိခဲ့လျှင် ခွင့်ရှိသူက ထပ်မံပြန်သတ်မှတ်ရမည်။',
    'သိရှိပါပြီ',
    'စစ်ဆေးခြင်း သို့မဟုတ် ပယ်ဖျက်ခြင်း မအောင်မြင်ပါ။ ထပ်ကြိုးစားပါ။',
    'ပြန်လည်ရယူမှု သိုလှောင်ရာ မရနိုင်သဖြင့် ဤစက်တွင် လုံခြုံစွာ ပြန်မသတ်မှတ်နိုင်ပါ။',
  ],
  ta: [
    'உறுதிசெய்யாத கடவுச்சொல் மீட்டமைப்பு',
    'முந்தைய கோரிக்கை இன்னும் நிறைவேறலாம். முதலில் நிலையைச் சரிபார்க்கவும் அல்லது பாதுகாப்பாக ரத்து செய்யவும்.',
    'நிலையைச் சரிபார்',
    'கோரிக்கையை ரத்து செய்',
    'இன்னும் ரசீது இல்லை; கோரிக்கை நிறைவேறலாம்.',
    'ரத்து செய்யப்பட்டது; இதே விசையுடன் தாமதமான கோரிக்கை கடவுச்சொல்லை மீட்டமைக்க முடியாது.',
    'கடவுச்சொல் மீட்டமைக்கப்பட்டது',
    'கடவுச்சொல்லை மீட்க முடியாது. கிடைக்காவிட்டால் அங்கீகரிக்கப்பட்ட மேலாளர் மீண்டும் மீட்டமைக்க வேண்டும்.',
    'புரிந்தது',
    'சரிபார்க்கவோ ரத்து செய்யவோ முடியவில்லை. மீண்டும் முயற்சிக்கவும்.',
    'மீட்பு சேமிப்பிடம் கிடைக்கவில்லை; இந்தச் சாதனத்தில் பாதுகாப்பாக மீட்டமைக்க முடியாது.',
  ],
};
export function EmployeeResetRecoveryPanel({
  companyId,
  sessionId,
  recovery,
  storageProblem,
  disabled,
  onDenied,
  onResolved,
}: {
  companyId: string;
  sessionId: string;
  recovery: ReturnType<typeof useEmployeeResetRecovery>;
  storageProblem: boolean;
  disabled: boolean;
  onDenied: () => void;
  onResolved: () => void;
}) {
  const t = labels[getLocale() as AppLocale] ?? labels.en;
  const [busy, setBusy] = useState(false),
    [state, setState] = useState<z.infer<typeof response> | null>(null),
    [error, setError] = useState(false);
  const inFlight = useRef(false),
    key = recovery.tokens[0];
  const act = async (action: 'resetReceipt' | 'cancelReset') => {
    if (!key || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      setState(
        response.parse(
          await apiPost('/api/hr/employee-access', {
            companyId,
            expectedSessionId: sessionId,
            action,
            data: { requestKey: key },
          })
        )
      );
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.responseValidated &&
        [401, 403].includes(e.httpStatus ?? 0)
      )
        onDenied();
      else setError(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  if (recovery.error || storageProblem) return <p role="alert">{t[10]}</p>;
  if (!key) return null;
  return (
    <section className="space-y-2 rounded-lg border p-3">
      <strong>{t[0]}</strong>
      <p>{t[1]}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="hr-action"
          disabled={disabled || busy}
          onClick={() => void act('resetReceipt')}
        >
          {t[2]}
        </button>
        <button
          type="button"
          className="hr-action"
          disabled={
            disabled ||
            busy ||
            state?.status === 'reset' ||
            state?.status === 'cancelled'
          }
          onClick={() => void act('cancelReset')}
        >
          {t[3]}
        </button>
      </div>
      {state?.status === 'unresolved' && <p role="status">{t[4]}</p>}
      {state?.status === 'cancelled' && <p role="status">{t[5]}</p>}
      {state?.status === 'reset' && (
        <div role="status">
          <p>
            {t[6]}: {state.result.employeeNumber}
          </p>
          <p>{t[7]}</p>
        </div>
      )}
      {state && state.status !== 'unresolved' && (
        <button
          type="button"
          className="hr-action"
          disabled={busy}
          onClick={() => {
            try {
              recovery.forget(key);
              setState(null);
              onResolved();
            } catch {
              setError(true);
            }
          }}
        >
          {t[8]}
        </button>
      )}
      {error && <p role="alert">{t[9]}</p>}
    </section>
  );
}
