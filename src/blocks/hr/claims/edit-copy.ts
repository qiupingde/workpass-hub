import { getLocale } from '@/paraglide/runtime';

const text: Record<string, string[]> = {
  en: [
    'Edit saved draft',
    'Save changes',
    'Add receipt',
    'Remove receipt',
    'Receipt',
    'Choose the receipt for this file',
    'Linked files',
    'Confirm these receipt details',
    'Check all required fields and currency precision.',
    'This draft contains data that cannot be edited here.',
    'Remove this receipt? Its files remain in the draft but will no longer be linked.',
    'Editing clears the previous duplicate review; review again before submitting.',
  ],
  zh: [
    '修改已保存草稿',
    '保存修改',
    '添加收据',
    '移除收据',
    '收据',
    '选择此文件对应的收据',
    '已关联文件',
    '确认此收据信息',
    '请检查必填项及金额的小数位数。',
    '此草稿包含无法在此处编辑的数据。',
    '移除此收据？文件仍保留在草稿中，但不再关联此收据。',
    '修改后将清除之前的重复核对说明，请提交前重新核对。',
  ],
  bn: [
    'সংরক্ষিত খসড়া সম্পাদনা',
    'পরিবর্তন সংরক্ষণ',
    'রসিদ যোগ করুন',
    'রসিদ সরান',
    'রসিদ',
    'এই ফাইলের রসিদ নির্বাচন করুন',
    'যুক্ত ফাইল',
    'রসিদের তথ্য নিশ্চিত করুন',
    'প্রয়োজনীয় তথ্য ও দশমিক স্থান পরীক্ষা করুন।',
    'এই খসড়ার কিছু তথ্য এখানে সম্পাদনা করা যায় না।',
    'রসিদ সরাবেন? ফাইল খসড়ায় থাকবে কিন্তু রসিদ থেকে বিচ্ছিন্ন হবে।',
    'পরিবর্তনে আগের পুনরাবৃত্তি যাচাই মুছে যাবে; জমার আগে আবার যাচাই করুন।',
  ],
  ms: [
    'Edit draf tersimpan',
    'Simpan perubahan',
    'Tambah resit',
    'Buang resit',
    'Resit',
    'Pilih resit untuk fail ini',
    'Fail dipautkan',
    'Sahkan butiran resit',
    'Semak medan wajib dan ketepatan perpuluhan.',
    'Draf ini mengandungi data yang tidak boleh diedit di sini.',
    'Buang resit ini? Fail kekal dalam draf tetapi tidak lagi dipautkan.',
    'Perubahan memadam semakan pendua terdahulu; semak semula sebelum menghantar.',
  ],
  th: [
    'แก้ไขฉบับร่างที่บันทึก',
    'บันทึกการแก้ไข',
    'เพิ่มใบเสร็จ',
    'ลบใบเสร็จ',
    'ใบเสร็จ',
    'เลือกใบเสร็จสำหรับไฟล์นี้',
    'ไฟล์ที่เชื่อม',
    'ยืนยันข้อมูลใบเสร็จ',
    'ตรวจสอบข้อมูลที่จำเป็นและทศนิยมของสกุลเงิน',
    'ฉบับร่างนี้มีข้อมูลที่ไม่สามารถแก้ไขได้ที่นี่',
    'ลบใบเสร็จนี้หรือไม่ ไฟล์ยังอยู่ในฉบับร่างแต่จะไม่เชื่อมกับใบเสร็จ',
    'การแก้ไขจะล้างคำอธิบายการตรวจสอบซ้ำ โปรดตรวจสอบอีกครั้งก่อนส่ง',
  ],
  hi: [
    'सहेजा मसौदा बदलें',
    'परिवर्तन सहेजें',
    'रसीद जोड़ें',
    'रसीद हटाएँ',
    'रसीद',
    'इस फ़ाइल के लिए रसीद चुनें',
    'जुड़ी फ़ाइलें',
    'रसीद विवरण की पुष्टि करें',
    'आवश्यक विवरण और मुद्रा के दशमलव जाँचें।',
    'इस मसौदे में ऐसा डेटा है जिसे यहाँ संपादित नहीं किया जा सकता।',
    'रसीद हटाएँ? फ़ाइल मसौदे में रहेगी लेकिन रसीद से अलग हो जाएगी।',
    'बदलाव से पिछली डुप्लिकेट जाँच हटेगी; जमा करने से पहले फिर जाँचें।',
  ],
  my: [
    'သိမ်းထားသောမူကြမ်းပြင်ရန်',
    'ပြင်ဆင်ချက်သိမ်းရန်',
    'ပြေစာထည့်ရန်',
    'ပြေစာဖယ်ရန်',
    'ပြေစာ',
    'ဤဖိုင်အတွက် ပြေစာရွေးရန်',
    'ချိတ်ထားသောဖိုင်များ',
    'ပြေစာအချက်အလက်အတည်ပြုရန်',
    'လိုအပ်သောအချက်အလက်နှင့် ဒဿမနေရာကို စစ်ပါ။',
    'ဤမူကြမ်းတွင် ဤနေရာ၌ ပြင်မရသော အချက်အလက် ပါရှိသည်။',
    'ပြေစာကိုဖယ်မလား။ ဖိုင်သည် မူကြမ်းတွင်ကျန်သော်လည်း ပြေစာနှင့်မချိတ်တော့ပါ။',
    'ပြင်ဆင်လျှင် ယခင်ထပ်နေမှုစစ်ဆေးချက် ပျက်မည်။ မတင်သွင်းမီ ပြန်စစ်ပါ။',
  ],
  ta: [
    'சேமித்த வரைவைத் திருத்து',
    'மாற்றங்களைச் சேமி',
    'ரசீது சேர்',
    'ரசீதை அகற்று',
    'ரசீது',
    'இந்தக் கோப்புக்கான ரசீதைத் தேர்ந்தெடு',
    'இணைக்கப்பட்ட கோப்புகள்',
    'ரசீது விவரங்களை உறுதிப்படுத்து',
    'தேவையான விவரங்களையும் நாணயத் தசம இடங்களையும் சரிபார்க்கவும்.',
    'இந்த வரைவில் இங்கு திருத்த முடியாத தரவு உள்ளது.',
    'இந்த ரசீதை அகற்றவா? கோப்புகள் வரைவில் இருக்கும்; ரசீதுடன் இணைக்கப்படாது.',
    'திருத்தினால் முந்தைய நகல் சரிபார்ப்பு நீங்கும்; சமர்ப்பிக்கும் முன் மீண்டும் சரிபார்க்கவும்.',
  ],
};
export const editCopy = (locale: string, index: number) =>
  (text[locale] || text.en)[index] || '';
export const editText = (index: number) => editCopy(getLocale(), index);
const confirmation: Record<string, string> = {
  en: 'Review and confirm each receipt before saving.',
  zh: '保存前请逐张核对并确认收据信息。',
  bn: 'সংরক্ষণের আগে প্রতিটি রসিদ যাচাই ও নিশ্চিত করুন।',
  ms: 'Semak dan sahkan setiap resit sebelum menyimpan.',
  th: 'โปรดตรวจสอบและยืนยันใบเสร็จแต่ละใบก่อนบันทึก',
  hi: 'सहेजने से पहले हर रसीद की जाँच और पुष्टि करें।',
  my: 'မသိမ်းမီ ပြေစာတစ်စောင်ချင်းကို စစ်ဆေးပြီး အတည်ပြုပါ။',
  ta: 'சேமிப்பதற்கு முன் ஒவ்வொரு ரசீதையும் சரிபார்த்து உறுதிப்படுத்தவும்.',
};
export const receiptConfirmationCopy = (locale: string) =>
  confirmation[locale] || confirmation.en;
export const receiptConfirmationText = () =>
  receiptConfirmationCopy(getLocale());
const conflicts: Record<string, string[]> = {
  en: [
    'This draft changed or is no longer editable. Cancel editing, refresh and reopen it.',
    'This file is already linked to another receipt.',
  ],
  zh: [
    '草稿已变更或不可编辑。请取消编辑、刷新并重新打开。',
    '此文件已关联到另一张收据。',
  ],
  bn: [
    'খসড়া বদলেছে বা আর সম্পাদনাযোগ্য নয়। সম্পাদনা বাতিল করে রিফ্রেশ ও পুনরায় খুলুন।',
    'ফাইলটি অন্য রসিদের সাথে যুক্ত আছে।',
  ],
  ms: [
    'Draf telah berubah atau tidak lagi boleh diedit. Batalkan, segar semula dan buka semula.',
    'Fail ini sudah dipautkan kepada resit lain.',
  ],
  th: [
    'ฉบับร่างเปลี่ยนแล้วหรือแก้ไขไม่ได้ โปรดยกเลิก รีเฟรช และเปิดอีกครั้ง',
    'ไฟล์นี้เชื่อมกับใบเสร็จอื่นแล้ว',
  ],
  hi: [
    'मसौदा बदल गया है या अब संपादित नहीं किया जा सकता। संपादन रद्द करके ताज़ा करें और फिर खोलें।',
    'यह फ़ाइल दूसरी रसीद से जुड़ी है।',
  ],
  my: [
    'မူကြမ်းပြောင်းသွားပြီ သို့မဟုတ် ပြင်၍မရတော့ပါ။ ပြင်ဆင်မှုဖျက်ပြီး ပြန်ဖွင့်ပါ။',
    'ဤဖိုင်ကို အခြားပြေစာနှင့် ချိတ်ထားပြီးဖြစ်သည်။',
  ],
  ta: [
    'வரைவு மாறிவிட்டது அல்லது இனி திருத்த முடியாது. திருத்தத்தை ரத்து செய்து புதுப்பித்து மீண்டும் திறக்கவும்.',
    'இந்தக் கோப்பு வேறு ரசீதுடன் ஏற்கனவே இணைக்கப்பட்டுள்ளது.',
  ],
};
export function editError(code: string) {
  const index =
    code === 'CLAIM_NOT_EDITABLE'
      ? 0
      : code === 'RECEIPT_ATTACHMENT_DUPLICATE'
        ? 1
        : -1;
  return index < 0 ? '' : (conflicts[getLocale()] || conflicts.en)[index];
}
