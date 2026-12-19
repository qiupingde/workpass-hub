import { getLocale } from '@/paraglide/runtime';

const copy: Record<string, string[]> = {
  en: [
    'Receipt currency',
    'Exchange rate',
    'Source amount',
    'Reimbursement amount',
    'Rate reference',
    'I checked this rate and its reference',
    'Enter amounts that represent the same value; the rate is supplied manually.',
  ],
  zh: [
    '收据币种',
    '汇率换算',
    '原币金额',
    '报销币种金额',
    '汇率依据',
    '我已核对汇率及其依据',
    '填写价值相等的两个金额；汇率由人工提供。',
  ],
  bn: [
    'রসিদের মুদ্রা',
    'বিনিময় হার',
    'মূল মুদ্রার পরিমাণ',
    'দাবির মুদ্রার পরিমাণ',
    'হারের উৎস',
    'আমি হার ও তার উৎস যাচাই করেছি',
    'সমমূল্যের দুটি পরিমাণ লিখুন; হার নিজে দিতে হবে।',
  ],
  ms: [
    'Mata wang resit',
    'Kadar pertukaran',
    'Amaun asal',
    'Amaun tuntutan',
    'Rujukan kadar',
    'Saya telah menyemak kadar dan rujukannya',
    'Masukkan dua amaun yang sama nilainya; kadar diisi secara manual.',
  ],
  th: [
    'สกุลเงินในใบเสร็จ',
    'อัตราแลกเปลี่ยน',
    'จำนวนเงินต้นทาง',
    'จำนวนเงินสกุลที่เบิก',
    'ที่มาของอัตรา',
    'ฉันตรวจสอบอัตราและที่มาแล้ว',
    'ใส่จำนวนเงินสองจำนวนที่มีค่าเท่ากัน โดยกรอกอัตราเอง',
  ],
  hi: [
    'रसीद की मुद्रा',
    'विनिमय दर',
    'मूल मुद्रा की राशि',
    'प्रतिपूर्ति मुद्रा की राशि',
    'दर का स्रोत',
    'मैंने दर और उसका स्रोत जाँचा है',
    'समान मूल्य की दो राशियाँ भरें; दर स्वयं दर्ज करें।',
  ],
  my: [
    'ပြေစာငွေကြေး',
    'ငွေလဲနှုန်း',
    'မူရင်းငွေပမာဏ',
    'တောင်းခံငွေကြေးပမာဏ',
    'နှုန်းထားအရင်းအမြစ်',
    'နှုန်းထားနှင့် အရင်းအမြစ်ကို စစ်ဆေးပြီးပါပြီ',
    'တန်ဖိုးတူငွေပမာဏနှစ်ခု ဖြည့်ပါ။ နှုန်းထားကို ကိုယ်တိုင်ဖြည့်ရပါမည်။',
  ],
  ta: [
    'ரசீது நாணயம்',
    'மாற்று விகிதம்',
    'மூல நாணயத் தொகை',
    'திரும்பப்பெறும் நாணயத் தொகை',
    'விகித ஆதாரம்',
    'விகிதத்தையும் ஆதாரத்தையும் சரிபார்த்தேன்',
    'சம மதிப்புள்ள இரு தொகைகளை உள்ளிடவும்; விகிதத்தை நீங்களே வழங்க வேண்டும்.',
  ],
};
export const fxEntryCopy = (locale: string, index: number) =>
  (copy[locale] ?? copy.en)[index];
export const fxEntryText = (index: number) => fxEntryCopy(getLocale(), index);
