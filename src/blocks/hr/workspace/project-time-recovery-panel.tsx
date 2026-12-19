import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import type { useProjectTimeRecovery } from './project-time-recovery';
import { projectTimeReportKey } from './project-time-report-cache';

const words: Record<string, string[]> = {
  en: [
    'Unconfirmed project allocations',
    'Check result',
    'Not confirmed. The original request may still complete.',
    'Remove reminder',
    'Remove this reminder? The original request may still complete. Check the allocation before saving again.',
    'Could not check. Try again.',
    'Recovery information is unavailable; new saves are disabled.',
    'Checking recovery information…',
    'Resolve the unconfirmed save in Project time summary before saving again.',
    'The server confirmed the save. Refresh the summary to see the current allocation.',
  ],
  zh: [
    '待核实的项目归属',
    '核对结果',
    '尚未确认，原保存仍可能完成。',
    '移除提醒',
    '确定移除此提醒？原保存仍可能完成，请再次保存前先核对工时归属。',
    '核对失败，请重试。',
    '本机恢复信息不可用，暂时不能保存。',
    '正在检查恢复信息…',
    '请先在“项目工时汇总”中核对待确认的保存，再次保存。',
    '服务端已确认保存，请刷新汇总查看当前归属。',
  ],
  bn: [
    'অযাচাইকৃত প্রকল্প বরাদ্দ',
    'ফল যাচাই',
    'নিশ্চিত নয়। মূল সংরক্ষণ এখনও সম্পন্ন হতে পারে।',
    'স্মরণ সরান',
    'স্মরণ সরাবেন? মূল সংরক্ষণ এখনও সম্পন্ন হতে পারে। আবার সংরক্ষণের আগে বরাদ্দ যাচাই করুন।',
    'যাচাই করা যায়নি। আবার চেষ্টা করুন।',
    'পুনরুদ্ধারের তথ্য নেই; নতুন সংরক্ষণ বন্ধ।',
    'পুনরুদ্ধারের তথ্য যাচাই হচ্ছে…',
    'আবার সংরক্ষণের আগে প্রকল্প সময়ের সারাংশে অনিশ্চিত সংরক্ষণ যাচাই করুন।',
    'সার্ভার সংরক্ষণ নিশ্চিত করেছে। বর্তমান বরাদ্দ দেখতে সারাংশ রিফ্রেশ করুন।',
  ],
  ms: [
    'Agihan projek belum disahkan',
    'Semak hasil',
    'Belum disahkan. Simpanan asal masih boleh selesai.',
    'Buang peringatan',
    'Buang peringatan? Simpanan asal masih boleh selesai. Semak agihan sebelum menyimpan lagi.',
    'Semakan gagal. Cuba lagi.',
    'Maklumat pemulihan tidak tersedia; simpanan baharu disekat.',
    'Menyemak maklumat pemulihan…',
    'Semak simpanan belum disahkan dalam Ringkasan masa projek sebelum menyimpan lagi.',
    'Pelayan mengesahkan simpanan. Segarkan ringkasan untuk melihat agihan semasa.',
  ],
  th: [
    'การจัดสรรโครงการที่ยังไม่ยืนยัน',
    'ตรวจสอบผล',
    'ยังไม่ยืนยัน การบันทึกเดิมอาจยังสำเร็จ',
    'ลบการเตือน',
    'ลบการเตือนหรือไม่ การบันทึกเดิมอาจยังสำเร็จ โปรดตรวจสอบการจัดสรรก่อนบันทึกอีกครั้ง',
    'ตรวจสอบไม่ได้ โปรดลองอีกครั้ง',
    'ข้อมูลกู้คืนไม่พร้อมใช้งาน จึงปิดการบันทึกใหม่',
    'กำลังตรวจสอบข้อมูลกู้คืน…',
    'โปรดตรวจสอบการบันทึกที่ยังไม่ยืนยันในสรุปเวลางานโครงการก่อนบันทึกอีกครั้ง',
    'เซิร์ฟเวอร์ยืนยันการบันทึกแล้ว โปรดรีเฟรชสรุปเพื่อดูการจัดสรรปัจจุบัน',
  ],
  hi: [
    'असत्यापित परियोजना आवंटन',
    'परिणाम जाँचें',
    'अभी पुष्टि नहीं हुई। मूल सहेजना पूरा हो सकता है।',
    'अनुस्मारक हटाएँ',
    'अनुस्मारक हटाएँ? मूल सहेजना पूरा हो सकता है। फिर सहेजने से पहले आवंटन जाँचें।',
    'जाँच विफल। फिर प्रयास करें।',
    'रिकवरी जानकारी उपलब्ध नहीं; नए सेव बंद हैं।',
    'रिकवरी जानकारी जाँची जा रही है…',
    'फिर सहेजने से पहले परियोजना समय सारांश में अपुष्ट सेव जाँचें।',
    'सर्वर ने सेव की पुष्टि की। वर्तमान आवंटन देखने के लिए सारांश ताज़ा करें।',
  ],
  my: [
    'မသေချာသေးသော စီမံကိန်းခွဲဝေမှုများ',
    'ရလဒ်စစ်ပါ',
    'မသေချာသေးပါ။ မူလသိမ်းဆည်းမှု ပြီးမြောက်နိုင်သေးသည်။',
    'သတိပေးချက်ဖယ်ရှားပါ',
    'သတိပေးချက်ဖယ်ရှားမလား။ မူလသိမ်းဆည်းမှု ပြီးမြောက်နိုင်သေးသည်။ ထပ်မသိမ်းမီ ခွဲဝေမှုကို စစ်ပါ။',
    'စစ်၍မရပါ။ ထပ်ကြိုးစားပါ။',
    'ပြန်လည်စစ်ဆေးရန် အချက်အလက်မရသဖြင့် အသစ်သိမ်း၍မရပါ။',
    'ပြန်လည်စစ်ဆေးရန် အချက်အလက်ကို စစ်နေသည်…',
    'ထပ်မသိမ်းမီ စီမံကိန်းအလုပ်ချိန်အကျဉ်းချုပ်တွင် မသေချာသေးသော သိမ်းဆည်းမှုကို စစ်ပါ။',
    'ဆာဗာက သိမ်းဆည်းမှုကို အတည်ပြုပြီးပါပြီ။ လက်ရှိခွဲဝေမှုကိုကြည့်ရန် အကျဉ်းချုပ်ကို ပြန်ဖတ်ပါ။',
  ],
  ta: [
    'உறுதிசெய்யாத திட்ட ஒதுக்கீடுகள்',
    'முடிவைச் சரிபார்',
    'இன்னும் உறுதியாகவில்லை. முந்தைய சேமிப்பு நிறைவடையலாம்.',
    'நினைவூட்டலை நீக்கு',
    'நினைவூட்டலை நீக்கவா? முந்தைய சேமிப்பு நிறைவடையலாம். மீண்டும் சேமிக்கும் முன் ஒதுக்கீட்டைச் சரிபார்க்கவும்.',
    'சரிபார்க்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.',
    'மீட்புத் தகவல் கிடைக்கவில்லை; புதிய சேமிப்புகள் தடுக்கப்பட்டுள்ளன.',
    'மீட்புத் தகவல் சரிபார்க்கப்படுகிறது…',
    'மீண்டும் சேமிக்கும் முன் திட்ட நேரச் சுருக்கத்தில் உறுதிசெய்யாத சேமிப்பைச் சரிபார்க்கவும்.',
    'சேவையகம் சேமிப்பை உறுதிசெய்தது. தற்போதைய ஒதுக்கீட்டைக் காணச் சுருக்கத்தைப் புதுப்பிக்கவும்.',
  ],
};
export const projectTimeRecoveryText = (locale: string, index: number) =>
  (words[locale] ?? words.en)[index]!;
const reply = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('confirmed') }).strict(),
  z.object({ outcome: z.literal('unresolved') }).strict(),
]);

export function ProjectTimeRecoveryPanel({
  companyId,
  userId,
  sessionId,
  controller,
  disabled,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  controller: ReturnType<typeof useProjectTimeRecovery>;
  disabled: boolean;
}) {
  const locale = getLocale();
  const tr = (index: number) => projectTimeRecoveryText(locale, index);
  const client = useQueryClient();
  const [busy, setBusy] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [results, setResults] = useState<
    Record<string, 'unresolved' | 'error'>
  >({});
  const identity = JSON.stringify([companyId, userId, sessionId]);
  const current = useRef(identity);
  current.current = identity;
  const refresh = () =>
    void client.invalidateQueries({
      queryKey: projectTimeReportKey({ userId, sessionId, companyId }),
      refetchType: 'none',
    });
  const check = async (requestKey: string) => {
    if (busy || disabled) return;
    setConfirmed(false);
    setBusy(requestKey);
    try {
      const result = reply.parse(
        await apiPost('/api/hr/project-time-receipt', { companyId, requestKey })
      );
      if (current.current !== identity) return;
      if (result.outcome === 'confirmed') {
        refresh();
        controller.forget(requestKey);
        setConfirmed(true);
      } else
        setResults((previous) => ({ ...previous, [requestKey]: 'unresolved' }));
    } catch {
      if (current.current === identity)
        setResults((previous) => ({ ...previous, [requestKey]: 'error' }));
    } finally {
      if (current.current === identity) setBusy('');
    }
  };
  if (!controller.ready)
    return <p role="alert">{tr(controller.error ? 6 : 7)}</p>;
  if (!controller.tokens.length)
    return confirmed ? <p role="status">{tr(9)}</p> : null;
  return (
    <section role="alert">
      {confirmed && <p role="status">{tr(9)}</p>}
      <p>{tr(0)}</p>
      <ul>
        {controller.tokens.map((requestKey) => (
          <li key={requestKey}>
            <code>{requestKey.slice(0, 8)}</code>{' '}
            <Button
              type="button"
              disabled={disabled || !!busy}
              onClick={() => void check(requestKey)}
            >
              {tr(1)}
            </Button>{' '}
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !!busy}
              onClick={() => {
                if (!window.confirm(tr(4))) return;
                try {
                  refresh();
                  controller.forget(requestKey);
                } catch {
                  setResults((previous) => ({
                    ...previous,
                    [requestKey]: 'error',
                  }));
                }
              }}
            >
              {tr(3)}
            </Button>
            {results[requestKey] && (
              <p>{tr(results[requestKey] === 'unresolved' ? 2 : 5)}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
