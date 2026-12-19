import { getLocale } from '@/paraglide/runtime';

const labels: Record<string, [string, string, string]> = {
  en: [
    'Withdraw draft',
    'Reason for withdrawing draft',
    'Withdraw this draft? Its history and files will be retained.',
  ],
  zh: ['撤销草稿', '撤销草稿的原因', '确认撤销此草稿？历史记录和附件将保留。'],
  bn: [
    'খসড়া প্রত্যাহার',
    'খসড়া প্রত্যাহারের কারণ',
    'এই খসড়া প্রত্যাহার করবেন? ইতিহাস ও ফাইল সংরক্ষিত থাকবে।',
  ],
  ms: [
    'Tarik balik draf',
    'Sebab menarik balik draf',
    'Tarik balik draf ini? Sejarah dan fail akan disimpan.',
  ],
  th: [
    'ถอนฉบับร่าง',
    'เหตุผลในการถอนฉบับร่าง',
    'ถอนฉบับร่างนี้หรือไม่ ประวัติและไฟล์จะยังคงอยู่',
  ],
  hi: [
    'मसौदा वापस लें',
    'मसौदा वापस लेने का कारण',
    'यह मसौदा वापस लें? इतिहास और फ़ाइलें सुरक्षित रहेंगी।',
  ],
  my: [
    'မူကြမ်း ပြန်ရုပ်သိမ်းရန်',
    'မူကြမ်း ပြန်ရုပ်သိမ်းရသည့် အကြောင်းရင်း',
    'ဤမူကြမ်းကို ပြန်ရုပ်သိမ်းမလား။ မှတ်တမ်းနှင့် ဖိုင်များကို သိမ်းထားပါမည်။',
  ],
  ta: [
    'வரைவைத் திரும்பப் பெறுக',
    'வரைவைத் திரும்பப் பெறுவதற்கான காரணம்',
    'இந்த வரைவைத் திரும்பப் பெறவா? வரலாறும் கோப்புகளும் சேமிக்கப்படும்.',
  ],
};
export const discardTextFor = (locale: string, index: 0 | 1 | 2) =>
  (labels[locale] ?? labels.en)[index];
export const discardText = (index: 0 | 1 | 2) =>
  discardTextFor(getLocale(), index);
