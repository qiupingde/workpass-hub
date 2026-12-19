import { getLocale } from '@/paraglide/runtime';

const text: Record<string, string> = {
  en: 'This leave uses a newer calculation format. Update the app or contact HR.',
  zh: '此请假使用了较新的计算格式，请更新应用或联系 HR。',
  bn: 'এই ছুটি নতুন হিসাব পদ্ধতি ব্যবহার করে। অ্যাপ হালনাগাদ করুন অথবা HR-এর সাথে যোগাযোগ করুন।',
  ms: 'Cuti ini menggunakan format pengiraan yang lebih baharu. Kemas kini aplikasi atau hubungi HR.',
  th: 'การลานี้ใช้รูปแบบการคำนวณที่ใหม่กว่า โปรดอัปเดตแอปหรือติดต่อฝ่ายบุคคล',
  hi: 'यह अवकाश नए गणना प्रारूप का उपयोग करता है। ऐप अपडेट करें या HR से संपर्क करें।',
  ta: 'இந்த விடுப்பு புதிய கணக்கீட்டு வடிவத்தைப் பயன்படுத்துகிறது. பயன்பாட்டைப் புதுப்பிக்கவும் அல்லது HR-ஐ தொடர்புகொள்ளவும்.',
  my: 'ဤခွင့်သည် တွက်ချက်မှုပုံစံအသစ်ကို အသုံးပြုထားသည်။ အက်ပ်ကို အပ်ဒိတ်လုပ်ပါ သို့မဟုတ် HR ကို ဆက်သွယ်ပါ။',
};
export const unsupportedLeaveTextFor = (locale: string) =>
  text[locale] || text.en;
export const unsupportedLeaveText = () => unsupportedLeaveTextFor(getLocale());
