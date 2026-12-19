import { useCallback, useEffect } from 'react';
import { useBlocker } from '@tanstack/react-router';

const notice: Record<string, string> = {
  en: 'Finish or cancel the family correction before switching company or leaving. If its result is uncertain, retry the same request.',
  zh: '请先完成或取消家庭资料更正，再切换公司或离开。结果未确认时，请重试同一次请求。',
  bn: 'কোম্পানি বদলানো বা যাওয়ার আগে পরিবারের সংশোধন শেষ বা বাতিল করুন। ফল নিশ্চিত না হলে একই অনুরোধ আবার পাঠান।',
  ms: 'Selesaikan atau batalkan pembetulan keluarga sebelum menukar syarikat atau keluar. Jika hasil tidak pasti, cuba semula permintaan yang sama.',
  th: 'โปรดทำหรือยกเลิกการแก้ไขข้อมูลครอบครัวก่อนเปลี่ยนบริษัทหรือออก หากยังไม่ทราบผลให้ลองส่งคำขอเดิมอีกครั้ง',
  hi: 'कंपनी बदलने या जाने से पहले परिवार का सुधार पूरा या रद्द करें। परिणाम अनिश्चित हो तो वही अनुरोध फिर भेजें।',
  my: 'ကုမ္ပဏီပြောင်းရန် သို့မဟုတ် ထွက်ရန် မိသားစုအချက်အလက်ပြင်ဆင်မှုကို အပြီးလုပ်ပါ သို့မဟုတ် ပယ်ဖျက်ပါ။ ရလဒ်မသေချာပါက တောင်းဆိုချက်တူကို ထပ်ပို့ပါ။',
  ta: 'நிறுவனத்தை மாற்றும் அல்லது வெளியேறும் முன் குடும்பத் திருத்தத்தை முடிக்கவும் அல்லது ரத்து செய்யவும். முடிவு உறுதியாகாவிட்டால் அதே கோரிக்கையை மீண்டும் அனுப்பவும்.',
};
export const familyNavigationNotice = (locale: string) =>
  notice[locale] ?? notice.en;
const recovery: Record<string, string> = {
  en: 'If a previous result was not confirmed, check My correction requests before submitting again.',
  zh: '如果上次提交结果未确认，请先查看“我的更正申请”，再决定是否重新提交。',
  bn: 'আগের ফল নিশ্চিত না হলে আবার পাঠানোর আগে আমার সংশোধনের আবেদন দেখুন।',
  ms: 'Jika hasil sebelumnya belum pasti, semak Permohonan pembetulan saya sebelum menghantar lagi.',
  th: 'หากผลครั้งก่อนยังไม่แน่ชัด โปรดตรวจสอบคำขอแก้ไขของฉันก่อนส่งอีกครั้ง',
  hi: 'पिछला परिणाम निश्चित न हो तो फिर भेजने से पहले मेरे सुधार अनुरोध देखें।',
  my: 'ယခင်ရလဒ် မသေချာပါက ထပ်မပို့မီ ကျွန်ုပ်၏ ပြင်ဆင်ရန်တောင်းဆိုချက်များကို စစ်ဆေးပါ။',
  ta: 'முந்தைய முடிவு உறுதியாகாவிட்டால் மீண்டும் அனுப்பும் முன் எனது திருத்தக் கோரிக்கைகளைச் சரிபார்க்கவும்.',
};
export const familyRecoveryNotice = (locale: string) =>
  recovery[locale] ?? recovery.en;

/** Unresolved family requests must be retried or explicitly cancelled before app navigation. */
export function useFamilyCorrectionNavigationGuard(locked: boolean) {
  const shouldBlockFn = useCallback(() => true, []);
  useBlocker({ shouldBlockFn, disabled: !locked, enableBeforeUnload: false });
  useEffect(() => {
    if (!locked || typeof window === 'undefined') return;
    const block = (event: Event) => event.preventDefault();
    window.addEventListener('hr:workspace-draft-navigation', block);
    return () =>
      window.removeEventListener('hr:workspace-draft-navigation', block);
  }, [locked]);
}
