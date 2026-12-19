import { getLocale } from '@/paraglide/runtime';

const labels: Record<string, [string, string]> = {
  en: [
    'Unlink file',
    'Unlink this file from the receipt? The file remains in the draft.',
  ],
  zh: ['取消文件关联', '确定取消文件与收据的关联？文件仍保留在草稿中。'],
  bn: [
    'ফাইলের সংযোগ বিচ্ছিন্ন করুন',
    'রসিদ থেকে ফাইলটির সংযোগ বিচ্ছিন্ন করবেন? ফাইলটি খসড়ায় থাকবে।',
  ],
  ms: ['Nyahpaut fail', 'Nyahpaut fail daripada resit? Fail kekal dalam draf.'],
  th: [
    'ยกเลิกการเชื่อมไฟล์',
    'ยกเลิกการเชื่อมไฟล์กับใบเสร็จหรือไม่ ไฟล์ยังอยู่ในฉบับร่าง',
  ],
  hi: [
    'फ़ाइल का लिंक हटाएँ',
    'रसीद से फ़ाइल का लिंक हटाएँ? फ़ाइल मसौदे में रहेगी।',
  ],
  my: [
    'ဖိုင်ချိတ်ဆက်မှုဖြုတ်ရန်',
    'ပြေစာမှ ဖိုင်ချိတ်ဆက်မှုဖြုတ်မလား။ ဖိုင်သည် မူကြမ်းတွင် ကျန်ရှိပါမည်။',
  ],
  ta: [
    'கோப்பு இணைப்பை நீக்கு',
    'ரசீதிலிருந்து கோப்பு இணைப்பை நீக்கவா? கோப்பு வரைவில் இருக்கும்.',
  ],
};
export const unlinkTextFor = (locale: string, index: 0 | 1) =>
  (labels[locale] ?? labels.en)[index];
export const unlinkText = (index: 0 | 1) => unlinkTextFor(getLocale(), index);
