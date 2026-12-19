import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';

import { claimPickerText } from './claim-picker-copy';
import { money, pt, QueryBody } from './common';
import { usePayrollQuery, type PayrollContext } from './use-payroll';
import { systemPayrollLineKey } from './validation';

type Issue =
  | 'legacy_or_adjustment'
  | 'currency'
  | 'correction'
  | 'missing_snapshot'
  | 'unknown_range'
  | 'unassigned_source'
  | 'source_unsupported'
  | 'overlap'
  | 'invalid_totals';
type Period = {
  postingMonth: string;
  state: 'available' | 'unsupported' | 'empty';
  reason: Issue | null;
  personCount: number | null;
  basePayrollCount: number | null;
  netCents: number | null;
  grossCents: number | null;
  otherDeductionsCents: number | null;
  allocatedCents: number | null;
  items: Array<{
    type: string;
    category: string;
    label: string;
    systemLabel: 'expense_claim' | null;
    amountCents: number;
    payrollIds: string[];
    adjustmentIds: string[];
    leaveSourceIds: string[];
  }>;
};
type Comparison = {
  previous: Period;
  current: Period;
  changePercent: number | null;
};
const labels: Record<string, string[]> = {
  en: [
    'Payroll comparison',
    'Choose posting month',
    'Counts distinct people with approved original payrolls or verified corrections in each posting month; excludes drafts and voids. This is not payment or a headcount report.',
    'People',
    'Net pay',
    'Change from previous month',
    'Not available if either month has no original payroll, a negative or unavailable net, or a zero baseline',
    'Items',
    'View payroll',
    'This month cannot be summarized:',
    'Legacy or adjustment payroll is present.',
    'A currency other than SGD is present.',
    'An approved correction is recorded in this posting month.',
    'A frozen calculation or window is missing.',
    'A person has overlapping or ambiguous payroll periods.',
    'Frozen totals do not reconcile.',
    'Choose a month to compare.',
  ],
  zh: [
    '工资比较',
    '选择记账月份',
    '按记账月份统计有已批准原工资或已核验更正的不同员工；排除草稿及作废单。这不是付款记录或全公司人数。',
    '人数',
    '净工资',
    '较上月变化',
    '任一月缺原工资、净额为负或不可汇总，或上期为零时不计算',
    '工资项目',
    '查看工资',
    '该月无法汇总：',
    '存在旧手工工资或更正工资单。',
    '存在非新加坡元工资。',
    '该记账月存在已批准工资更正。',
    '缺少冻结计算或工资窗口。',
    '同一员工工资期间重叠或归属不明。',
    '冻结明细与合计不一致。',
    '请选择月份。',
  ],
  bn: [
    'বেতন তুলনা',
    'পোস্টিং মাস নির্বাচন',
    'প্রতি পোস্টিং মাসে অনুমোদিত মূল বেতন বা যাচাইকৃত সংশোধনের পৃথক কর্মী গণনা; খসড়া ও বাতিল বাদ। এটি পেমেন্ট বা মোট কর্মী সংখ্যা নয়।',
    'কর্মী',
    'নিট বেতন',
    'আগের মাসের পরিবর্তন',
    'কোনো মাসে মূল বেতন না থাকলে, ঋণাত্মক বা অনুপলব্ধ হলে বা আগের মান শূন্য হলে হার নেই',
    'আইটেম',
    'বেতন দেখুন',
    'এই মাসের সারাংশ সম্ভব নয়:',
    'পুরোনো বা সংশোধিত বেতন আছে।',
    'SGD ছাড়া অন্য মুদ্রা আছে।',
    'এই পোস্টিং মাসে অনুমোদিত সংশোধন আছে।',
    'সংরক্ষিত হিসাব বা সময়সীমা নেই।',
    'এক কর্মীর সময়সীমা মিলে গেছে বা অস্পষ্ট।',
    'সংরক্ষিত মোট মিলছে না।',
    'একটি মাস নির্বাচন করুন।',
  ],
  ms: [
    'Perbandingan gaji',
    'Pilih bulan catatan',
    'Mengira pekerja unik dengan gaji asal diluluskan atau pembetulan disahkan setiap bulan catatan; draf dan batal dikecualikan. Ini bukan bayaran atau jumlah semua pekerja.',
    'Pekerja',
    'Gaji bersih',
    'Perubahan bulan lalu',
    'Tiada kadar jika tiada gaji asal, jumlah negatif atau tidak tersedia, atau asas sifar',
    'Item',
    'Lihat gaji',
    'Bulan ini tidak boleh diringkaskan:',
    'Gaji lama atau pelarasan wujud.',
    'Mata wang selain SGD wujud.',
    'Bulan catatan ini mempunyai pembetulan yang diluluskan.',
    'Pengiraan atau tempoh beku tiada.',
    'Tempoh pekerja bertindih atau tidak jelas.',
    'Jumlah beku tidak sepadan.',
    'Pilih satu bulan.',
  ],
  th: [
    'เปรียบเทียบเงินเดือน',
    'เลือกเดือนลงบัญชี',
    'นับพนักงานไม่ซ้ำที่มีเงินเดือนต้นฉบับหรือการแก้ไขที่ตรวจสอบแล้วในแต่ละเดือน ไม่รวมฉบับร่างและรายการยกเลิก ไม่ใช่ยอดชำระหรือจำนวนพนักงานทั้งหมด',
    'พนักงาน',
    'เงินเดือนสุทธิ',
    'เปลี่ยนจากเดือนก่อน',
    'ไม่คำนวณเมื่อเดือนไม่มีเงินเดือนต้นฉบับ ยอดติดลบ ไม่มีข้อมูล หรือฐานเป็นศูนย์',
    'รายการ',
    'ดูเงินเดือน',
    'สรุปเดือนนี้ไม่ได้:',
    'มีเงินเดือนเก่าหรือรายการปรับปรุง',
    'มีสกุลเงินอื่นนอกจาก SGD',
    'เดือนลงบัญชีนี้มีการแก้ไขที่อนุมัติแล้ว',
    'ไม่มีผลคำนวณหรือช่วงเวลาที่จัดเก็บ',
    'ช่วงเงินเดือนของพนักงานทับซ้อนหรือไม่ชัดเจน',
    'ยอดที่จัดเก็บไม่ตรงกัน',
    'โปรดเลือกเดือน',
  ],
  hi: [
    'वेतन तुलना',
    'लेखांकन माह चुनें',
    'प्रत्येक माह में स्वीकृत मूल वेतन या सत्यापित सुधार वाले अलग कर्मचारियों की गिनती; ड्राफ्ट और रद्द प्रविष्टियाँ बाहर हैं। यह भुगतान या कुल कर्मचारियों की संख्या नहीं है।',
    'कर्मचारी',
    'शुद्ध वेतन',
    'पिछले माह से बदलाव',
    'किसी माह मूल वेतन न हो, राशि ऋणात्मक या अनुपलब्ध हो या पिछला आधार शून्य हो तो दर नहीं',
    'मदें',
    'वेतन देखें',
    'इस माह का सारांश उपलब्ध नहीं:',
    'पुराना या संशोधन वेतन मौजूद है।',
    'SGD के अलावा मुद्रा मौजूद है।',
    'इस लेखांकन माह में स्वीकृत सुधार है।',
    'सुरक्षित गणना या अवधि गायब है।',
    'कर्मचारी की अवधि ओवरलैप या अस्पष्ट है।',
    'सुरक्षित कुल मेल नहीं खाते।',
    'एक माह चुनें।',
  ],
  my: [
    'လစာ နှိုင်းယှဉ်ချက်',
    'စာရင်းသွင်းလ ရွေးပါ',
    'လတစ်ခုစီ၏ အတည်ပြုမူလလစာ သို့မဟုတ် စစ်ဆေးထားသော ပြင်ဆင်ချက်ရှိ ဝန်ထမ်းကို တစ်ဦးတစ်ကြိမ် ရေတွက်သည်။ မူကြမ်းနှင့် ပယ်ဖျက်စာရင်း မပါပါ။ ငွေပေးချေမှု သို့မဟုတ် ဝန်ထမ်းစုစုပေါင်း မဟုတ်ပါ။',
    'ဝန်ထမ်း',
    'အသားတင်လစာ',
    'ယခင်လနှင့် ပြောင်းလဲမှု',
    'မူလလစာမရှိ၊ အနုတ်ဖြစ်၊ မရရှိ သို့မဟုတ် ယခင်ပမာဏ သုညဖြစ်ပါက နှုန်းမတွက်ပါ',
    'အမျိုးအစား',
    'လစာကြည့်ရန်',
    'ဤလကို အကျဉ်းချုပ်မရပါ:',
    'လစာအဟောင်း သို့မဟုတ် ပြင်ဆင်စာရင်း ရှိသည်။',
    'SGD မဟုတ်သော ငွေကြေးရှိသည်။',
    'ဤစာရင်းသွင်းလတွင် အတည်ပြုပြင်ဆင်ချက်ရှိသည်။',
    'သိမ်းဆည်းတွက်ချက်မှု သို့မဟုတ် ကာလ မရှိပါ။',
    'ဝန်ထမ်းတစ်ဦး၏ ကာလ ထပ်နေသည် သို့မဟုတ် မရှင်းလင်းပါ။',
    'သိမ်းဆည်းစုစုပေါင်း မကိုက်ညီပါ။',
    'လရွေးပါ။',
  ],
  ta: [
    'ஊதிய ஒப்பீடு',
    'பதிவு மாதத்தைத் தேர்ந்தெடுக்கவும்',
    'ஒவ்வொரு பதிவு மாதத்திலும் அங்கீகரிக்கப்பட்ட அசல் ஊதியம் அல்லது சரிபார்க்கப்பட்ட திருத்தமுள்ள தனித்த பணியாளர்கள் எண்ணப்படுவர்; வரைவுகளும் ரத்துகளும் நீக்கப்படும். இது கட்டணமோ மொத்த ஊழியர் எண்ணிக்கையோ அல்ல.',
    'பணியாளர்கள்',
    'நிகர ஊதியம்',
    'முந்தைய மாத மாற்றம்',
    'ஏதேனும் மாதம் அசல் ஊதியம் இல்லாமல், எதிர்மறையாக அல்லது கிடைக்காமல் இருந்தால் அல்லது முந்தைய மதிப்பு பூஜ்ஜியம் என்றால் விகிதம் இல்லை',
    'வகைகள்',
    'ஊதியத்தைக் காண்க',
    'இந்த மாதத்தைத் தொகுக்க முடியாது:',
    'பழைய அல்லது திருத்த ஊதியம் உள்ளது.',
    'SGD அல்லாத நாணயம் உள்ளது.',
    'இந்த பதிவு மாதத்தில் அங்கீகரிக்கப்பட்ட திருத்தம் உள்ளது.',
    'சேமித்த கணக்கீடு அல்லது காலம் இல்லை.',
    'ஒரு பணியாளரின் காலங்கள் ஒன்றுடன் ஒன்று சேர்கின்றன அல்லது தெளிவில்லை.',
    'சேமித்த மொத்தங்கள் பொருந்தவில்லை.',
    'ஒரு மாதத்தைத் தேர்ந்தெடுக்கவும்.',
  ],
};
const formula: Record<string, string[]> = {
  en: [
    'Gross earnings',
    'Other deductions',
    'Historical advance deductions',
    'Net = earnings − other deductions − advance deductions',
  ],
  zh: [
    '收入合计',
    '其他扣款',
    '历史预支抵扣',
    '净工资 = 收入合计 − 其他扣款 − 预支抵扣',
  ],
  bn: [
    'মোট আয়',
    'অন্যান্য কর্তন',
    'ঐতিহাসিক অগ্রিম কর্তন',
    'নিট = আয় − অন্যান্য কর্তন − অগ্রিম কর্তন',
  ],
  ms: [
    'Jumlah pendapatan',
    'Potongan lain',
    'Potongan pendahuluan sejarah',
    'Bersih = pendapatan − potongan lain − potongan pendahuluan',
  ],
  th: [
    'รายได้รวม',
    'รายการหักอื่น',
    'ยอดหักเงินล่วงหน้าย้อนหลัง',
    'สุทธิ = รายได้ − รายการหักอื่น − เงินล่วงหน้า',
  ],
  hi: [
    'कुल आय',
    'अन्य कटौतियाँ',
    'ऐतिहासिक अग्रिम कटौती',
    'शुद्ध = आय − अन्य कटौतियाँ − अग्रिम कटौती',
  ],
  my: [
    'ဝင်ငွေစုစုပေါင်း',
    'အခြားနုတ်ငွေ',
    'ယခင်ကြိုတင်ငွေနုတ်ယူမှု',
    'အသားတင် = ဝင်ငွေ − အခြားနုတ်ငွေ − ကြိုတင်ငွေနုတ်ယူမှု',
  ],
  ta: [
    'மொத்த வருவாய்',
    'பிற கழிவுகள்',
    'வரலாற்று முன்பணக் கழிவு',
    'நிகரம் = வருவாய் − பிற கழிவுகள் − முன்பணக் கழிவு',
  ],
};
const availability: Record<string, string[]> = {
  en: [
    'Historical payroll coverage is unknown.',
    'No approved payrolls yet for this month.',
    'An approved leave correction has no assigned posting month.',
    'Leave-source comparison requires a single verified source without later events or unrelated payroll.',
  ],
  zh: [
    '历史工资的实际覆盖范围未知。',
    '该月尚无已批准工资。',
    '存在尚未指定记账月份的已批准补假工资更正。',
    '补假比较目前仅支持一个经核验的来源，且没有后续结算事件或其他工资混合。',
  ],
  bn: [
    'পুরোনো বেতনের প্রকৃত সময়সীমা অজানা।',
    'এই মাসে এখনো অনুমোদিত বেতন নেই।',
    'একটি অনুমোদিত ছুটি সংশোধনের পোস্টিং মাস নির্ধারিত নয়।',
    'ছুটি তুলনায় বর্তমানে একটি যাচাইকৃত উৎস এবং পরবর্তী ঘটনা বা অন্য বেতন ছাড়া প্রয়োজন।',
  ],
  ms: [
    'Tempoh sebenar gaji lama tidak diketahui.',
    'Tiada gaji yang diluluskan untuk bulan ini.',
    'Pembetulan cuti diluluskan belum mempunyai bulan catatan.',
    'Perbandingan cuti memerlukan satu sumber disahkan tanpa peristiwa susulan atau gaji lain.',
  ],
  th: [
    'ไม่ทราบช่วงเวลาจริงของเงินเดือนย้อนหลัง',
    'เดือนนี้ยังไม่มีเงินเดือนที่อนุมัติ',
    'การแก้ไขการลาที่อนุมัติยังไม่มีเดือนลงบัญชี',
    'การเปรียบเทียบการลาต้องมีแหล่งที่ตรวจสอบแล้วหนึ่งรายการ โดยไม่มีเหตุการณ์ภายหลังหรือเงินเดือนอื่น',
  ],
  hi: [
    'पुराने वेतन की वास्तविक अवधि अज्ञात है।',
    'इस माह अभी कोई स्वीकृत वेतन नहीं है।',
    'स्वीकृत छुट्टी सुधार के लिए लेखांकन माह निर्धारित नहीं है।',
    'छुट्टी तुलना के लिए एक सत्यापित स्रोत चाहिए, जिसमें बाद की घटना या अन्य वेतन न हो।',
  ],
  my: [
    'ယခင်လစာ၏ အမှန်တကယ်ကာလကို မသိရှိပါ။',
    'ဤလတွင် အတည်ပြုထားသော လစာ မရှိသေးပါ။',
    'အတည်ပြုခွင့်ပြင်ဆင်ချက်အတွက် စာရင်းသွင်းလ မသတ်မှတ်ရသေးပါ။',
    'ခွင့်နှိုင်းယှဉ်ရန် စစ်ဆေးထားသော ရင်းမြစ်တစ်ခုသာ လိုပြီး နောက်ဆက်တွဲဖြစ်ရပ် သို့မဟုတ် အခြားလစာ မပါရပါ။',
  ],
  ta: [
    'பழைய ஊதியத்தின் உண்மையான காலம் தெரியவில்லை.',
    'இந்த மாதத்திற்கு இன்னும் அங்கீகரிக்கப்பட்ட ஊதியம் இல்லை.',
    'அங்கீகரிக்கப்பட்ட விடுப்பு திருத்தத்திற்குப் பதிவு மாதம் ஒதுக்கப்படவில்லை.',
    'விடுப்பு ஒப்பீட்டிற்கு ஒரு சரிபார்க்கப்பட்ட மூலமும், பிந்தைய நிகழ்வுகளோ பிற ஊதியமோ இல்லாத நிலையும் தேவை.',
  ],
};
const adjustmentCopy: Record<string, string[]> = {
  en: [
    'View correction',
    'Includes a verified correction in its assigned posting month; values are wage changes, not payments.',
    'Correction-only month; no original payroll.',
  ],
  zh: [
    '查看更正',
    '按归属记账月计入已核验的工资更正；金额是工资变化，不是付款。',
    '该月仅有更正，没有原工资。',
  ],
  bn: [
    'সংশোধন দেখুন',
    'যাচাইকৃত বেতন সংশোধন নির্ধারিত পোস্টিং মাসে যোগ হয়; এটি বেতনের পরিবর্তন, পেমেন্ট নয়।',
    'এই মাসে শুধু সংশোধন আছে; মূল বেতন নেই।',
  ],
  ms: [
    'Lihat pembetulan',
    'Pembetulan gaji yang disahkan dimasukkan pada bulan catatannya; amaun ialah perubahan gaji, bukan bayaran.',
    'Bulan ini hanya mempunyai pembetulan; tiada gaji asal.',
  ],
  th: [
    'ดูการแก้ไข',
    'รวมการแก้ไขเงินเดือนที่ตรวจสอบแล้วในเดือนลงบัญชี เป็นการเปลี่ยนเงินเดือน ไม่ใช่การชำระเงิน',
    'เดือนนี้มีเฉพาะการแก้ไข ไม่มีเงินเดือนต้นฉบับ',
  ],
  hi: [
    'सुधार देखें',
    'सत्यापित वेतन सुधार उसके लेखांकन माह में शामिल है; यह वेतन परिवर्तन है, भुगतान नहीं।',
    'इस माह केवल सुधार है; मूल वेतन नहीं है।',
  ],
  my: [
    'ပြင်ဆင်ချက်ကြည့်ရန်',
    'စစ်ဆေးထားသော လစာပြင်ဆင်ချက်ကို သတ်မှတ်စာရင်းသွင်းလတွင် ထည့်ထားသည်။ ၎င်းသည် လစာပြောင်းလဲမှုဖြစ်ပြီး ပေးချေမှု မဟုတ်ပါ။',
    'ဤလတွင် ပြင်ဆင်ချက်သာရှိပြီး မူလလစာ မရှိပါ။',
  ],
  ta: [
    'திருத்தத்தைக் காண்க',
    'சரிபார்க்கப்பட்ட ஊதியத் திருத்தம் அதன் பதிவு மாதத்தில் சேர்க்கப்படும்; இது ஊதிய மாற்றம், கட்டணம் அல்ல.',
    'இந்த மாதத்தில் திருத்தம் மட்டுமே உள்ளது; அசல் ஊதியம் இல்லை.',
  ],
};
const issueIndex: Record<Issue, number> = {
  legacy_or_adjustment: 10,
  currency: 11,
  correction: 12,
  missing_snapshot: 13,
  unknown_range: 17,
  unassigned_source: 18,
  source_unsupported: 19,
  overlap: 14,
  invalid_totals: 15,
};
export function PayrollComparison({
  ctx,
  open,
}: {
  ctx: PayrollContext;
  open: (id: string) => void;
}) {
  const [month, setMonth] = useState(''),
    l = labels[getLocale()] ?? labels.en,
    f = formula[getLocale()] ?? formula.en,
    availableText = availability[getLocale()] ?? availability.en,
    adjustmentText = adjustmentCopy[getLocale()] ?? adjustmentCopy.en;
  const q = usePayrollQuery<Comparison>(
    ctx,
    'comparison',
    { scope: 'management', postingMonth: month },
    !!month
  );
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h2 className="text-lg font-semibold">{l[0]}</h2>
      <p className="text-muted-foreground text-sm">
        {l[2]} {adjustmentText[1]}
      </p>
      <label className="block text-sm">
        {l[1]}
        <input
          type="month"
          min="2000-02"
          max="2199-12"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="ml-2 rounded border p-2"
        />
      </label>
      {!month ? (
        <p>{l[16]}</p>
      ) : (
        <QueryBody query={q}>
          {(d) => (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                {[d.previous, d.current].map((period) => (
                  <article
                    key={period.postingMonth}
                    className="space-y-2 rounded border p-3"
                  >
                    <h3 className="font-medium">{period.postingMonth}</h3>
                    {period.state === 'unsupported' ? (
                      <p role="status">
                        {l[9]}{' '}
                        {period.reason === 'unknown_range'
                          ? availableText[0]
                          : period.reason === 'unassigned_source'
                            ? availableText[2]
                            : period.reason === 'source_unsupported'
                              ? availableText[3]
                              : period.reason
                                ? l[issueIndex[period.reason]]
                                : ''}
                      </p>
                    ) : period.state === 'empty' ? (
                      <p role="status">{availableText[1]}</p>
                    ) : (
                      <>
                        {period.basePayrollCount === 0 && (
                          <p className="text-muted-foreground text-sm">
                            {adjustmentText[2]}
                          </p>
                        )}
                        <p>
                          {l[3]}: {period.personCount}
                        </p>
                        <p>
                          {f[0]}: {money(period.grossCents!)}
                        </p>
                        <p>
                          {f[1]}: {money(period.otherDeductionsCents!)}
                        </p>
                        <p>
                          {f[2]}: {money(period.allocatedCents!)}
                        </p>
                        <p>
                          {l[4]}: {money(period.netCents!)}
                        </p>
                        <p className="text-muted-foreground text-sm">{f[3]}</p>
                        <h4>{l[7]}</h4>
                        {period.items.map((item) => (
                          <div
                            key={JSON.stringify([
                              item.type,
                              item.category,
                              item.label,
                              item.systemLabel,
                            ])}
                            className="space-y-1 border-t py-2"
                          >
                            <p>
                              {item.systemLabel === 'expense_claim'
                                ? claimPickerText('approvedClaim')
                                : systemPayrollLineKey({
                                      kind: 'calculated',
                                      category: item.category,
                                      label: item.label,
                                    })
                                  ? pt(
                                      systemPayrollLineKey({
                                        kind: 'calculated',
                                        category: item.category,
                                        label: item.label,
                                      })!
                                    )
                                  : item.label}{' '}
                              · {pt('lineType.' + item.type)} ·{' '}
                              {pt(item.category)}: {money(item.amountCents)}
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {item.payrollIds.map((id, i) => (
                                <Button
                                  key={id}
                                  size="sm"
                                  variant="outline"
                                  onClick={() => open(id)}
                                >
                                  {l[8]} {i + 1}
                                </Button>
                              ))}
                              {item.adjustmentIds.map((id, i) => (
                                <Link
                                  key={id}
                                  className={buttonVariants({
                                    variant: 'outline',
                                    size: 'sm',
                                  })}
                                  href={
                                    '/hr-payroll-adjustments?' +
                                    new URLSearchParams({
                                      companyId: ctx.companyId,
                                      id,
                                      scope: 'management',
                                    })
                                  }
                                >
                                  {adjustmentText[0]} {i + 1}
                                </Link>
                              ))}
                              {item.leaveSourceIds.map((id, i) => (
                                <Link
                                  key={id}
                                  className={buttonVariants({
                                    variant: 'outline',
                                    size: 'sm',
                                  })}
                                  href={
                                    '/hr-payroll-adjustments?' +
                                    new URLSearchParams({
                                      companyId: ctx.companyId,
                                      leaveSource: '1',
                                      leaveSourceId: id,
                                    })
                                  }
                                >
                                  {adjustmentText[0]} {i + 1}
                                </Link>
                              ))}
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </article>
                ))}
              </div>
              <p>
                {l[5]}:{' '}
                {d.changePercent === null
                  ? l[6]
                  : `${new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(d.changePercent)}%`}
              </p>
            </>
          )}
        </QueryBody>
      )}
    </section>
  );
}
