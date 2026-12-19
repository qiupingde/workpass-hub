import type { AppLocale } from '@/config/locale';

const text: Record<AppLocale, string[]> = {
  en: [
    'Cancel unconfirmed save',
    'The save was cancelled; a delayed request using this key cannot take effect.',
    'The save already completed. Refresh to see the current allocation.',
    'Could not cancel safely. Keep the reminder and try again.',
  ],
  zh: [
    '取消未确认的保存',
    '保存已取消；使用此编号迟到的请求不会生效。',
    '保存已经完成，请刷新查看当前分配。',
    '无法安全取消，请保留提醒并重试。',
  ],
  bn: [
    'অনিশ্চিত সংরক্ষণ বাতিল',
    'সংরক্ষণ বাতিল হয়েছে; এই কী দিয়ে বিলম্বিত অনুরোধ কার্যকর হবে না।',
    'সংরক্ষণ সম্পন্ন হয়েছে। বর্তমান বরাদ্দ দেখতে রিফ্রেশ করুন।',
    'নিরাপদে বাতিল করা যায়নি। স্মরণ রেখে আবার চেষ্টা করুন।',
  ],
  ms: [
    'Batalkan simpanan belum pasti',
    'Simpanan dibatalkan; permintaan lewat dengan kunci ini tidak akan berkuat kuasa.',
    'Simpanan telah selesai. Segarkan untuk melihat agihan semasa.',
    'Tidak dapat membatalkan dengan selamat. Simpan peringatan dan cuba lagi.',
  ],
  th: [
    'ยกเลิกการบันทึกที่ยังไม่ยืนยัน',
    'ยกเลิกการบันทึกแล้ว คำขอที่มาช้าด้วยรหัสนี้จะไม่มีผล',
    'บันทึกเสร็จแล้ว โปรดรีเฟรชเพื่อดูการจัดสรรปัจจุบัน',
    'ยกเลิกอย่างปลอดภัยไม่ได้ โปรดเก็บการเตือนและลองอีกครั้ง',
  ],
  hi: [
    'अपुष्ट सेव रद्द करें',
    'सेव रद्द हुआ; इस कुंजी वाला विलंबित अनुरोध लागू नहीं होगा।',
    'सेव पूरा हो चुका है। वर्तमान आवंटन देखने के लिए रीफ़्रेश करें।',
    'सुरक्षित रूप से रद्द नहीं हुआ। अनुस्मारक रखें और फिर प्रयास करें।',
  ],
  my: [
    'မသေချာသော သိမ်းဆည်းမှု ပယ်ဖျက်ရန်',
    'သိမ်းဆည်းမှု ပယ်ဖျက်ပြီးပါပြီ။ ဤသော့ဖြင့် နောက်ကျလာသော တောင်းဆိုမှု အကျိုးသက်ရောက်မည်မဟုတ်ပါ။',
    'သိမ်းဆည်းပြီးဖြစ်သည်။ လက်ရှိခွဲဝေမှုကိုကြည့်ရန် ပြန်ဖတ်ပါ။',
    'လုံခြုံစွာ ပယ်ဖျက်မရပါ။ သတိပေးချက်ကိုထားပြီး ထပ်ကြိုးစားပါ။',
  ],
  ta: [
    'உறுதிசெய்யாத சேமிப்பை ரத்து செய்',
    'சேமிப்பு ரத்து செய்யப்பட்டது; இதே விசையுடன் தாமதமான கோரிக்கை செயல்படாது.',
    'சேமிப்பு ஏற்கனவே முடிந்தது. தற்போதைய ஒதுக்கீட்டைக் காணப் புதுப்பிக்கவும்.',
    'பாதுகாப்பாக ரத்து செய்ய முடியவில்லை. நினைவூட்டலை வைத்திருந்து மீண்டும் முயற்சிக்கவும்.',
  ],
};
export const salaryCancelText = (locale: string, index: number) =>
  (text[locale as AppLocale] ?? text.en)[index]!;
