import { getLocale } from '@/paraglide/runtime';

// [0] reviewer comment label, [1] withdrawal reason label, [2] withdraw button,
// [3] withdraw reason field, [4] withdraw confirmation.
type Labels = [string, string, string, string, string];
const labels: Record<string, Labels> = {
  en: [
    'Review comment',
    'Withdrawal reason',
    'Withdraw claim',
    'Reason for withdrawing claim',
    'Withdraw this claim before review? Its history and files will be retained.',
  ],
  zh: [
    '审批意见',
    '撤回原因',
    '撤回报销',
    '撤回报销的原因',
    '确认在审批前撤回此报销？历史记录和附件将保留。',
  ],
  bn: [
    'পর্যালোচনার মন্তব্য',
    'প্রত্যাহারের কারণ',
    'দাবি প্রত্যাহার',
    'দাবি প্রত্যাহারের কারণ',
    'পর্যালোচনার আগে এই দাবি প্রত্যাহার করবেন? ইতিহাস ও ফাইল সংরক্ষিত থাকবে।',
  ],
  ms: [
    'Ulasan semakan',
    'Sebab tarik balik',
    'Tarik balik tuntutan',
    'Sebab menarik balik tuntutan',
    'Tarik balik tuntutan ini sebelum disemak? Sejarah dan fail akan disimpan.',
  ],
  th: [
    'ความเห็นของผู้อนุมัติ',
    'เหตุผลในการถอน',
    'ถอนคำขอเบิก',
    'เหตุผลในการถอนคำขอเบิก',
    'ถอนคำขอเบิกนี้ก่อนการพิจารณาหรือไม่ ประวัติและไฟล์จะยังคงอยู่',
  ],
  hi: [
    'समीक्षा टिप्पणी',
    'वापस लेने का कारण',
    'दावा वापस लें',
    'दावा वापस लेने का कारण',
    'समीक्षा से पहले यह दावा वापस लें? इतिहास और फ़ाइलें सुरक्षित रहेंगी।',
  ],
  my: [
    'စိစစ်သူ၏ မှတ်ချက်',
    'ပြန်ရုပ်သိမ်းရသည့် အကြောင်းရင်း',
    'တောင်းခံမှု ပြန်ရုပ်သိမ်းရန်',
    'တောင်းခံမှု ပြန်ရုပ်သိမ်းရသည့် အကြောင်းရင်း',
    'စိစစ်မှုမတိုင်မီ ဤတောင်းခံမှုကို ပြန်ရုပ်သိမ်းမလား။ မှတ်တမ်းနှင့် ဖိုင်များကို သိမ်းထားပါမည်။',
  ],
  ta: [
    'மதிப்பாய்வுக் கருத்து',
    'திரும்பப் பெறுவதற்கான காரணம்',
    'கோரிக்கையைத் திரும்பப் பெறுக',
    'கோரிக்கையைத் திரும்பப் பெறுவதற்கான காரணம்',
    'மதிப்பாய்வுக்கு முன் இந்தக் கோரிக்கையைத் திரும்பப் பெறவா? வரலாறும் கோப்புகளும் சேமிக்கப்படும்.',
  ],
};
export const decisionTextFor = (locale: string, index: 0 | 1 | 2 | 3 | 4) =>
  (labels[locale] ?? labels.en)[index];
export const decisionText = (index: 0 | 1 | 2 | 3 | 4) =>
  decisionTextFor(getLocale(), index);
