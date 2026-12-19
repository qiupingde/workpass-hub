import { getLocale } from '@/paraglide/runtime';

const copy: Record<string, string[]> = {
  en: [
    'Claim type',
    'Receipt',
    'Mileage',
    'Rate per kilometre (minor currency units)',
    'Distance (km)',
    'Route',
    'Enter 0.001–10,000 km (up to 3 decimal places).',
    'The server calculates the reimbursement from the published rate.',
    'Mileage details',
    'Update draft to current policy and review the new amount',
  ],
  zh: [
    '报销类型',
    '收据',
    '里程',
    '每公里费率（货币最小单位）',
    '距离（公里）',
    '行程路线',
    '请输入 0.001–10,000 公里，最多三位小数。',
    '报销金额由服务端根据已发布费率计算。',
    '里程详情',
    '按最新规则更新草稿，并核对新的金额',
  ],
  bn: [
    'দাবির ধরন',
    'রসিদ',
    'যাতায়াত দূরত্ব',
    'প্রতি কিলোমিটারের হার (মুদ্রার ক্ষুদ্রতম একক)',
    'দূরত্ব (কিমি)',
    'পথ',
    '০.০০১–১০,০০০ কিমি লিখুন; সর্বোচ্চ ৩ দশমিক।',
    'প্রকাশিত হার অনুযায়ী সার্ভার অর্থ গণনা করে।',
    'যাতায়াতের বিবরণ',
    'বর্তমান নীতিতে খসড়া হালনাগাদ করে নতুন অর্থ যাচাই করুন',
  ],
  ms: [
    'Jenis tuntutan',
    'Resit',
    'Perbatuan',
    'Kadar setiap kilometer (unit mata wang terkecil)',
    'Jarak (km)',
    'Laluan',
    'Masukkan 0.001–10,000 km, maksimum 3 tempat perpuluhan.',
    'Pelayan mengira bayaran berdasarkan kadar yang diterbitkan.',
    'Butiran perjalanan',
    'Kemas kini draf kepada polisi semasa dan semak jumlah baharu',
  ],
  th: [
    'ประเภทการเบิก',
    'ใบเสร็จ',
    'ระยะทาง',
    'อัตราต่อกิโลเมตร (หน่วยย่อยของสกุลเงิน)',
    'ระยะทาง (กม.)',
    'เส้นทาง',
    'ระบุ 0.001–10,000 กม. ทศนิยมไม่เกิน 3 ตำแหน่ง',
    'เซิร์ฟเวอร์คำนวณเงินตามอัตราที่เผยแพร่',
    'รายละเอียดระยะทาง',
    'อัปเดตฉบับร่างตามนโยบายล่าสุดและตรวจสอบยอดใหม่',
  ],
  hi: [
    'दावे का प्रकार',
    'रसीद',
    'दूरी',
    'प्रति किलोमीटर दर (मुद्रा की सबसे छोटी इकाई)',
    'दूरी (किमी)',
    'मार्ग',
    '०.००१–१०,००० किमी दर्ज करें, अधिकतम ३ दशमलव।',
    'सर्वर प्रकाशित दर से राशि की गणना करता है।',
    'यात्रा विवरण',
    'मसौदे को मौजूदा नीति से अपडेट करके नई राशि जाँचें',
  ],
  my: [
    'တောင်းဆိုမှုအမျိုးအစား',
    'ပြေစာ',
    'ခရီးအကွာအဝေး',
    'တစ်ကီလိုမီတာနှုန်း (ငွေကြေးအသေးဆုံးယူနစ်)',
    'အကွာအဝေး (ကီလိုမီတာ)',
    'ခရီးလမ်းကြောင်း',
    '၀.၀၀၁–၁၀,၀၀၀ ကီလိုမီတာ၊ ဒဿမ ၃ နေရာအထိ ထည့်ပါ။',
    'ဆာဗာက ထုတ်ပြန်ထားသောနှုန်းဖြင့် တွက်ချက်သည်။',
    'ခရီးအသေးစိတ်',
    'မူကြမ်းကို လက်ရှိမူဝါဒဖြင့် အပ်ဒိတ်လုပ်ပြီး ငွေပမာဏအသစ်ကို စစ်ဆေးပါ',
  ],
  ta: [
    'கோரிக்கை வகை',
    'ரசீது',
    'பயணத் தூரம்',
    'கிலோமீட்டர் விகிதம் (நாணயத்தின் சிறிய அலகு)',
    'தூரம் (கிமீ)',
    'பாதை',
    '0.001–10,000 கிமீ வரை, 3 தசம இடங்கள் வரை உள்ளிடவும்.',
    'வெளியிடப்பட்ட விகிதத்தில் சேவையகம் தொகையைக் கணக்கிடும்.',
    'பயண விவரங்கள்',
    'தற்போதைய கொள்கைக்கு வரைவைப் புதுப்பித்து புதிய தொகையைச் சரிபார்க்கவும்',
  ],
};
export const mileageText = (index: number) =>
  (copy[getLocale()] || copy.en)[index];
export function kmToMeters(value: string): number | null {
  const s = value.trim().replace(',', '.');
  if (!/^[0-9]{1,5}(?:\.[0-9]{1,3})?$/.test(s)) return null;
  const [whole, fraction = ''] = s.split('.');
  const result = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return result >= 1 && result <= 10_000_000 ? result : null;
}
