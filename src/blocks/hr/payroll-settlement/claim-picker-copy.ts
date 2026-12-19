import { getLocale } from '@/paraglide/runtime';

const labels = {
  en: {
    manualConflict:
      'Remove manual reimbursement lines before selecting claim sources. Manually entered reimbursements on other payrolls cannot be matched automatically.',
    approvedClaim: 'Approved reimbursement',
    switchMonth: 'Use experimental monthly payroll',
    switchWindow: 'Use regular payroll window',
    notice:
      'Experimental: monthly payroll only, up to five approved claims for one employee. Full payroll payment or full bank result only; partial payments and partial returns are not supported. The system does not send money or verify bank results.',
    title: 'Approved reimbursement sources',
    help: 'Only wholly unpaid and unreserved claims are shown. Eligibility is checked again at preview and approval.',
    none: 'No eligible claims',
    selected: 'Selected',
    max: 'Select at most five claims.',
    loading: 'Loading claims',
    error: 'Unable to load claims',
    previous: 'Previous',
    next: 'Next',
    page: 'Page',
    missing:
      'A previously selected claim is no longer eligible. Remove it before preview.',
    clear: 'Clear selection',
  },
  zh: {
    manualConflict:
      '选择报销来源前请移除手工报销行。其他工资中的手工报销无法自动关联去重。',
    approvedClaim: '已批准的报销',
    switchMonth: '使用月工资实验模式',
    switchWindow: '使用常规工资窗口',
    notice:
      '实验功能：仅月工资、同一员工最多五笔已批准报销。仅支持工资全额付款或全额银行回盘，不支持部分付款或部分退回。系统不转账，也不核验银行回盘。',
    title: '已批准报销来源',
    help: '仅显示完全未付款、未预留的报销；预览和审批时会再次检查资格。',
    none: '没有符合条件的报销',
    selected: '已选择',
    max: '最多选择五笔报销。',
    loading: '正在加载报销',
    error: '无法加载报销',
    previous: '上一页',
    next: '下一页',
    page: '页',
    missing: '之前选择的报销已不符合条件，请在预览前移除。',
    clear: '清除选择',
  },
  bn: {
    manualConflict:
      'দাবির উৎস নির্বাচনের আগে ম্যানুয়াল প্রতিপূরণ লাইন সরান। অন্য বেতনের ম্যানুয়াল প্রতিপূরণ স্বয়ংক্রিয়ভাবে মেলানো যায় না।',
    approvedClaim: 'অনুমোদিত প্রতিপূরণ',
    switchMonth: 'পরীক্ষামূলক মাসিক বেতন ব্যবহার করুন',
    switchWindow: 'নিয়মিত বেতন সময়সীমা ব্যবহার করুন',
    notice:
      'পরীক্ষামূলক: শুধু মাসিক বেতন ও একজন কর্মীর সর্বোচ্চ পাঁচটি অনুমোদিত দাবি। শুধু সম্পূর্ণ বেতন বা সম্পূর্ণ ব্যাংক ফলাফল; আংশিক পেমেন্ট বা ফেরত সমর্থিত নয়। সিস্টেম টাকা পাঠায় না বা ব্যাংক ফলাফল যাচাই করে না।',
    title: 'অনুমোদিত ব্যয়ের উৎস',
    help: 'শুধু সম্পূর্ণ অবৈতনিক ও সংরক্ষণহীন দাবি দেখানো হয়। প্রিভিউ ও অনুমোদনে আবার যাচাই করা হয়।',
    none: 'যোগ্য দাবি নেই',
    selected: 'নির্বাচিত',
    max: 'সর্বোচ্চ পাঁচটি দাবি নির্বাচন করুন।',
    loading: 'দাবি লোড হচ্ছে',
    error: 'দাবি লোড করা যায়নি',
    previous: 'আগের পৃষ্ঠা',
    next: 'পরের পৃষ্ঠা',
    page: 'পৃষ্ঠা',
    missing: 'আগে নির্বাচিত দাবি আর যোগ্য নয়। প্রিভিউর আগে সরান।',
    clear: 'নির্বাচন মুছুন',
  },
  ms: {
    manualConflict:
      'Buang baris tuntutan manual sebelum memilih sumber tuntutan. Tuntutan manual pada gaji lain tidak boleh dipadankan secara automatik.',
    approvedClaim: 'Tuntutan diluluskan',
    switchMonth: 'Gunakan gaji bulanan percubaan',
    switchWindow: 'Gunakan tempoh gaji biasa',
    notice:
      'Percubaan: gaji bulanan sahaja, sehingga lima tuntutan diluluskan bagi seorang pekerja. Hanya bayaran atau keputusan bank penuh; bayaran dan pemulangan separa tidak disokong. Sistem tidak memindahkan wang atau mengesahkan keputusan bank.',
    title: 'Sumber tuntutan diluluskan',
    help: 'Hanya tuntutan belum dibayar dan belum diperuntukkan dipaparkan. Kelayakan disemak semula semasa pratonton dan kelulusan.',
    none: 'Tiada tuntutan layak',
    selected: 'Dipilih',
    max: 'Pilih sehingga lima tuntutan.',
    loading: 'Memuat tuntutan',
    error: 'Tuntutan gagal dimuatkan',
    previous: 'Sebelumnya',
    next: 'Seterusnya',
    page: 'Halaman',
    missing: 'Tuntutan yang dipilih tidak lagi layak. Buang sebelum pratonton.',
    clear: 'Kosongkan pilihan',
  },
  th: {
    manualConflict:
      'นำรายการเบิกที่ป้อนเองออกก่อนเลือกแหล่งคำขอ ระบบไม่สามารถจับคู่รายการที่ป้อนเองในเงินเดือนอื่นโดยอัตโนมัติ',
    approvedClaim: 'รายการเบิกที่อนุมัติแล้ว',
    switchMonth: 'ใช้เงินเดือนรายเดือนแบบทดลอง',
    switchWindow: 'ใช้รอบเงินเดือนปกติ',
    notice:
      'ทดลอง: เงินเดือนรายเดือนเท่านั้น สูงสุดห้าคำขอที่อนุมัติของพนักงานหนึ่งคน รองรับการจ่ายหรือผลธนาคารเต็มจำนวนเท่านั้น ไม่รองรับบางส่วน ระบบไม่โอนเงินหรือยืนยันผลธนาคาร',
    title: 'รายการเบิกที่อนุมัติแล้ว',
    help: 'แสดงเฉพาะรายการที่ยังไม่จ่ายและไม่ถูกจอง ระบบตรวจสิทธิ์อีกครั้งเมื่อแสดงตัวอย่างและอนุมัติ',
    none: 'ไม่มีรายการที่เข้าเงื่อนไข',
    selected: 'เลือกแล้ว',
    max: 'เลือกได้ไม่เกินห้ารายการ',
    loading: 'กำลังโหลดรายการ',
    error: 'โหลดรายการไม่ได้',
    previous: 'ก่อนหน้า',
    next: 'ถัดไป',
    page: 'หน้า',
    missing: 'รายการที่เลือกไว้ไม่เข้าเงื่อนไขแล้ว กรุณานำออกก่อนดูตัวอย่าง',
    clear: 'ล้างรายการที่เลือก',
  },
  hi: {
    manualConflict:
      'दावे चुनने से पहले मैन्युअल प्रतिपूर्ति पंक्तियाँ हटाएँ। दूसरे वेतन की मैन्युअल प्रतिपूर्ति का स्वचालित मिलान नहीं होता।',
    approvedClaim: 'स्वीकृत प्रतिपूर्ति',
    switchMonth: 'प्रायोगिक मासिक वेतन चुनें',
    switchWindow: 'नियमित वेतन अवधि चुनें',
    notice:
      'प्रयोग: केवल मासिक वेतन, एक कर्मचारी के अधिकतम पाँच स्वीकृत दावे। केवल पूरा वेतन भुगतान या पूरा बैंक परिणाम; आंशिक भुगतान या वापसी समर्थित नहीं है। सिस्टम पैसे नहीं भेजता या बैंक परिणाम सत्यापित नहीं करता।',
    title: 'स्वीकृत प्रतिपूर्ति स्रोत',
    help: 'केवल पूरी तरह अवैतनिक और अप्रारक्षित दावे दिखते हैं। पूर्वावलोकन और स्वीकृति पर पात्रता दोबारा जाँची जाती है।',
    none: 'कोई पात्र दावा नहीं',
    selected: 'चयनित',
    max: 'अधिकतम पाँच दावे चुनें।',
    loading: 'दावे लोड हो रहे हैं',
    error: 'दावे लोड नहीं हुए',
    previous: 'पिछला',
    next: 'अगला',
    page: 'पृष्ठ',
    missing: 'पहले चुना दावा अब पात्र नहीं है। पूर्वावलोकन से पहले हटाएँ।',
    clear: 'चयन हटाएँ',
  },
  ta: {
    manualConflict:
      'கோரிக்கை ஆதாரங்களைத் தேர்வுசெய்யும் முன் கையால் உள்ளிடப்பட்ட செலவுகளை அகற்றவும். பிற ஊதியங்களில் கையால் உள்ளிடப்பட்ட செலவுகளைத் தானாக ஒப்பிட முடியாது.',
    approvedClaim: 'அங்கீகரிக்கப்பட்ட செலவுத் தொகை',
    switchMonth: 'சோதனை மாத ஊதியத்தைப் பயன்படுத்து',
    switchWindow: 'வழக்கமான ஊதியக் காலத்தைப் பயன்படுத்து',
    notice:
      'சோதனை: மாத ஊதியம் மட்டும்; ஒரு பணியாளரின் அதிகபட்சம் ஐந்து அங்கீகரிக்கப்பட்ட கோரிக்கைகள். முழு ஊதியக் கட்டணம் அல்லது முழு வங்கி முடிவு மட்டும்; பகுதி கட்டணம் அல்லது திருப்பம் ஆதரிக்கப்படாது. அமைப்பு பணம் அனுப்பவோ வங்கி முடிவைச் சரிபார்க்கவோ இல்லை.',
    title: 'அங்கீகரிக்கப்பட்ட செலவு ஆதாரங்கள்',
    help: 'முழுமையாக செலுத்தப்படாத, ஒதுக்கப்படாத கோரிக்கைகள் மட்டும் காட்டப்படும். முன்னோட்டம் மற்றும் ஒப்புதலில் தகுதி மீண்டும் சரிபார்க்கப்படும்.',
    none: 'தகுதியான கோரிக்கைகள் இல்லை',
    selected: 'தேர்ந்தெடுக்கப்பட்டவை',
    max: 'அதிகபட்சம் ஐந்து கோரிக்கைகளைத் தேர்வு செய்யவும்.',
    loading: 'கோரிக்கைகள் ஏற்றப்படுகின்றன',
    error: 'கோரிக்கைகளை ஏற்ற முடியவில்லை',
    previous: 'முந்தைய',
    next: 'அடுத்த',
    page: 'பக்கம்',
    missing:
      'முன்பு தேர்ந்த கோரிக்கை இனி தகுதியானதல்ல. முன்னோட்டத்திற்கு முன் அகற்றவும்.',
    clear: 'தேர்வை நீக்கு',
  },
  my: {
    manualConflict:
      'တောင်းဆိုမှုရင်းမြစ် မရွေးမီ လက်ဖြင့်ထည့်ထားသော ကုန်ကျစရိတ်လိုင်းများကို ဖယ်ရှားပါ။ အခြားလစာရှိ လက်ဖြင့်ထည့်ထားသော ကုန်ကျစရိတ်များကို အလိုအလျောက် မယှဉ်နိုင်ပါ။',
    approvedClaim: 'အတည်ပြုပြီး ကုန်ကျစရိတ်',
    switchMonth: 'စမ်းသပ်လစဉ်လစာကို သုံးရန်',
    switchWindow: 'ပုံမှန်လစာကာလကို သုံးရန်',
    notice:
      'စမ်းသပ်မှု: လစဉ်လစာသာ၊ ဝန်ထမ်းတစ်ဦး၏ အတည်ပြုပြီး တောင်းဆိုမှု ငါးခုအထိသာ ဖြစ်သည်။ လစာအပြည့်ပေးချေမှု သို့မဟုတ် ဘဏ်ရလဒ်အပြည့်သာ လက်ခံသည်။ တစ်စိတ်တစ်ပိုင်း ပေးချေမှုနှင့် ပြန်အမ်းမှုကို မပံ့ပိုးပါ။ စနစ်က ငွေမလွှဲသလို ဘဏ်ရလဒ်ကိုလည်း မစစ်ဆေးပါ။',
    title: 'အတည်ပြုပြီး ကုန်ကျစရိတ်ရင်းမြစ်များ',
    help: 'ငွေမပေးရသေး၊ ခွဲဝေမထားသေးသော တောင်းဆိုမှုများကိုသာ ပြသည်။ အကြိုကြည့်နှင့် အတည်ပြုချိန်တွင် ပြန်လည်စစ်ဆေးသည်။',
    none: 'သတ်မှတ်ချက်ပြည့်မီသော တောင်းဆိုမှုမရှိပါ',
    selected: 'ရွေးချယ်ထားသည်',
    max: 'တောင်းဆိုမှု ငါးခုအထိ ရွေးချယ်ပါ။',
    loading: 'တောင်းဆိုမှုများ ရယူနေသည်',
    error: 'တောင်းဆိုမှုများ မရယူနိုင်ပါ',
    previous: 'ရှေ့သို့',
    next: 'နောက်သို့',
    page: 'စာမျက်နှာ',
    missing:
      'ယခင်ရွေးထားသည့် တောင်းဆိုမှု မသင့်လျော်တော့ပါ။ အကြိုကြည့်မီ ဖယ်ရှားပါ။',
    clear: 'ရွေးချယ်မှုရှင်းရန်',
  },
} as const;
export type ClaimPickerKey = keyof typeof labels.en;
export const claimPickerText = (
  key: ClaimPickerKey,
  locale: string = getLocale()
) => (labels[locale as keyof typeof labels] || labels.en)[key];
export const claimPickerLocales = Object.keys(labels);
