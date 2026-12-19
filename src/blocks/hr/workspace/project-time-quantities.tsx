import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';

import { useSession } from '@/core/auth/client';
import { type AppLocale } from '@/config/locale';
import type { readProjectTimeQuantities } from '@/modules/hr/project-cost/time-allocation';
import { apiGet } from '@/lib/api-client';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime';

import { today } from './helpers';
import { projectTimeCsv } from './project-time-csv';
import {
  projectTimePersonIdentityState,
  projectTimePersonName,
} from './project-time-person-identity';
import { useProjectTimeRecovery } from './project-time-recovery';
import { ProjectTimeRecoveryPanel } from './project-time-recovery-panel';
import { projectTimePendingKey } from './project-time-report-cache';
import { projectReportReadTime } from './project-time-report-date';
import { projectTimeSubtotals } from './project-time-subtotals';

type Report = Awaited<ReturnType<typeof readProjectTimeQuantities>>;
const subtotalLabels: Record<AppLocale, string[]> = {
  en: ['Project subtotal', 'Work group subtotal', 'Work subtotal'],
  zh: ['项目小计', '工作组小计', '工作小计'],
  bn: ['প্রকল্প উপমোট', 'কর্মদল উপমোট', 'কাজের উপমোট'],
  ms: [
    'Jumlah kecil projek',
    'Jumlah kecil kumpulan kerja',
    'Jumlah kecil kerja',
  ],
  th: ['รวมย่อยโครงการ', 'รวมย่อยกลุ่มงาน', 'รวมย่อยงาน'],
  hi: ['परियोजना उप-योग', 'कार्य समूह उप-योग', 'कार्य उप-योग'],
  my: ['စီမံကိန်းစုစုပေါင်း', 'အလုပ်အဖွဲ့စုစုပေါင်း', 'အလုပ်စုစုပေါင်း'],
  ta: [
    'திட்டக் கூட்டுத்தொகை',
    'பணிக்குழுக் கூட்டுத்தொகை',
    'பணிக் கூட்டுத்தொகை',
  ],
};
const assignedLabel: Record<AppLocale, string> = {
  en: 'Total allocated minutes',
  zh: '已分配分钟合计',
  bn: 'মোট বরাদ্দ মিনিট',
  ms: 'Jumlah minit diagih',
  th: 'นาทีที่จัดสรรรวม',
  hi: 'कुल आवंटित मिनट',
  my: 'ခွဲဝေထားသော မိနစ်စုစုပေါင်း',
  ta: 'மொத்த ஒதுக்கிய நிமிடங்கள்',
};
const pendingLabel: Record<AppLocale, string> = {
  en: 'A project allocation is being saved or its result is unconfirmed. Resolve it before relying on this summary.',
  zh: '项目归属正在保存或结果尚未确认，请先处理后再查看汇总。',
  bn: 'প্রকল্প বরাদ্দ সংরক্ষণ হচ্ছে বা ফল নিশ্চিত নয়। সারাংশের আগে এটি নিষ্পত্তি করুন।',
  ms: 'Agihan projek sedang disimpan atau hasilnya belum pasti. Selesaikannya sebelum melihat ringkasan.',
  th: 'กำลังบันทึกการจัดสรรโครงการหรือยังไม่ทราบผล โปรดจัดการก่อนดูสรุป',
  hi: 'परियोजना आवंटन सहेजा जा रहा है या उसका परिणाम निश्चित नहीं है। सारांश देखने से पहले इसे सुलझाएँ।',
  my: 'စီမံကိန်းခွဲဝေမှုကို သိမ်းနေဆဲ သို့မဟုတ် ရလဒ်မသေချာပါ။ အကျဉ်းချုပ်မကြည့်မီ ဖြေရှင်းပါ။',
  ta: 'திட்ட ஒதுக்கீடு சேமிக்கப்படுகிறது அல்லது அதன் முடிவு உறுதியாகவில்லை. சுருக்கத்தைப் பார்க்கும் முன் இதைத் தீர்க்கவும்.',
};
const asOfLabel: Record<AppLocale, string> = {
  en: 'Read at',
  zh: '读取时间',
  bn: 'পড়ার সময়',
  ms: 'Masa bacaan',
  th: 'เวลาอ่านข้อมูล',
  hi: 'पढ़ने का समय',
  my: 'ဖတ်ရှုချိန်',
  ta: 'வாசித்த நேரம்',
};
const personIdentityNotice: Record<AppLocale, string> = {
  en: 'Employee name and number reflect the current personnel record.',
  zh: '员工姓名与工号取自当前人员档案。',
  bn: 'কর্মীর নাম ও নম্বর বর্তমান কর্মী নথি থেকে নেওয়া হয়েছে।',
  ms: 'Nama dan nombor pekerja berdasarkan rekod kakitangan semasa.',
  th: 'ชื่อและรหัสพนักงานอ้างอิงจากข้อมูลบุคลากรปัจจุบัน',
  hi: 'कर्मचारी का नाम और नंबर वर्तमान कर्मचारी रिकॉर्ड से लिए गए हैं।',
  my: 'ဝန်ထမ်းအမည်နှင့် နံပါတ်သည် လက်ရှိဝန်ထမ်းမှတ်တမ်းမှ ဖြစ်သည်။',
  ta: 'பணியாளர் பெயரும் எண்ணும் தற்போதைய பணியாளர் பதிவிலிருந்து பெறப்படுகின்றன.',
};
const personIdentityUnverified: Record<AppLocale, string> = {
  en: 'Employee identity could not be verified by this server; displayed names may be incomplete or outdated. Contact your administrator.',
  zh: '当前服务未核实员工身份信息，显示的姓名可能不完整或已过期，请联系管理员。',
  bn: 'এই সার্ভার কর্মীর পরিচয় যাচাই করেনি; দেখানো নাম অসম্পূর্ণ বা পুরোনো হতে পারে। প্রশাসকের সঙ্গে যোগাযোগ করুন।',
  ms: 'Pelayan ini tidak mengesahkan identiti pekerja; nama yang dipaparkan mungkin tidak lengkap atau lapuk. Hubungi pentadbir.',
  th: 'เซิร์ฟเวอร์นี้ยังไม่ได้ตรวจสอบข้อมูลพนักงาน ชื่อที่แสดงอาจไม่ครบหรือไม่เป็นปัจจุบัน โปรดติดต่อผู้ดูแลระบบ',
  hi: 'इस सर्वर ने कर्मचारी की पहचान सत्यापित नहीं की है; दिखाए गए नाम अधूरे या पुराने हो सकते हैं। व्यवस्थापक से संपर्क करें।',
  my: 'ဤဆာဗာက ဝန်ထမ်းအချက်အလက်ကို မစစ်ဆေးရသေးပါ။ ပြထားသောအမည်များ မပြည့်စုံခြင်း သို့မဟုတ် ဟောင်းနွမ်းနေခြင်း ဖြစ်နိုင်သည်။ စီမံခန့်ခွဲသူကို ဆက်သွယ်ပါ။',
  ta: 'இந்தச் சேவையகம் பணியாளர் அடையாளத்தைச் சரிபார்க்கவில்லை; காட்டப்படும் பெயர்கள் முழுமையற்றதாகவோ பழையதாகவோ இருக்கலாம். நிர்வாகியைத் தொடர்புகொள்ளவும்.',
};
const exportLabels: Record<
  AppLocale,
  [string, string, string, string, string, string, string, string, string]
> = {
  en: [
    'Download time CSV',
    'Time quantities only; not payroll or cost. Current query snapshot, not a closed report.',
    'Received at (UTC)',
    'Dates / employee / site filters',
    'Record type',
    'Employee number',
    'Identifiers',
    'Detail',
    'Outdated source',
  ],
  zh: [
    '导出工时 CSV',
    '仅工时数量，不是工资或成本。当前查询快照，非关账报表。',
    '接收时间（UTC）',
    '日期 / 员工 / 工地筛选',
    '记录类型',
    '工号',
    '标识',
    '明细',
    '过期来源',
  ],
  bn: [
    'কাজের সময় CSV',
    'শুধু সময়ের পরিমাণ; বেতন বা খরচ নয়। বর্তমান অনুসন্ধানের স্ন্যাপশট, বন্ধ হিসাব নয়।',
    'গ্রহণের সময় (UTC)',
    'তারিখ / কর্মী / কর্মস্থল ফিল্টার',
    'রেকর্ডের ধরন',
    'কর্মী নম্বর',
    'পরিচয়',
    'বিস্তারিত',
    'পুরোনো উৎস',
  ],
  ms: [
    'Muat turun CSV masa',
    'Kuantiti masa sahaja; bukan gaji atau kos. Petikan pertanyaan semasa, bukan laporan ditutup.',
    'Masa diterima (UTC)',
    'Penapis tarikh / pekerja / tapak',
    'Jenis rekod',
    'Nombor pekerja',
    'Pengenal',
    'Butiran',
    'Sumber lapuk',
  ],
  th: [
    'ดาวน์โหลด CSV เวลา',
    'เฉพาะจำนวนเวลา ไม่ใช่ค่าจ้างหรือต้นทุน เป็นภาพข้อมูลปัจจุบัน ไม่ใช่รายงานปิดบัญชี',
    'เวลาที่ได้รับ (UTC)',
    'ตัวกรองวันที่ / พนักงาน / สถานที่',
    'ประเภทข้อมูล',
    'รหัสพนักงาน',
    'รหัสอ้างอิง',
    'รายละเอียด',
    'แหล่งข้อมูลล้าสมัย',
  ],
  hi: [
    'समय CSV डाउनलोड करें',
    'केवल समय की मात्रा; वेतन या लागत नहीं। वर्तमान खोज का स्नैपशॉट, बंद रिपोर्ट नहीं।',
    'प्राप्ति समय (UTC)',
    'तारीख / कर्मचारी / कार्यस्थल फ़िल्टर',
    'रिकॉर्ड प्रकार',
    'कर्मचारी नंबर',
    'पहचानकर्ता',
    'विवरण',
    'पुराना स्रोत',
  ],
  my: [
    'အလုပ်ချိန် CSV ရယူရန်',
    'အလုပ်ချိန်ပမာဏသာ ဖြစ်ပြီး လစာ သို့မဟုတ် ကုန်ကျစရိတ် မဟုတ်ပါ။ လက်ရှိရှာဖွေမှုရလဒ်ဖြစ်ပြီး စာရင်းပိတ်အစီရင်ခံစာ မဟုတ်ပါ။',
    'လက်ခံချိန် (UTC)',
    'ရက်စွဲ / ဝန်ထမ်း / လုပ်ငန်းခွင် စစ်ထုတ်မှု',
    'မှတ်တမ်းအမျိုးအစား',
    'ဝန်ထမ်းနံပါတ်',
    'သတ်မှတ်ချက်',
    'အသေးစိတ်',
    'ဟောင်းနေသောရင်းမြစ်',
  ],
  ta: [
    'நேர CSV பதிவிறக்கம்',
    'நேர அளவு மட்டும்; ஊதியமோ செலவோ அல்ல. தற்போதைய வினவல் பதிவு; முடிக்கப்பட்ட அறிக்கை அல்ல.',
    'பெற்ற நேரம் (UTC)',
    'தேதி / பணியாளர் / தள வடிகட்டிகள்',
    'பதிவு வகை',
    'பணியாளர் எண்',
    'அடையாளங்கள்',
    'விவரம்',
    'பழைய மூலம்',
  ],
};
const filterLabels: Record<AppLocale, [string, string, string]> = {
  en: [
    'Employee name or number',
    'Site name',
    'Filters use current employee names, numbers and site names.',
  ],
  zh: ['员工姓名或工号', '工地名称', '筛选使用当前员工姓名、工号及工地名称。'],
  bn: [
    'কর্মীর নাম বা নম্বর',
    'কর্মস্থলের নাম',
    'ফিল্টারে বর্তমান কর্মীর নাম, নম্বর ও কর্মস্থলের নাম ব্যবহৃত হয়।',
  ],
  ms: [
    'Nama atau nombor pekerja',
    'Nama tapak',
    'Penapis menggunakan nama dan nombor pekerja serta nama tapak semasa.',
  ],
  th: [
    'ชื่อหรือรหัสพนักงาน',
    'ชื่อสถานที่ทำงาน',
    'ตัวกรองใช้ชื่อและรหัสพนักงาน รวมถึงชื่อสถานที่ทำงานปัจจุบัน',
  ],
  hi: [
    'कर्मचारी का नाम या नंबर',
    'कार्यस्थल का नाम',
    'फ़िल्टर कर्मचारी के वर्तमान नाम, नंबर और कार्यस्थल के नाम का उपयोग करते हैं।',
  ],
  my: [
    'ဝန်ထမ်းအမည် သို့မဟုတ် နံပါတ်',
    'လုပ်ငန်းခွင်အမည်',
    'စစ်ထုတ်ရာတွင် လက်ရှိဝန်ထမ်းအမည်၊ နံပါတ်နှင့် လုပ်ငန်းခွင်အမည်ကို အသုံးပြုသည်။',
  ],
  ta: [
    'பணியாளர் பெயர் அல்லது எண்',
    'பணித்தளப் பெயர்',
    'வடிகட்டிகள் தற்போதைய பணியாளர் பெயர், எண் மற்றும் தளப் பெயரைப் பயன்படுத்தும்.',
  ],
};
const copy: Record<AppLocale, string[]> = {
  en: [
    'Project time summary',
    'Approved time only, by timesheet date. Minutes do not show pay, cost, exact intervals or overtime rates.',
    'From',
    'To',
    'View summary',
    'Unable to load. Check permission and narrow the date range (maximum 500 timesheets).',
    'Approved timesheets',
    'Unallocated normal / overtime minutes',
    'Outdated allocations excluded',
    'Project / work group / work',
    'Employee',
    'Date',
    'Normal minutes',
    'Overtime minutes',
    'No current allocations are included for this period.',
    'Historical names',
  ],
  zh: [
    '项目工时汇总',
    '仅包含已批准工时，按工时日期统计。分钟数不代表工资、成本、具体时段或加班倍率。',
    '开始日期',
    '结束日期',
    '查看汇总',
    '无法读取，请检查权限并缩短日期范围（最多 500 条工时）。',
    '已批准工时条数',
    '未分配正常 / 加班分钟',
    '已排除过期归属',
    '项目 / 工作组 / 工作',
    '员工',
    '日期',
    '正常分钟',
    '加班分钟',
    '该期间没有可纳入汇总的有效归属。',
    '历史名称',
  ],
  bn: [
    'প্রকল্প কাজের সময়ের সারাংশ',
    'শুধু অনুমোদিত কাজের সময়, টাইমশিটের তারিখ অনুযায়ী। মিনিট বেতন, খরচ, নির্দিষ্ট সময় বা ওভারটাইম হার নয়।',
    'শুরু',
    'শেষ',
    'সারাংশ দেখুন',
    'পড়া যায়নি। অনুমতি যাচাই করুন ও তারিখের পরিসর কমান (সর্বোচ্চ ৫০০ টাইমশিট)।',
    'অনুমোদিত টাইমশিট',
    'অবরাদ্দ নিয়মিত / অতিরিক্ত মিনিট',
    'পুরোনো বরাদ্দ বাদ',
    'প্রকল্প / দল / কাজ',
    'কর্মী',
    'তারিখ',
    'নিয়মিত মিনিট',
    'অতিরিক্ত মিনিট',
    'এই সময়ের কোনো বর্তমান বরাদ্দ সারাংশে নেই।',
    'পূর্বের নাম',
  ],
  ms: [
    'Ringkasan masa projek',
    'Masa diluluskan sahaja, mengikut tarikh lembaran masa. Minit bukan gaji, kos, selang masa tepat atau kadar kerja lebih masa.',
    'Dari',
    'Hingga',
    'Lihat ringkasan',
    'Tidak dapat dimuatkan. Semak kebenaran dan kecilkan julat tarikh (maksimum 500 lembaran masa).',
    'Lembaran masa diluluskan',
    'Minit biasa / lebih masa belum diagih',
    'Agihan lapuk dikecualikan',
    'Projek / kumpulan kerja / kerja',
    'Pekerja',
    'Tarikh',
    'Minit biasa',
    'Minit lebih masa',
    'Tiada agihan semasa dimasukkan bagi tempoh ini.',
    'Nama terdahulu',
  ],
  th: [
    'สรุปเวลางานโครงการ',
    'เฉพาะเวลาที่อนุมัติ ตามวันที่ในใบบันทึกเวลา จำนวนนาทีไม่ใช่ค่าจ้าง ต้นทุน ช่วงเวลาจริง หรืออัตราล่วงเวลา',
    'ตั้งแต่',
    'ถึง',
    'ดูสรุป',
    'โหลดไม่ได้ โปรดตรวจสอบสิทธิ์และลดช่วงวันที่ (ไม่เกิน 500 ใบ)',
    'ใบบันทึกเวลาที่อนุมัติ',
    'นาทีปกติ / ล่วงเวลาที่ยังไม่จัดสรร',
    'ไม่รวมการจัดสรรที่ล้าสมัย',
    'โครงการ / กลุ่มงาน / งาน',
    'พนักงาน',
    'วันที่',
    'นาทีปกติ',
    'นาทีล่วงเวลา',
    'ไม่มีการจัดสรรปัจจุบันที่รวมในช่วงนี้',
    'ชื่อเดิม',
  ],
  hi: [
    'परियोजना समय सारांश',
    'केवल स्वीकृत समय, टाइमशीट की तारीख के अनुसार। मिनट वेतन, लागत, सटीक अवधि या ओवरटाइम दर नहीं हैं।',
    'से',
    'तक',
    'सारांश देखें',
    'लोड नहीं हुआ। अनुमति जाँचें और तारीख सीमा घटाएँ (अधिकतम 500 टाइमशीट)।',
    'स्वीकृत टाइमशीट',
    'बिना आवंटन सामान्य / अतिरिक्त मिनट',
    'पुराने आवंटन हटाए गए',
    'परियोजना / कार्य समूह / कार्य',
    'कर्मचारी',
    'तारीख',
    'सामान्य मिनट',
    'अतिरिक्त मिनट',
    'इस अवधि का कोई वर्तमान आवंटन शामिल नहीं है।',
    'पुराने नाम',
  ],
  my: [
    'စီမံကိန်းအလုပ်ချိန် အကျဉ်းချုပ်',
    'အတည်ပြုထားသော အလုပ်ချိန်ကို ရက်စွဲအလိုက်သာ ဖော်ပြသည်။ မိနစ်သည် လစာ၊ ကုန်ကျစရိတ်၊ အချိန်အပိုင်းအခြား သို့မဟုတ် အချိန်ပိုနှုန်း မဟုတ်ပါ။',
    'မှ',
    'အထိ',
    'အကျဉ်းချုပ်ကြည့်ရန်',
    'မဖတ်နိုင်ပါ။ ခွင့်ပြုချက်စစ်ပြီး ရက်အပိုင်းအခြားကို လျှော့ပါ (အများဆုံး ၅၀၀)။',
    'အတည်ပြုထားသော အလုပ်ချိန်မှတ်တမ်း',
    'မခွဲဝေရသေးသော ပုံမှန် / အချိန်ပို မိနစ်',
    'ဟောင်းနေသော ခွဲဝေမှုများ ချန်လှပ်ထားသည်',
    'စီမံကိန်း / အလုပ်အဖွဲ့ / အလုပ်',
    'ဝန်ထမ်း',
    'ရက်စွဲ',
    'ပုံမှန်မိနစ်',
    'အချိန်ပိုမိနစ်',
    'ဤကာလအတွက် လက်ရှိခွဲဝေမှု မပါဝင်ပါ။',
    'ယခင်အမည်များ',
  ],
  ta: [
    'திட்ட நேரச் சுருக்கம்',
    'அங்கீகரித்த நேரம் மட்டும், நேரத் தாள் தேதிப்படி. நிமிடங்கள் ஊதியம், செலவு, சரியான கால இடைவெளி அல்லது கூடுதல் நேர விகிதம் அல்ல.',
    'முதல்',
    'வரை',
    'சுருக்கத்தைக் காண்க',
    'ஏற்ற முடியவில்லை. அனுமதியைச் சரிபார்த்து தேதி வரம்பைக் குறைக்கவும் (அதிகபட்சம் 500 நேரத் தாள்கள்).',
    'அங்கீகரித்த நேரத் தாள்கள்',
    'ஒதுக்காத சாதாரண / கூடுதல் நிமிடங்கள்',
    'பழைய ஒதுக்கீடுகள் நீக்கப்பட்டன',
    'திட்டம் / பணிக்குழு / பணி',
    'பணியாளர்',
    'தேதி',
    'சாதாரண நிமிடங்கள்',
    'கூடுதல் நிமிடங்கள்',
    'இந்தக் காலத்திற்கான தற்போதைய ஒதுக்கீடு எதுவும் சேர்க்கப்படவில்லை.',
    'முந்தைய பெயர்கள்',
  ],
};

export function ProjectTimeQuantities({
  companyId,
  personButton,
  viewButton,
}: {
  companyId: string;
  personButton: (personId: string, displayName?: string) => ReactNode;
  viewButton: (type: string, id: string) => ReactNode;
}) {
  const session = useSession();
  const userId = session.error ? '' : (session.data?.user.id ?? '');
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  const recovery = useProjectTimeRecovery(companyId, userId);
  const locale = getLocale() as AppLocale;
  const text = copy[locale] ?? copy.en;
  const dateText = (value: string) =>
    displayDateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${value}T00:00:00Z`));
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(() => today().slice(0, 7) + '-01');
  const [to, setTo] = useState(() => today());
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [siteSearch, setSiteSearch] = useState('');
  const [submitted, setSubmitted] = useState<{
    from: string;
    to: string;
    employeeSearch: string;
    siteSearch: string;
  } | null>(null);
  const pendingWrites = useQuery({
    queryKey: projectTimePendingKey({ userId, sessionId, companyId }),
    queryFn: async (): Promise<string[]> => [],
    initialData: [],
    enabled: false,
    gcTime: Infinity,
  });
  const localPending = pendingWrites.data.length > 0;
  const writePending =
    localPending || !recovery.ready || recovery.tokens.length > 0;
  const report = useQuery({
    queryKey: [
      'project-time-quantities',
      userId,
      sessionId,
      companyId,
      submitted?.from,
      submitted?.to,
      submitted?.employeeSearch,
      submitted?.siteSearch,
    ],
    queryFn: ({ signal }) =>
      apiGet<Report>(
        '/api/hr/project-time-quantities?' +
          new URLSearchParams({
            companyId,
            startOn: submitted!.from,
            endOn: submitted!.to,
            employeeSearch: submitted!.employeeSearch,
            siteSearch: submitted!.siteSearch,
          }),
        { signal }
      ),
    enabled:
      open &&
      !!userId &&
      !!sessionId &&
      !!companyId &&
      !!submitted &&
      !writePending &&
      from === submitted.from &&
      to === submitted.to &&
      employeeSearch.trim() === submitted.employeeSearch &&
      siteSearch.trim() === submitted.siteSearch,
    retry: false,
    gcTime: 0,
  });
  const visible =
    !!submitted &&
    from === submitted.from &&
    to === submitted.to &&
    employeeSearch.trim() === submitted.employeeSearch &&
    siteSearch.trim() === submitted.siteSearch;
  const identityState = report.data
    ? projectTimePersonIdentityState(
        report.data.groups,
        report.data.staleSources
      )
    : 'none';
  return (
    <section className="mt-4 rounded-lg border p-4">
      <button
        type="button"
        className="hr-action"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {text[0]}
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-muted-foreground text-sm">{text[1]}</p>
          <ProjectTimeRecoveryPanel
            key={JSON.stringify([companyId, userId, sessionId])}
            companyId={companyId}
            userId={userId}
            sessionId={sessionId}
            controller={recovery}
            disabled={localPending}
          />
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (from && to && from <= to) {
                const next = {
                  from,
                  to,
                  employeeSearch: employeeSearch.trim(),
                  siteSearch: siteSearch.trim(),
                };
                if (
                  submitted &&
                  Object.keys(next).every(
                    (key) =>
                      next[key as keyof typeof next] ===
                      submitted[key as keyof typeof next]
                  )
                )
                  void report.refetch();
                else setSubmitted(next);
              }
            }}
          >
            <label>
              {text[2]}{' '}
              <input
                className="border-input rounded border p-2"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                required
              />
            </label>
            <label>
              {text[3]}{' '}
              <input
                className="border-input rounded border p-2"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                min={from}
                required
              />
            </label>
            <label>
              {(filterLabels[locale] ?? filterLabels.en)[0]}{' '}
              <input
                className="border-input rounded border p-2"
                value={employeeSearch}
                maxLength={100}
                onChange={(e) => setEmployeeSearch(e.target.value)}
              />
            </label>
            <label>
              {(filterLabels[locale] ?? filterLabels.en)[1]}{' '}
              <input
                className="border-input rounded border p-2"
                value={siteSearch}
                maxLength={100}
                onChange={(e) => setSiteSearch(e.target.value)}
              />
            </label>
            <button
              className="hr-action"
              type="submit"
              disabled={
                !from || !to || from > to || report.isFetching || writePending
              }
            >
              {text[4]}
            </button>
          </form>
          <p className="text-muted-foreground text-sm">
            {(filterLabels[locale] ?? filterLabels.en)[2]}
          </p>
          {writePending && (
            <p role="alert">{pendingLabel[locale] ?? pendingLabel.en}</p>
          )}
          {visible && !writePending && report.isFetching && (
            <p role="status">…</p>
          )}
          {visible && !writePending && report.isError && (
            <p role="alert">{text[5]}</p>
          )}
          {visible &&
            !writePending &&
            report.isSuccess &&
            !report.isFetching && (
              <div className="space-y-3">
                <button
                  type="button"
                  className="hr-action"
                  disabled={identityState === 'unverified'}
                  onClick={() => {
                    const labels = exportLabels[locale] ?? exportLabels.en;
                    const csv = projectTimeCsv({
                      report: report.data,
                      locale,
                      receivedAt: report.dataUpdatedAt,
                      employeeSearch: submitted!.employeeSearch,
                      siteSearch: submitted!.siteSearch,
                      labels: {
                        scope: labels[1],
                        received: labels[2],
                        filters: labels[3],
                        sourceCount: text[6],
                        columns: [
                          labels[4],
                          text[9],
                          text[10],
                          labels[5],
                          text[11],
                          text[12],
                          text[13],
                          labels[6],
                        ],
                        detail: labels[7],
                        stale: labels[8],
                        unallocated: text[7],
                        levels:
                          (subtotalLabels[locale] as [
                            string,
                            string,
                            string,
                          ]) ?? (subtotalLabels.en as [string, string, string]),
                      },
                    });
                    const url = URL.createObjectURL(
                      new Blob([csv], { type: 'text/csv;charset=utf-8' })
                    );
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `project-time-${report.data.startOn}-${report.data.endOn}.csv`;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  {(exportLabels[locale] ?? exportLabels.en)[0]}
                </button>
                <p className="text-muted-foreground text-sm">
                  {(exportLabels[locale] ?? exportLabels.en)[1]}
                </p>
                <p className="text-muted-foreground text-sm">
                  {asOfLabel[locale] ?? asOfLabel.en}:{' '}
                  {projectReportReadTime(locale, report.dataUpdatedAt)}
                </p>
                {identityState === 'current' && (
                  <p className="text-muted-foreground text-sm">
                    {personIdentityNotice[locale] ?? personIdentityNotice.en}
                  </p>
                )}
                {identityState === 'unverified' && (
                  <p role="alert" className="text-sm">
                    {personIdentityUnverified[locale] ??
                      personIdentityUnverified.en}
                  </p>
                )}
                <p>
                  {text[6]}: {report.data.sourceCount} · {text[7]}:{' '}
                  {report.data.unallocated.normalMinutes} /{' '}
                  {report.data.unallocated.overtimeMinutes} · {text[8]}:{' '}
                  {report.data.staleTimesheetIds.length}
                </p>
                {report.data.staleSources.length > 0 && (
                  <ul>
                    {report.data.staleSources.map((source) => (
                      <li key={source.id}>
                        {personButton(
                          source.personId,
                          projectTimePersonName(source.personName)
                        )}{' '}
                        {typeof source.personnelCode === 'string' &&
                          source.personnelCode && (
                            <>({source.personnelCode})</>
                          )}{' '}
                        · {dateText(source.date)} ·{' '}
                        {viewButton('timesheet', source.id)}
                      </li>
                    ))}
                  </ul>
                )}
                {report.data.groups.length > 0 && (
                  <div className="overflow-x-auto">
                    <p>
                      {assignedLabel[locale] ?? assignedLabel.en} · {text[12]}:{' '}
                      {report.data.groups.reduce(
                        (sum, group) => sum + group.normalMinutes,
                        0
                      )}{' '}
                      · {text[13]}:{' '}
                      {report.data.groups.reduce(
                        (sum, group) => sum + group.overtimeMinutes,
                        0
                      )}
                    </p>
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr>
                          <th className="p-2">{text[9]}</th>
                          <th className="p-2">{text[12]}</th>
                          <th className="p-2">{text[13]}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {projectTimeSubtotals(report.data.groups).map(
                          (subtotal) => (
                            <tr
                              className="border-t"
                              key={JSON.stringify(subtotal.ids)}
                            >
                              <td className="p-2">
                                <strong>
                                  {
                                    (subtotalLabels[locale] ??
                                      subtotalLabels.en)[
                                      subtotal.level === 'project'
                                        ? 0
                                        : subtotal.level === 'group'
                                          ? 1
                                          : 2
                                    ]
                                  }
                                </strong>
                                {subtotal.labels.map((label, index) => (
                                  <div key={index}>
                                    {(subtotal.level === 'project'
                                      ? [label.project]
                                      : subtotal.level === 'group'
                                        ? [label.project, label.group]
                                        : [
                                            label.project,
                                            label.group,
                                            label.job,
                                          ]
                                    )
                                      .map((part) =>
                                        configuredText(
                                          part.name,
                                          part.nameTranslations,
                                          locale
                                        )
                                      )
                                      .join(' / ')}
                                  </div>
                                ))}
                                {subtotal.labels.length > 1 && (
                                  <span className="text-muted-foreground">
                                    {text[15]}
                                  </span>
                                )}
                              </td>
                              <td className="p-2">{subtotal.normalMinutes}</td>
                              <td className="p-2">
                                {subtotal.overtimeMinutes}
                              </td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {report.data.groups.length === 0 ? (
                  <p>{text[14]}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr>
                          {[9, 10, 11, 12, 13].map((i) => (
                            <th key={i} className="p-2">
                              {text[i]}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {report.data.groups.map((group) => (
                          <tr
                            key={JSON.stringify([
                              group.projectId,
                              group.groupId,
                              group.jobId,
                              group.personId,
                              group.date,
                            ])}
                            className="border-t"
                          >
                            <td className="p-2">
                              {group.labels.map((label, index) => (
                                <div key={index}>
                                  {[label.project, label.group, label.job]
                                    .map((part) =>
                                      configuredText(
                                        part.name,
                                        part.nameTranslations,
                                        locale
                                      )
                                    )
                                    .join(' / ')}
                                </div>
                              ))}
                              {group.labels.length > 1 && (
                                <span className="text-muted-foreground">
                                  {text[15]}
                                </span>
                              )}
                            </td>
                            <td className="p-2">
                              {personButton(
                                group.personId,
                                projectTimePersonName(group.personName)
                              )}{' '}
                              {typeof group.personnelCode === 'string' &&
                                group.personnelCode && (
                                  <>({group.personnelCode})</>
                                )}
                            </td>
                            <td className="p-2">{dateText(group.date)}</td>
                            <td className="p-2">{group.normalMinutes}</td>
                            <td className="p-2">{group.overtimeMinutes}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
        </div>
      )}
    </section>
  );
}
