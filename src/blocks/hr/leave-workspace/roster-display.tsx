import { getLocale } from '@/paraglide/runtime';

import type { RosterDisplay } from './roster-display-model';

const copy: Record<string, string[]> = {
  en: [
    'Shift leave details',
    'Business day',
    'Calendar day',
    'Time',
    'The business day can differ from the calendar day. Times and charged minutes come from the server.',
  ],
  zh: [
    '班次请假明细',
    '业务日',
    '实际日期',
    '时间',
    '业务日可能与实际日期不同；时间及计费分钟由服务端计算。',
  ],
  bn: [
    'শিফট ছুটির বিবরণ',
    'কর্মদিবস',
    'ক্যালেন্ডারের দিন',
    'সময়',
    'কর্মদিবস ক্যালেন্ডারের দিন থেকে আলাদা হতে পারে। সময় ও গণনার মিনিট সার্ভার থেকে আসে।',
  ],
  ms: [
    'Butiran cuti syif',
    'Hari kerja',
    'Hari kalendar',
    'Masa',
    'Hari kerja boleh berbeza daripada hari kalendar. Masa dan minit dikira oleh pelayan.',
  ],
  th: [
    'รายละเอียดการลาตามกะ',
    'วันทำงาน',
    'วันที่ปฏิทิน',
    'เวลา',
    'วันทำงานอาจต่างจากวันที่ปฏิทิน เวลาและนาทีคิดโดยเซิร์ฟเวอร์',
  ],
  hi: [
    'शिफ्ट अवकाश विवरण',
    'कार्य दिवस',
    'कैलेंडर दिन',
    'समय',
    'कार्य दिवस कैलेंडर दिन से अलग हो सकता है। समय और गणना मिनट सर्वर से आते हैं।',
  ],
  ta: [
    'ஷிப்ட் விடுப்பு விவரம்',
    'வேலை நாள்',
    'காலண்டர் நாள்',
    'நேரம்',
    'வேலை நாள் காலண்டர் நாளிலிருந்து மாறலாம். நேரத்தையும் நிமிடங்களையும் சேவையகம் கணக்கிடுகிறது.',
  ],
  my: [
    'အလှည့်ကျခွင့်အသေးစိတ်',
    'လုပ်ငန်းနေ့',
    'ပြက္ခဒိန်နေ့',
    'အချိန်',
    'လုပ်ငန်းနေ့နှင့် ပြက္ခဒိန်နေ့ ကွာနိုင်သည်။ အချိန်နှင့် မိနစ်များကို ဆာဗာက တွက်ချက်သည်။',
  ],
};
const time = (v: number) =>
  `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
export function RosterPreviewDetails({ value }: { value: RosterDisplay }) {
  const locale = getLocale();
  const t = copy[locale] || copy.en;
  const date = (d: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(`${d}T00:00:00Z`));
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label={t[0]}>
      <h3 className="font-semibold">{t[0]}</h3>
      <p className="text-muted-foreground text-sm">{t[4]}</p>
      <ul className="space-y-2">
        {value.segments.map((s) => (
          <li
            key={`${s.date}:${s.startMinute}`}
            className="bg-muted/40 rounded-lg p-3 text-sm"
          >
            <p>
              {t[1]} · {date(s.businessDate)}
            </p>
            <p>
              {t[2]} · {date(s.date)}
            </p>
            <p>
              {t[3]} · {time(s.startMinute)}–{time(s.endMinute)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
