import { getLocale } from '@/paraglide/runtime';

const messages: Record<string, [string, string, string, string]> = {
  en: [
    'The reassignment result is unconfirmed. The original request may still complete. Keep this page open and retry the same request; leaving loses this retry.',
    'Retry the same request',
    'Stop retrying',
    'Stop retrying? The original request may still complete. Check the request history before making another reassignment.',
  ],
  zh: [
    '改派结果尚未确认，原请求仍可能完成。请保持页面打开并重试同一请求；离开后将无法从此处重试。',
    '重试同一请求',
    '停止重试',
    '确定停止重试吗？原请求仍可能完成，请在再次改派前核对申请历史。',
  ],
  bn: [
    'পুনর্নিয়োগের ফল নিশ্চিত নয়; আগের অনুরোধ এখনও সম্পন্ন হতে পারে। একই অনুরোধ আবার পাঠাতে পৃষ্ঠাটি খোলা রাখুন; চলে গেলে এখানে আর চেষ্টা করা যাবে না।',
    'একই অনুরোধ আবার পাঠান',
    'পুনঃচেষ্টা বন্ধ করুন',
    'পুনঃচেষ্টা বন্ধ করবেন? আগের অনুরোধ এখনও সম্পন্ন হতে পারে। আবার নিয়োগের আগে আবেদনের ইতিহাস দেখুন।',
  ],
  ms: [
    'Hasil penugasan semula belum pasti; permintaan asal masih boleh selesai. Biarkan halaman ini terbuka dan cuba semula permintaan yang sama; keluar akan kehilangan cubaan semula ini.',
    'Cuba semula permintaan sama',
    'Hentikan cubaan semula',
    'Hentikan cubaan semula? Permintaan asal masih boleh selesai. Semak sejarah permohonan sebelum menugaskan semula lagi.',
  ],
  th: [
    'ยังไม่ทราบผลการมอบหมายใหม่ คำขอเดิมอาจยังดำเนินการสำเร็จ โปรดเปิดหน้านี้ไว้และลองคำขอเดิมอีกครั้ง หากออกจะลองจากที่นี่ไม่ได้',
    'ลองคำขอเดิมอีกครั้ง',
    'หยุดลองอีกครั้ง',
    'หยุดลองหรือไม่ คำขอเดิมอาจยังสำเร็จ โปรดตรวจสอบประวัติคำขอก่อนมอบหมายใหม่',
  ],
  hi: [
    'पुनर्नियुक्ति का परिणाम निश्चित नहीं है; मूल अनुरोध अभी पूरा हो सकता है। इसी अनुरोध को फिर भेजने के लिए यह पृष्ठ खुला रखें; बाहर जाने पर यहाँ से पुनः प्रयास नहीं होगा।',
    'वही अनुरोध फिर भेजें',
    'पुनः प्रयास रोकें',
    'पुनः प्रयास रोकें? मूल अनुरोध अभी पूरा हो सकता है। फिर से नियुक्त करने से पहले अनुरोध का इतिहास जाँचें।',
  ],
  my: [
    'ပြန်လည်တာဝန်ပေးမှုရလဒ် မသေချာပါ။ မူလတောင်းဆိုချက် အောင်မြင်နိုင်သေးသည်။ တူညီသောတောင်းဆိုချက်ကို ထပ်ကြိုးစားရန် ဤစာမျက်နှာကို ဖွင့်ထားပါ။ ထွက်သွားလျှင် ဤနေရာမှ ထပ်ကြိုးစား၍မရပါ။',
    'တူညီသောတောင်းဆိုချက်ကို ထပ်ကြိုးစားပါ',
    'ထပ်ကြိုးစားမှု ရပ်ပါ',
    'ထပ်ကြိုးစားမှု ရပ်မလား။ မူလတောင်းဆိုချက် အောင်မြင်နိုင်သေးသည်။ ထပ်မံတာဝန်မပေးမီ တောင်းဆိုချက်မှတ်တမ်းကို စစ်ပါ။',
  ],
  ta: [
    'மறு ஒதுக்கீட்டின் முடிவு உறுதியாகவில்லை; அசல் கோரிக்கை இன்னும் நிறைவேறலாம். அதே கோரிக்கையை மீண்டும் முயல இப்பக்கத்தைத் திறந்து வைக்கவும்; வெளியேறினால் இங்கிருந்து மீண்டும் முயல முடியாது.',
    'அதே கோரிக்கையை மீண்டும் முயலவும்',
    'மீண்டும் முயல்வதை நிறுத்து',
    'மீண்டும் முயல்வதை நிறுத்தவா? அசல் கோரிக்கை இன்னும் நிறைவேறலாம். மீண்டும் ஒதுக்கும் முன் கோரிக்கை வரலாற்றைச் சரிபார்க்கவும்.',
  ],
};
export const reassignmentRecoveryCopy = (locale = getLocale()) =>
  messages[locale] ?? messages.en;
