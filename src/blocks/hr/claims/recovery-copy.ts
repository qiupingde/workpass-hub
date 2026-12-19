import { getLocale } from '@/paraglide/runtime';

const copy: Record<string, string[]> = {
  en: [
    'Uploaded files awaiting association',
    'Use uploaded file: %1$s · %2$d bytes · %3$s',
    'Unable to check pending uploads. Refresh before adding a file or submitting.',
    'Remove unlinked attachment',
    'This removes the attachment from the claim. The uploaded copy remains stored on the server.',
  ],
  zh: [
    '等待关联的已上传文件',
    '使用已上传文件：%1$s · %2$d 字节 · %3$s',
    '无法检查待处理上传，请刷新后再添加文件或提交。',
    '移除未关联附件',
    '这会从报销单移除附件，已上传的副本仍保存在服务端。',
  ],
  bn: [
    'সংযুক্তির অপেক্ষায় আপলোড করা ফাইল',
    'আপলোড করা ফাইল ব্যবহার করুন: %1$s · %2$d বাইট · %3$s',
    'অপেক্ষমাণ আপলোড পরীক্ষা করা যায়নি। ফাইল যোগ বা জমা দেওয়ার আগে রিফ্রেশ করুন।',
    'সংযুক্ত না করা ফাইল সরান',
    'এতে দাবি থেকে সংযুক্তি সরবে। আপলোড করা অনুলিপি সার্ভারে সংরক্ষিত থাকবে।',
  ],
  ms: [
    'Fail dimuat naik yang belum dipautkan',
    'Gunakan fail: %1$s · %2$d bait · %3$s',
    'Tidak dapat menyemak muat naik tertunda. Muat semula sebelum menambah fail atau menghantar.',
    'Buang lampiran yang belum dipautkan',
    'Ini membuang lampiran daripada tuntutan. Salinan yang dimuat naik masih disimpan pada pelayan.',
  ],
  th: [
    'ไฟล์ที่อัปโหลดและรอเชื่อมโยง',
    'ใช้ไฟล์ที่อัปโหลด: %1$s · %2$d ไบต์ · %3$s',
    'ตรวจสอบไฟล์ที่รอไม่ได้ โปรดรีเฟรชก่อนเพิ่มไฟล์หรือส่ง',
    'นำไฟล์แนบที่ยังไม่เชื่อมโยงออก',
    'การดำเนินการนี้นำไฟล์แนบออกจากรายการเบิก สำเนาที่อัปโหลดยังคงเก็บอยู่บนเซิร์ฟเวอร์',
  ],
  hi: [
    'जुड़ने की प्रतीक्षा में अपलोड फ़ाइलें',
    'अपलोड की गई फ़ाइल उपयोग करें: %1$s · %2$d बाइट · %3$s',
    'लंबित अपलोड जाँचना संभव नहीं। फ़ाइल जोड़ने या जमा करने से पहले रीफ़्रेश करें।',
    'बिना जोड़ा अनुलग्नक हटाएँ',
    'इससे दावा से अनुलग्नक हटेगा। अपलोड की गई प्रति सर्वर पर बनी रहेगी।',
  ],
  ta: [
    'இணைப்புக்காகக் காத்திருக்கும் பதிவேற்றங்கள்',
    'பதிவேற்றிய கோப்பைப் பயன்படுத்து: %1$s · %2$d பைட்டுகள் · %3$s',
    'நிலுவைப் பதிவேற்றங்களைச் சரிபார்க்க முடியவில்லை. கோப்பு சேர்ப்பதற்கு அல்லது சமர்ப்பிப்பதற்கு முன் புதுப்பிக்கவும்.',
    'இணைக்கப்படாத கோப்பை நீக்கு',
    'இது கோரிக்கையிலிருந்து இணைப்பை நீக்கும். பதிவேற்றப்பட்ட நகல் சேவையகத்தில் இருக்கும்.',
  ],
  my: [
    'ချိတ်ဆက်ရန် စောင့်ဆိုင်းနေသော တင်ထားသည့်ဖိုင်များ',
    'တင်ထားသည့်ဖိုင်ကို သုံးရန်: %1$s · %2$d ဘိုက် · %3$s',
    'စောင့်ဆိုင်းနေသော ဖိုင်များကို မစစ်နိုင်ပါ။ ဖိုင်ထည့်ရန် သို့မဟုတ် တင်သွင်းရန် ပြန်လည်စစ်ဆေးပါ။',
    'မချိတ်ဆက်ရသေးသော ပူးတွဲဖိုင်ကို ဖယ်ရှားရန်',
    'ဤလုပ်ဆောင်ချက်သည် တောင်းဆိုချက်မှ ပူးတွဲဖိုင်ကို ဖယ်ရှားမည်။ တင်ထားသော မိတ္တူသည် ဆာဗာတွင် ကျန်ရှိမည်။',
  ],
};

export const recoveryCopyFor = (locale: string, index: number) =>
  (copy[locale] ?? copy.en)[index];
export const recoveryCopy = (index: number) =>
  recoveryCopyFor(getLocale(), index);
