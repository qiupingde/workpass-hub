import { getLocale } from '@/paraglide/runtime';

import { duplicateCopyFor } from './duplicate-copy';

const texts: Record<string, string[]> = {
  en: [
    'Upload a receipt, add it to the draft and link it to the receipt before submitting.',
    'The configured limit is missing or exceeded. Contact HR to review the category and balance.',
    'The category rules have changed. Contact HR before submitting this draft.',
    'A possible duplicate was found. Contact HR to review it.',
    'Your access or employment eligibility changed. Contact HR.',
    'Enter a valid amount with the correct number of decimal places for the currency.',
  ],
  zh: [
    '请先上传收据，将文件加入草稿并关联到收据后再提交。',
    '报销限额未设置或已超出，请联系 HR 检查类别规则和余额。',
    '类别规则已变更，请联系 HR 后再提交此草稿。',
    '发现可能重复的收据，请联系 HR 核查。',
    '权限或雇佣资格已变更，请联系 HR。',
    '请输入有效金额，小数位数需符合所选币种。',
  ],
  bn: [
    'জমা দেওয়ার আগে রসিদ আপলোড করে খসড়ায় যোগ করুন এবং রসিদের সাথে যুক্ত করুন।',
    'সীমা সেট করা নেই বা অতিক্রম হয়েছে। বিভাগ ও অবশিষ্ট সীমা দেখতে HR-এর সাথে যোগাযোগ করুন।',
    'বিভাগের নিয়ম বদলেছে। জমা দেওয়ার আগে HR-এর সাথে যোগাযোগ করুন।',
    'সম্ভাব্য পুনরাবৃত্ত রসিদ পাওয়া গেছে। HR-এর সাথে যোগাযোগ করুন।',
    'আপনার অনুমতি বা চাকরির যোগ্যতা বদলেছে। HR-এর সাথে যোগাযোগ করুন।',
    'মুদ্রার সঠিক দশমিক স্থানসহ বৈধ পরিমাণ লিখুন।',
  ],
  ms: [
    'Muat naik resit, tambah ke draf dan pautkan pada resit sebelum menghantar.',
    'Had belum ditetapkan atau telah dilebihi. Hubungi HR untuk menyemak kategori dan baki.',
    'Peraturan kategori telah berubah. Hubungi HR sebelum menghantar draf ini.',
    'Kemungkinan resit pendua ditemui. Hubungi HR untuk semakan.',
    'Akses atau kelayakan pekerjaan anda telah berubah. Hubungi HR.',
    'Masukkan jumlah sah dengan bilangan tempat perpuluhan yang betul.',
  ],
  th: [
    'โปรดอัปโหลดใบเสร็จ เพิ่มไฟล์ในฉบับร่าง และเชื่อมกับใบเสร็จก่อนส่ง',
    'ยังไม่ได้ตั้งวงเงินหรือเกินวงเงิน โปรดติดต่อ HR เพื่อตรวจสอบหมวดและยอดคงเหลือ',
    'กฎหมวดหมู่เปลี่ยนแล้ว โปรดติดต่อ HR ก่อนส่งฉบับร่าง',
    'พบใบเสร็จที่อาจซ้ำ โปรดติดต่อ HR เพื่อตรวจสอบ',
    'สิทธิ์หรือคุณสมบัติการจ้างงานเปลี่ยนแล้ว โปรดติดต่อ HR',
    'กรอกจำนวนเงินที่ถูกต้องและจำนวนตำแหน่งทศนิยมตามสกุลเงิน',
  ],
  hi: [
    'जमा करने से पहले रसीद अपलोड करें, मसौदे में जोड़ें और रसीद से लिंक करें।',
    'सीमा निर्धारित नहीं है या पार हो गई है। श्रेणी और शेष सीमा के लिए HR से संपर्क करें।',
    'श्रेणी के नियम बदल गए हैं। मसौदा जमा करने से पहले HR से संपर्क करें।',
    'संभवतः डुप्लिकेट रसीद मिली है। जाँच के लिए HR से संपर्क करें।',
    'आपकी पहुँच या रोजगार पात्रता बदल गई है। HR से संपर्क करें।',
    'मुद्रा के अनुसार सही दशमलव स्थानों वाली वैध राशि दर्ज करें।',
  ],
  my: [
    'မတင်သွင်းမီ ပြေစာတင်၍ မူကြမ်းထဲထည့်ပြီး ပြေစာနှင့်ချိတ်ဆက်ပါ။',
    'ကန့်သတ်ချက် မသတ်မှတ်ရသေးပါ သို့မဟုတ် ကျော်လွန်နေပါသည်။ HR ကိုဆက်သွယ်ပါ။',
    'အမျိုးအစားစည်းမျဉ်း ပြောင်းလဲသွားပါသည်။ မတင်သွင်းမီ HR ကိုဆက်သွယ်ပါ။',
    'ထပ်နေသောပြေစာ ဖြစ်နိုင်ပါသည်။ HR ကိုဆက်သွယ်၍ စစ်ဆေးပါ။',
    'သင့်ခွင့်ပြုချက် သို့မဟုတ် အလုပ်အရည်အချင်း ပြောင်းလဲသွားပါသည်။ HR ကိုဆက်သွယ်ပါ။',
    'ငွေကြေးနှင့်ကိုက်ညီသော ဒဿမနေရာအရေအတွက်ဖြင့် မှန်ကန်သည့်ငွေပမာဏကို ထည့်ပါ။',
  ],
  ta: [
    'சமர்ப்பிக்கும் முன் ரசீதைப் பதிவேற்றி, வரைவில் சேர்த்து, ரசீதுடன் இணைக்கவும்.',
    'வரம்பு அமைக்கப்படவில்லை அல்லது மீறப்பட்டுள்ளது. வகை மற்றும் மீதியைக் காண HR-ஐத் தொடர்புகொள்ளவும்.',
    'வகை விதிகள் மாறிவிட்டன. வரைவைச் சமர்ப்பிக்கும் முன் HR-ஐத் தொடர்புகொள்ளவும்.',
    'நகல் ரசீது இருக்கலாம். சரிபார்க்க HR-ஐத் தொடர்புகொள்ளவும்.',
    'உங்கள் அணுகல் அல்லது பணி தகுதி மாறியுள்ளது. HR-ஐத் தொடர்புகொள்ளவும்.',
    'நாணயத்திற்கான சரியான தசம இடங்களுடன் செல்லுபடியாகும் தொகையை உள்ளிடவும்.',
  ],
};
const quotaIntegrity: Record<string, string> = {
  en: 'The expense balance records need review. Contact HR before trying again.',
  zh: '报销额度记录需要核查，请联系 HR 后再试。',
  bn: 'ব্যয় সীমার হিসাব যাচাই করা প্রয়োজন। আবার চেষ্টা করার আগে HR-এর সাথে যোগাযোগ করুন।',
  ms: 'Rekod baki tuntutan perlu disemak. Hubungi HR sebelum mencuba lagi.',
  th: 'ต้องตรวจสอบรายการวงเงินเบิกค่าใช้จ่าย โปรดติดต่อฝ่ายบุคคลก่อนลองอีกครั้ง',
  hi: 'व्यय सीमा के रिकॉर्ड की जाँच आवश्यक है। दोबारा प्रयास करने से पहले HR से संपर्क करें।',
  my: 'ကုန်ကျစရိတ် ခွင့်ပြုငွေစာရင်းကို စစ်ဆေးရန် လိုအပ်ပါသည်။ ထပ်မံမကြိုးစားမီ HR ကို ဆက်သွယ်ပါ။',
  ta: 'செலவின வரம்புப் பதிவைச் சரிபார்க்க வேண்டும். மீண்டும் முயற்சிக்கும் முன் HR-ஐ தொடர்புகொள்ளவும்.',
};
const draftIntegrity: Record<string, string> = {
  en: 'The draft details need review. Contact HR before submitting.',
  zh: '报销草稿数据需要核查，请联系 HR 后再提交。',
  bn: 'খসড়ার তথ্য যাচাই করা প্রয়োজন। জমা দেওয়ার আগে HR-এর সাথে যোগাযোগ করুন।',
  ms: 'Butiran draf perlu disemak. Hubungi HR sebelum menghantar.',
  th: 'ต้องตรวจสอบข้อมูลฉบับร่าง โปรดติดต่อฝ่ายบุคคลก่อนส่ง',
  hi: 'मसौदे के विवरण की जाँच आवश्यक है। जमा करने से पहले HR से संपर्क करें।',
  my: 'မူကြမ်းအချက်အလက်ကို စစ်ဆေးရန် လိုအပ်ပါသည်။ မတင်သွင်းမီ HR ကို ဆက်သွယ်ပါ။',
  ta: 'வரைவு விவரங்களைச் சரிபார்க்க வேண்டும். சமர்ப்பிக்கும் முன் HR-ஐ தொடர்புகொள்ளவும்.',
};
const stateChanged: Record<string, string> = {
  en: 'The record, permissions or employee details changed. Reload and review before trying again.',
  zh: '记录、权限或员工资料已变更，请重新加载并核对后再试。',
  bn: 'নথি, অনুমতি বা কর্মীর তথ্য বদলেছে। আবার লোড করে যাচাই করুন।',
  ms: 'Rekod, kebenaran atau maklumat pekerja telah berubah. Muat semula dan semak sebelum mencuba lagi.',
  th: 'รายการ สิทธิ์ หรือข้อมูลพนักงานเปลี่ยนแล้ว โปรดโหลดใหม่และตรวจสอบก่อนลองอีกครั้ง',
  hi: 'रिकॉर्ड, अनुमति या कर्मचारी विवरण बदल गए हैं। दोबारा लोड करके जाँचें।',
  my: 'မှတ်တမ်း၊ ခွင့်ပြုချက် သို့မဟုတ် ဝန်ထမ်းအချက်အလက် ပြောင်းလဲသွားပါသည်။ ပြန်ဖွင့်၍ စစ်ဆေးပါ။',
  ta: 'பதிவு, அனுமதி அல்லது பணியாளர் விவரங்கள் மாறியுள்ளன. மீண்டும் ஏற்றிச் சரிபார்க்கவும்.',
};
const attachmentInUse: Record<string, string> = {
  en: 'This file is linked to a receipt. Unlink it before removing it.',
  zh: '此文件已关联收据，请先取消关联再移除。',
  bn: 'ফাইলটি রসিদের সঙ্গে যুক্ত। সরানোর আগে সংযোগ বিচ্ছিন্ন করুন।',
  ms: 'Fail ini dipautkan kepada resit. Nyahpaut sebelum membuangnya.',
  th: 'ไฟล์นี้เชื่อมกับใบเสร็จ โปรดยกเลิกการเชื่อมก่อนลบ',
  hi: 'यह फ़ाइल रसीद से जुड़ी है। हटाने से पहले इसका लिंक हटाएँ।',
  my: 'ဤဖိုင်သည် ပြေစာနှင့် ချိတ်ထားပါသည်။ မဖယ်ရှားမီ ချိတ်ဆက်မှုဖြုတ်ပါ။',
  ta: 'இந்தக் கோப்பு ரசீதுடன் இணைக்கப்பட்டுள்ளது. அகற்றும் முன் இணைப்பை நீக்கவும்.',
};
const fxConfirmation: Record<string, string> = {
  en: 'Check the exchange rate and its reference, then confirm them before saving.',
  zh: '请核对汇率及其依据，并勾选确认后再保存。',
  bn: 'সংরক্ষণের আগে বিনিময় হার ও তার উৎস যাচাই করে নিশ্চিত করুন।',
  ms: 'Semak kadar pertukaran dan rujukannya, kemudian sahkan sebelum menyimpan.',
  th: 'ตรวจสอบอัตราแลกเปลี่ยนและที่มา แล้วทำเครื่องหมายยืนยันก่อนบันทึก',
  hi: 'सहेजने से पहले विनिमय दर और उसका स्रोत जाँचकर पुष्टि करें।',
  my: 'မသိမ်းမီ ငွေလဲနှုန်းနှင့် အရင်းအမြစ်ကို စစ်ဆေးပြီး အတည်ပြုပါ။',
  ta: 'சேமிக்கும் முன் மாற்று விகிதத்தையும் அதன் ஆதாரத்தையும் சரிபார்த்து உறுதிப்படுத்தவும்.',
};
const indexes: Record<string, number> = {
  RECEIPT_ATTACHMENT_REQUIRED: 0,
  POLICY_LIMIT_UNCONFIGURED: 1,
  PER_CLAIM_LIMIT_EXCEEDED: 1,
  QUOTA_EXCEEDED: 1,
  POLICY_UPDATED_REVIEW_REQUIRED: 2,
  DUPLICATE_ACKNOWLEDGMENT_REQUIRED: 3,
  DUPLICATE_RECEIPT_IN_DRAFT: 3,
  PERMISSION_DENIED: 4,
  SUBJECT_NOT_ELIGIBLE: 4,
  CLAIM_APPLICANT_CHANGED: 4,
  OUTSIDE_ELIGIBILITY: 4,
  INVALID_AMOUNT: 5,
};
export function claimErrorFor(locale: string, code: string) {
  const zh = locale === 'zh';
  if (code === 'RECEIPT_SIZE') return zh ? '文件不能为空，且不能超过 3 MiB。' : 'Choose a non-empty receipt up to 3 MiB.';
  if (code === 'RECEIPT_TYPE') return zh ? '请选择 PDF、PNG 或 JPEG 文件，文件内容必须与类型一致。' : 'Choose a PDF, PNG or JPEG whose contents match its file type.';
  if (code === 'FUTURE_EXPENSE_DATE') return zh ? '费用日期不能晚于新加坡今天的日期。' : 'Expense date cannot be later than today in Singapore.';
  if (code === 'INVALID_AMOUNT' && (zh || !texts[locale] || locale === 'en')) return zh ? '金额须大于零、在允许范围内，且小数位数须符合所选币种。' : 'Enter a positive amount within the allowed range using the currency’s decimal places.';
  if (code === 'FX_CONFIRMATION_REQUIRED')
    return fxConfirmation[locale] || fxConfirmation.en;
  if (code === 'ATTACHMENT_IN_USE')
    return attachmentInUse[locale] || attachmentInUse.en;
  if (code === 'CLAIM_STATE_CHANGED')
    return stateChanged[locale] || stateChanged.en;
  if (code === 'CLAIM_DRAFT_INCONSISTENT')
    return draftIntegrity[locale] || draftIntegrity.en;
  if (code === 'CLAIM_QUOTA_CORRUPT')
    return quotaIntegrity[locale] || quotaIntegrity.en;
  if (code === 'DUPLICATE_ACKNOWLEDGMENT_REQUIRED')
    return `${duplicateCopyFor(locale, 0)} ${duplicateCopyFor(locale, 1)} · ${duplicateCopyFor(locale, 2)}`;
  const i = indexes[code];
  return i === undefined ? '' : (texts[locale] || texts.en)[i];
}
export function claimError(code: string) {
  return claimErrorFor(getLocale(), code);
}
