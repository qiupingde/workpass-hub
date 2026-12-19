import { getLocale } from '@/paraglide/runtime';

const copy: Record<string, [string, string, string, string, string]> = {
  en: [
    'Possible duplicate receipt. Check your details before submitting; this does not reveal another claim.',
    'Explanation (at least 5 characters)',
    'Save explanation',
    'Duplicate receipt explanation:',
    'Could not check for duplicates. Refresh and try again.',
  ],
  zh: [
    '发现可能重复的收据，请核对后再提交；这里不会显示其他人的报销内容。',
    '核对说明（至少 5 个字符）',
    '保存说明',
    '重复收据核对说明：',
    '无法检查重复单据，请刷新后重试。',
  ],
  bn: [
    'রসিদটি পুনরাবৃত্ত হতে পারে। জমা দেওয়ার আগে তথ্য যাচাই করুন; অন্য আবেদন দেখানো হবে না।',
    'যাচাইয়ের ব্যাখ্যা (কমপক্ষে ৫ অক্ষর)',
    'ব্যাখ্যা সংরক্ষণ করুন',
    'সংরক্ষিত ব্যাখ্যা:',
    'পুনরাবৃত্তি যাচাই করা যায়নি। রিফ্রেশ করে আবার চেষ্টা করুন।',
  ],
  ms: [
    'Resit mungkin pendua. Semak sebelum menghantar; butiran tuntutan lain tidak dipaparkan.',
    'Penjelasan semakan (sekurang-kurangnya 5 aksara)',
    'Simpan penjelasan',
    'Penjelasan disimpan:',
    'Tidak dapat menyemak pendua. Muat semula dan cuba lagi.',
  ],
  th: [
    'ใบเสร็จอาจซ้ำ โปรดตรวจสอบก่อนส่ง โดยไม่แสดงข้อมูลคำขอของผู้อื่น',
    'คำอธิบายการตรวจสอบ (อย่างน้อย 5 ตัวอักษร)',
    'บันทึกคำอธิบาย',
    'คำอธิบายที่บันทึก:',
    'ตรวจสอบรายการซ้ำไม่ได้ โปรดรีเฟรชและลองอีกครั้ง',
  ],
  hi: [
    'रसीद दोहराई गई हो सकती है। जमा करने से पहले जाँचें; अन्य दावे की जानकारी नहीं दिखाई जाएगी।',
    'जाँच का विवरण (कम से कम 5 अक्षर)',
    'विवरण सहेजें',
    'सहेजा गया विवरण:',
    'डुप्लिकेट जाँचना संभव नहीं हुआ। रीफ़्रेश करके फिर प्रयास करें।',
  ],
  my: [
    'ပြေစာ ထပ်နေခြင်း ဖြစ်နိုင်ပါသည်။ မတင်သွင်းမီ စစ်ဆေးပါ။ အခြားတောင်းဆိုမှု၏ အချက်အလက်ကို မပြပါ။',
    'စစ်ဆေးချက် ရှင်းလင်းချက် (အနည်းဆုံး စာလုံး ၅ လုံး)',
    'ရှင်းလင်းချက် သိမ်းရန်',
    'သိမ်းထားသော ရှင်းလင်းချက်:',
    'ထပ်နေမှုကို မစစ်ဆေးနိုင်ပါ။ ပြန်ဖွင့်၍ ထပ်ကြိုးစားပါ။',
  ],
  ta: [
    'ரசீது நகலாக இருக்கலாம். சமர்ப்பிக்கும் முன் சரிபார்க்கவும்; மற்ற கோரிக்கையின் விவரங்கள் காட்டப்படாது.',
    'சரிபார்ப்பு விளக்கம் (குறைந்தது 5 எழுத்துகள்)',
    'விளக்கத்தைச் சேமி',
    'சேமித்த விளக்கம்:',
    'நகலைச் சரிபார்க்க முடியவில்லை. புதுப்பித்து மீண்டும் முயற்சிக்கவும்.',
  ],
};
export const duplicateCopyFor = (locale: string, index: number) =>
  (copy[locale] || copy.en)[index] || '';
export const duplicateCopy = (index: number) =>
  duplicateCopyFor(getLocale(), index);
