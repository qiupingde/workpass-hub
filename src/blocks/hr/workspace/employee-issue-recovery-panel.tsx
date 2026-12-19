import { useRef, useState } from 'react';
import { z } from 'zod';

import type { AppLocale } from '@/config/locale';
import { ApiError, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';

import type { useEmployeeIssueRecovery } from './employee-issue-recovery';

const result = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unresolved') }).strict(),
  z.object({ status: z.literal('cancelled') }).strict(),
  z
    .object({
      status: z.literal('issued'),
      result: z
        .object({
          personId: z.string().min(1).max(100),
          employeeNumber: z.string().min(1).max(32),
          createdNewAccount: z.boolean(),
          requiresPasswordChange: z.boolean(),
          alreadyIssued: z.boolean(),
        })
        .strict(),
    })
    .strict(),
]);
const labels: Record<AppLocale, string[]> = {
  en: [
    'Unconfirmed employee access',
    'A previous request may still complete. Check it or cancel it safely before issuing another number.',
    'Check status',
    'Cancel unconfirmed request',
    'No receipt yet. The request may still complete.',
    'Request cancelled. A delayed request using this key cannot create an account.',
    'Employee number issued',
    'The initial password cannot be recovered. An authorized manager must reset it if it was not received.',
    'This person uses an existing account password.',
    'Acknowledge',
    'Could not check or cancel. Try again.',
    'Recovery storage is unavailable. Employee numbers cannot be issued safely on this device.',
  ],
  zh: [
    '待核实的员工账号',
    '之前的请求可能仍会完成。请先核对状态或安全取消，再发放其他工号。',
    '核对状态',
    '取消未确认的请求',
    '暂未找到回执，请求仍可能完成。',
    '请求已取消，使用该编号迟到的请求不能再创建账号。',
    '已发放工号',
    '初始密码无法找回；如未收到，请由授权人员重置密码。',
    '此员工使用已有账号密码。',
    '我已知悉',
    '无法核对或取消，请重试。',
    '恢复记录不可用，暂时无法在此设备安全发放工号。',
  ],
  bn: [
    'অনিশ্চিত কর্মী অ্যাক্সেস',
    'আগের অনুরোধ এখনও সম্পন্ন হতে পারে। অন্য নম্বর দেওয়ার আগে যাচাই করুন বা নিরাপদে বাতিল করুন।',
    'অবস্থা যাচাই',
    'অনিশ্চিত অনুরোধ বাতিল',
    'এখনও রসিদ নেই। অনুরোধ সম্পন্ন হতে পারে।',
    'অনুরোধ বাতিল হয়েছে; একই কী দিয়ে বিলম্বিত অনুরোধ অ্যাকাউন্ট তৈরি করতে পারবে না।',
    'কর্মী নম্বর দেওয়া হয়েছে',
    'প্রাথমিক পাসওয়ার্ড ফেরত পাওয়া যাবে না। না পেলে অনুমোদিত ব্যবস্থাপককে পুনরায় সেট করতে হবে।',
    'এই ব্যক্তি বিদ্যমান অ্যাকাউন্টের পাসওয়ার্ড ব্যবহার করেন।',
    'বুঝেছি',
    'যাচাই বা বাতিল করা যায়নি। আবার চেষ্টা করুন।',
    'পুনরুদ্ধার সংরক্ষণ অনুপলব্ধ; এই ডিভাইসে নিরাপদে নম্বর দেওয়া যাবে না।',
  ],
  ms: [
    'Akses pekerja belum pasti',
    'Permintaan terdahulu mungkin masih selesai. Semak atau batalkan dengan selamat sebelum mengeluarkan nombor lain.',
    'Semak status',
    'Batalkan permintaan belum pasti',
    'Belum ada resit. Permintaan masih mungkin selesai.',
    'Permintaan dibatalkan; permintaan lewat dengan kunci ini tidak boleh mencipta akaun.',
    'Nombor pekerja dikeluarkan',
    'Kata laluan awal tidak boleh dipulihkan. Jika tidak diterima, pengurus yang dibenarkan perlu menetapkannya semula.',
    'Orang ini menggunakan kata laluan akaun sedia ada.',
    'Saya faham',
    'Tidak dapat menyemak atau membatalkan. Cuba lagi.',
    'Storan pemulihan tidak tersedia; nombor tidak boleh dikeluarkan dengan selamat pada peranti ini.',
  ],
  th: [
    'บัญชีพนักงานที่ยังไม่ยืนยัน',
    'คำขอก่อนหน้าอาจยังดำเนินการอยู่ โปรดตรวจสอบหรือยกเลิกอย่างปลอดภัยก่อนออกรหัสอื่น',
    'ตรวจสอบสถานะ',
    'ยกเลิกคำขอที่ยังไม่ยืนยัน',
    'ยังไม่พบหลักฐาน คำขออาจยังดำเนินการอยู่',
    'ยกเลิกคำขอแล้ว คำขอที่มาช้าด้วยรหัสนี้จะสร้างบัญชีไม่ได้',
    'ออกรหัสพนักงานแล้ว',
    'กู้รหัสผ่านเริ่มต้นไม่ได้ หากไม่ได้รับ ให้ผู้มีสิทธิ์ตั้งรหัสผ่านใหม่',
    'บุคคลนี้ใช้รหัสผ่านบัญชีเดิม',
    'รับทราบ',
    'ตรวจสอบหรือยกเลิกไม่ได้ โปรดลองอีกครั้ง',
    'พื้นที่เก็บข้อมูลกู้คืนไม่พร้อม จึงออกรหัสอย่างปลอดภัยบนอุปกรณ์นี้ไม่ได้',
  ],
  hi: [
    'अपुष्ट कर्मचारी पहुँच',
    'पिछला अनुरोध अभी पूरा हो सकता है। दूसरा नंबर देने से पहले जाँचें या सुरक्षित रूप से रद्द करें।',
    'स्थिति जाँचें',
    'अपुष्ट अनुरोध रद्द करें',
    'अभी रसीद नहीं मिली। अनुरोध पूरा हो सकता है।',
    'अनुरोध रद्द हुआ। इसी कुंजी वाला विलंबित अनुरोध खाता नहीं बना सकता।',
    'कर्मचारी नंबर जारी हुआ',
    'प्रारंभिक पासवर्ड वापस नहीं मिल सकता। न मिलने पर अधिकृत प्रबंधक उसे रीसेट करे।',
    'यह व्यक्ति मौजूदा खाते का पासवर्ड उपयोग करता है।',
    'समझ गया',
    'जाँच या रद्द नहीं कर सके। फिर प्रयास करें।',
    'रिकवरी भंडारण उपलब्ध नहीं है; इस उपकरण पर सुरक्षित रूप से नंबर जारी नहीं कर सकते।',
  ],
  my: [
    'အတည်မပြုရသေးသော ဝန်ထမ်းအကောင့်',
    'ယခင်တောင်းဆိုမှု ပြီးစီးလာနိုင်သေးသည်။ နံပါတ်အသစ်မထုတ်မီ စစ်ဆေးပါ သို့မဟုတ် လုံခြုံစွာ ပယ်ဖျက်ပါ။',
    'အခြေအနေစစ်ရန်',
    'မသေချာသောတောင်းဆိုမှု ပယ်ဖျက်ရန်',
    'ပြေစာမတွေ့သေးပါ။ တောင်းဆိုမှု ပြီးစီးလာနိုင်သည်။',
    'တောင်းဆိုမှု ပယ်ဖျက်ပြီးပါပြီ။ ဤသော့ဖြင့် နောက်ကျလာသောတောင်းဆိုမှုက အကောင့်ဖန်တီးမရပါ။',
    'ဝန်ထမ်းနံပါတ် ထုတ်ပြီး',
    'ကနဦးစကားဝှက်ကို ပြန်မရနိုင်ပါ။ မရရှိခဲ့လျှင် ခွင့်ရှိသူက ပြန်သတ်မှတ်ရမည်။',
    'ဤသူသည် ရှိပြီးသားအကောင့် စကားဝှက်ကို သုံးသည်။',
    'သိရှိပါပြီ',
    'စစ်ဆေးခြင်း သို့မဟုတ် ပယ်ဖျက်ခြင်း မအောင်မြင်ပါ။ ထပ်ကြိုးစားပါ။',
    'ပြန်လည်ရယူမှု သိုလှောင်ရာ မရနိုင်သဖြင့် ဤစက်တွင် နံပါတ်ကို လုံခြုံစွာ မထုတ်နိုင်ပါ။',
  ],
  ta: [
    'உறுதிசெய்யாத பணியாளர் அணுகல்',
    'முந்தைய கோரிக்கை இன்னும் நிறைவேறலாம். வேறு எண் வழங்கும் முன் சரிபார்க்கவும் அல்லது பாதுகாப்பாக ரத்து செய்யவும்.',
    'நிலையைச் சரிபார்',
    'உறுதிசெய்யாத கோரிக்கையை ரத்து செய்',
    'இன்னும் ரசீது இல்லை. கோரிக்கை நிறைவேறலாம்.',
    'கோரிக்கை ரத்து செய்யப்பட்டது; இதே விசையுடன் தாமதமான கோரிக்கை கணக்கை உருவாக்க முடியாது.',
    'பணியாளர் எண் வழங்கப்பட்டது',
    'ஆரம்ப கடவுச்சொல்லை மீட்க முடியாது. கிடைக்காவிட்டால் அங்கீகரிக்கப்பட்ட மேலாளர் மீட்டமைக்க வேண்டும்.',
    'இவர் ஏற்கனவே உள்ள கணக்கின் கடவுச்சொல்லைப் பயன்படுத்துகிறார்.',
    'புரிந்தது',
    'சரிபார்க்கவோ ரத்து செய்யவோ முடியவில்லை. மீண்டும் முயற்சிக்கவும்.',
    'மீட்பு சேமிப்பிடம் கிடைக்கவில்லை; இந்தச் சாதனத்தில் எண்ணைப் பாதுகாப்பாக வழங்க முடியாது.',
  ],
};
export function EmployeeIssueRecoveryPanel({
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
  recovery: ReturnType<typeof useEmployeeIssueRecovery>;
  storageProblem: boolean;
  disabled: boolean;
  onDenied: () => void;
  onResolved: () => void;
}) {
  const locale = getLocale() as AppLocale,
    t = labels[locale] ?? labels.en;
  const [busy, setBusy] = useState(false),
    [state, setState] = useState<z.infer<typeof result> | null>(null),
    [error, setError] = useState(false);
  const key = recovery.tokens[0];
  const inFlight = useRef(false);
  const act = async (action: 'issueReceipt' | 'cancelIssue') => {
    if (!key || busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      const value = result.parse(
        await apiPost('/api/hr/employee-access', {
          companyId,
          expectedSessionId: sessionId,
          action,
          data: { requestKey: key },
        })
      );
      setState(value);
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
  if (recovery.error || storageProblem) return <p role="alert">{t[11]}</p>;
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
          onClick={() => void act('issueReceipt')}
        >
          {t[2]}
        </button>
        <button
          type="button"
          className="hr-action"
          disabled={
            disabled ||
            busy ||
            state?.status === 'issued' ||
            state?.status === 'cancelled'
          }
          onClick={() => void act('cancelIssue')}
        >
          {t[3]}
        </button>
      </div>
      {state?.status === 'unresolved' && <p role="status">{t[4]}</p>}
      {state?.status === 'cancelled' && <p role="status">{t[5]}</p>}
      {state?.status === 'issued' && (
        <div role="status">
          <p>
            {t[6]}: {state.result.employeeNumber}
          </p>
          <p>{state.result.createdNewAccount ? t[7] : t[8]}</p>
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
          {t[9]}
        </button>
      )}
      {error && <p role="alert">{t[10]}</p>}
    </section>
  );
}
