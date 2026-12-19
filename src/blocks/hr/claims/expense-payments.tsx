import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { toMinorUnits } from './money';

type Fact = {
  id: string;
  amountCents: number;
  currency: string;
  paidOn: string;
  method: string;
  reference: string;
  evidence: string;
  status: 'recorded' | 'void';
  version: number;
  voidReason: string | null;
};
type Claim = {
  id: string;
  version: number;
  status: string;
  amountCents: number;
  paidCents: number;
  allocatedCents: number;
  currency: string;
};
type Pending = {
  action: 'payment.expense.record' | 'payment.expense.void';
  input: Record<string, unknown>;
};
export const expensePaymentCopy = {
  en: {
    title: 'External payment records',
    description:
      'Records an already completed payment; does not transfer money or verify the bank.',
    amount: 'Amount',
    paymentDate: 'Payment date',
    method: 'Method',
    bankTransfer: 'Bank transfer',
    cash: 'Cash',
    other: 'Other',
    paymentReference: 'Payment reference',
    evidenceDescription: 'Evidence reference / description',
    reason: 'Reason',
    confirmPaid: 'I confirm payment already occurred outside this system',
    recordPayment: 'Record payment',
    correctEntry: 'Correct an erroneous record',
    confirmNoPayment: 'I confirm no payment occurred; this is not a refund',
    correctionReason: 'Correction reason',
    submitCorrection: 'Correct record',
    noRecords: 'No payment records',
    recorded: 'Recorded',
    corrected: 'Corrected',
    unknownResult:
      'Payment result unknown. Retry the exact operation before continuing.',
    retry: 'Retry same operation',
    invalid: 'Check required fields and try again.',
    loadError: 'Unable to load records',
    refresh: 'Refresh',
    remaining: 'Remaining',
    evidence: 'Evidence',
    reference: 'Reference',
    date: 'Date',
    unavailable: 'Payment is not available for this claim.',
  },
  zh: {
    title: '外部付款记录',
    description: '仅登记已在系统外完成的付款；不会转账或核验银行。',
    amount: '金额',
    paymentDate: '付款日期',
    method: '方式',
    bankTransfer: '银行转账',
    cash: '现金',
    other: '其他',
    paymentReference: '付款参考号',
    evidenceDescription: '凭证编号或说明',
    reason: '登记原因',
    confirmPaid: '我确认付款已在系统外发生',
    recordPayment: '登记付款',
    correctEntry: '纠正错误记录',
    confirmNoPayment: '我确认实际上没有付款；此操作不是退款',
    correctionReason: '纠正原因',
    submitCorrection: '纠正记录',
    noRecords: '暂无付款记录',
    recorded: '已登记',
    corrected: '已纠正',
    unknownResult: '付款操作结果未知，请先重试同一操作。',
    retry: '重试同一操作',
    invalid: '请检查必填信息后重试。',
    loadError: '无法加载付款记录',
    refresh: '刷新',
    remaining: '未分配余额',
    evidence: '凭证',
    reference: '参考号',
    date: '日期',
    unavailable: '此报销目前不可登记付款。',
  },
  bn: {
    title: 'বাহ্যিক পেমেন্ট রেকর্ড',
    description:
      'শুধু ইতিমধ্যে সম্পন্ন পেমেন্ট নথিভুক্ত হয়; টাকা পাঠানো বা ব্যাংক যাচাই হয় না।',
    amount: 'পরিমাণ',
    paymentDate: 'পেমেন্টের তারিখ',
    method: 'পদ্ধতি',
    bankTransfer: 'ব্যাংক ট্রান্সফার',
    cash: 'নগদ',
    other: 'অন্যান্য',
    paymentReference: 'পেমেন্ট রেফারেন্স',
    evidenceDescription: 'প্রমাণের রেফারেন্স বা বিবরণ',
    reason: 'কারণ',
    confirmPaid: 'আমি নিশ্চিত বাইরে পেমেন্ট হয়েছে',
    recordPayment: 'পেমেন্ট নথিভুক্ত করুন',
    correctEntry: 'ভুল রেকর্ড সংশোধন',
    confirmNoPayment: 'আমি নিশ্চিত পেমেন্ট হয়নি; এটি ফেরত নয়',
    correctionReason: 'সংশোধনের কারণ',
    submitCorrection: 'রেকর্ড সংশোধন',
    noRecords: 'কোনো পেমেন্ট রেকর্ড নেই',
    recorded: 'নথিভুক্ত',
    corrected: 'সংশোধিত',
    unknownResult:
      'ফলাফল অজানা। চালিয়ে যাওয়ার আগে একই কাজ পুনরায় চেষ্টা করুন।',
    retry: 'একই কাজ পুনরায় চেষ্টা',
    invalid: 'প্রয়োজনীয় তথ্য পরীক্ষা করুন।',
    loadError: 'রেকর্ড লোড করা যায়নি',
    refresh: 'রিফ্রেশ',
    remaining: 'অবশিষ্ট',
    evidence: 'প্রমাণ',
    reference: 'রেফারেন্স',
    date: 'তারিখ',
    unavailable: 'এই দাবিতে পেমেন্ট নথিভুক্ত করা যাবে না।',
  },
  ms: {
    title: 'Rekod bayaran luar',
    description:
      'Merekod bayaran yang telah dibuat; tidak memindahkan wang atau mengesahkan bank.',
    amount: 'Jumlah',
    paymentDate: 'Tarikh bayaran',
    method: 'Kaedah',
    bankTransfer: 'Pindahan bank',
    cash: 'Tunai',
    other: 'Lain-lain',
    paymentReference: 'Rujukan bayaran',
    evidenceDescription: 'Rujukan / keterangan bukti',
    reason: 'Sebab',
    confirmPaid: 'Saya mengesahkan bayaran telah dibuat di luar sistem',
    recordPayment: 'Rekod bayaran',
    correctEntry: 'Betulkan rekod yang salah',
    confirmNoPayment:
      'Saya mengesahkan bayaran tidak berlaku; ini bukan bayaran balik',
    correctionReason: 'Sebab pembetulan',
    submitCorrection: 'Betulkan rekod',
    noRecords: 'Tiada rekod bayaran',
    recorded: 'Direkod',
    corrected: 'Dibetulkan',
    unknownResult: 'Keputusan tidak diketahui. Cuba semula operasi yang sama.',
    retry: 'Cuba semula operasi sama',
    invalid: 'Semak maklumat yang diperlukan.',
    loadError: 'Rekod gagal dimuatkan',
    refresh: 'Muat semula',
    remaining: 'Baki',
    evidence: 'Bukti',
    reference: 'Rujukan',
    date: 'Tarikh',
    unavailable: 'Bayaran tidak tersedia untuk tuntutan ini.',
  },
  th: {
    title: 'บันทึกการจ่ายภายนอก',
    description:
      'บันทึกเฉพาะการจ่ายที่เกิดขึ้นแล้ว ไม่โอนเงินหรือยืนยันกับธนาคาร',
    amount: 'จำนวนเงิน',
    paymentDate: 'วันที่จ่าย',
    method: 'วิธี',
    bankTransfer: 'โอนธนาคาร',
    cash: 'เงินสด',
    other: 'อื่น ๆ',
    paymentReference: 'เลขอ้างอิงการจ่าย',
    evidenceDescription: 'เลขอ้างอิงหรือรายละเอียดหลักฐาน',
    reason: 'เหตุผล',
    confirmPaid: 'ยืนยันว่าจ่ายเงินนอกระบบแล้ว',
    recordPayment: 'บันทึกการจ่าย',
    correctEntry: 'แก้ไขรายการผิดพลาด',
    confirmNoPayment: 'ยืนยันว่าไม่มีการจ่ายเงินจริง นี่ไม่ใช่การคืนเงิน',
    correctionReason: 'เหตุผลในการแก้ไข',
    submitCorrection: 'แก้ไขรายการ',
    noRecords: 'ไม่มีรายการจ่าย',
    recorded: 'บันทึกแล้ว',
    corrected: 'แก้ไขแล้ว',
    unknownResult: 'ไม่ทราบผล กรุณาลองรายการเดิมอีกครั้ง',
    retry: 'ลองรายการเดิมอีกครั้ง',
    invalid: 'กรุณาตรวจสอบข้อมูลที่จำเป็น',
    loadError: 'โหลดรายการไม่ได้',
    refresh: 'รีเฟรช',
    remaining: 'ยอดคงเหลือ',
    evidence: 'หลักฐาน',
    reference: 'เลขอ้างอิง',
    date: 'วันที่',
    unavailable: 'ไม่สามารถบันทึกการจ่ายสำหรับคำขอนี้',
  },
  hi: {
    title: 'बाहरी भुगतान रिकॉर्ड',
    description:
      'केवल पहले से हुए भुगतान का रिकॉर्ड; पैसा भेजता या बैंक से पुष्टि नहीं करता।',
    amount: 'राशि',
    paymentDate: 'भुगतान तिथि',
    method: 'तरीका',
    bankTransfer: 'बैंक हस्तांतरण',
    cash: 'नकद',
    other: 'अन्य',
    paymentReference: 'भुगतान संदर्भ',
    evidenceDescription: 'प्रमाण संदर्भ या विवरण',
    reason: 'कारण',
    confirmPaid: 'मैं पुष्टि करता हूँ कि सिस्टम के बाहर भुगतान हो चुका है',
    recordPayment: 'भुगतान दर्ज करें',
    correctEntry: 'गलत रिकॉर्ड सुधारें',
    confirmNoPayment:
      'मैं पुष्टि करता हूँ कि भुगतान नहीं हुआ; यह धनवापसी नहीं है',
    correctionReason: 'सुधार का कारण',
    submitCorrection: 'रिकॉर्ड सुधारें',
    noRecords: 'कोई भुगतान रिकॉर्ड नहीं',
    recorded: 'दर्ज',
    corrected: 'सुधारा गया',
    unknownResult: 'परिणाम अज्ञात है। आगे बढ़ने से पहले वही कार्रवाई दोहराएँ।',
    retry: 'वही कार्रवाई दोहराएँ',
    invalid: 'आवश्यक जानकारी जाँचें।',
    loadError: 'रिकॉर्ड लोड नहीं हुए',
    refresh: 'रीफ़्रेश',
    remaining: 'शेष',
    evidence: 'प्रमाण',
    reference: 'संदर्भ',
    date: 'तिथि',
    unavailable: 'इस दावे का भुगतान दर्ज नहीं किया जा सकता।',
  },
  ta: {
    title: 'வெளிப்புறக் கட்டண பதிவுகள்',
    description:
      'ஏற்கனவே செலுத்தியதை மட்டும் பதிவு செய்யும்; பணம் அனுப்பாது அல்லது வங்கியைச் சரிபார்க்காது.',
    amount: 'தொகை',
    paymentDate: 'செலுத்திய தேதி',
    method: 'முறை',
    bankTransfer: 'வங்கி பரிமாற்றம்',
    cash: 'பணம்',
    other: 'மற்றவை',
    paymentReference: 'கட்டணக் குறிப்பு',
    evidenceDescription: 'ஆதாரக் குறிப்பு / விவரம்',
    reason: 'காரணம்',
    confirmPaid: 'அமைப்புக்கு வெளியே பணம் செலுத்தப்பட்டதை உறுதிப்படுத்துகிறேன்',
    recordPayment: 'கட்டணத்தைப் பதிவு செய்',
    correctEntry: 'தவறான பதிவைத் திருத்து',
    confirmNoPayment:
      'பணம் செலுத்தப்படவில்லை என உறுதிப்படுத்துகிறேன்; இது பணத்தைத் திருப்புதல் அல்ல',
    correctionReason: 'திருத்தக் காரணம்',
    submitCorrection: 'பதிவைத் திருத்து',
    noRecords: 'கட்டண பதிவுகள் இல்லை',
    recorded: 'பதிவு செய்யப்பட்டது',
    corrected: 'திருத்தப்பட்டது',
    unknownResult: 'முடிவு தெரியவில்லை. அதே செயலை மீண்டும் முயற்சிக்கவும்.',
    retry: 'அதே செயலை மீண்டும் முயற்சி',
    invalid: 'தேவையான தகவலைச் சரிபார்க்கவும்.',
    loadError: 'பதிவுகளை ஏற்ற முடியவில்லை',
    refresh: 'புதுப்பி',
    remaining: 'மீதம்',
    evidence: 'ஆதாரம்',
    reference: 'குறிப்பு',
    date: 'தேதி',
    unavailable: 'இந்த கோரிக்கைக்கு கட்டணத்தைப் பதிவு செய்ய முடியாது.',
  },
  my: {
    title: 'ပြင်ပပေးချေမှုမှတ်တမ်း',
    description:
      'ပြီးစီးပြီးသော ပေးချေမှုကိုသာ မှတ်တမ်းတင်သည်။ ငွေလွှဲခြင်း သို့မဟုတ် ဘဏ်အတည်ပြုခြင်း မပြုပါ။',
    amount: 'ငွေပမာဏ',
    paymentDate: 'ပေးချေသည့်ရက်',
    method: 'နည်းလမ်း',
    bankTransfer: 'ဘဏ်လွှဲ',
    cash: 'ငွေသား',
    other: 'အခြား',
    paymentReference: 'ပေးချေမှုရည်ညွှန်း',
    evidenceDescription: 'အထောက်အထားရည်ညွှန်း သို့မဟုတ် ဖော်ပြချက်',
    reason: 'အကြောင်းရင်း',
    confirmPaid: 'စနစ်ပြင်ပတွင် ပေးချေပြီးကြောင်း အတည်ပြုသည်',
    recordPayment: 'ပေးချေမှုမှတ်တမ်းတင်ရန်',
    correctEntry: 'မှားယွင်းသောမှတ်တမ်းပြင်ရန်',
    confirmNoPayment:
      'ပေးချေမှုမဖြစ်ခဲ့ကြောင်း အတည်ပြုသည်။ ဤလုပ်ဆောင်ချက်သည် ငွေပြန်အမ်းခြင်းမဟုတ်ပါ',
    correctionReason: 'ပြင်ဆင်ရသည့်အကြောင်းရင်း',
    submitCorrection: 'မှတ်တမ်းပြင်ရန်',
    noRecords: 'ပေးချေမှုမှတ်တမ်း မရှိပါ',
    recorded: 'မှတ်တမ်းတင်ပြီး',
    corrected: 'ပြင်ဆင်ပြီး',
    unknownResult: 'ရလဒ်မသိရပါ။ တူညီသောလုပ်ဆောင်ချက်ကို ထပ်ကြိုးစားပါ။',
    retry: 'တူညီသောလုပ်ဆောင်ချက်ကို ထပ်ကြိုးစားရန်',
    invalid: 'လိုအပ်သောအချက်အလက်များ စစ်ဆေးပါ။',
    loadError: 'မှတ်တမ်းများ မရယူနိုင်ပါ',
    refresh: 'ပြန်လည်တင်ရန်',
    remaining: 'ကျန်ငွေ',
    evidence: 'အထောက်အထား',
    reference: 'ရည်ညွှန်း',
    date: 'ရက်စွဲ',
    unavailable: 'ဤတောင်းဆိုမှုအတွက် ပေးချေမှု မမှတ်တမ်းတင်နိုင်ပါ။',
  },
};
export type ExpensePaymentTextKey = keyof typeof expensePaymentCopy.en;
export const expensePaymentText = (
  key: ExpensePaymentTextKey,
  locale: string = getLocale()
) =>
  (expensePaymentCopy[locale as keyof typeof expensePaymentCopy] ||
    expensePaymentCopy.en)[key];
const referenceUsed: Record<string, string> = {
  en: 'This payment reference has already been recorded.',
  zh: '此付款参考号已登记过。',
  bn: 'এই পেমেন্ট রেফারেন্স ইতিমধ্যে নথিভুক্ত হয়েছে।',
  ms: 'Rujukan bayaran ini telah direkodkan.',
  th: 'เลขอ้างอิงการจ่ายนี้ถูกบันทึกแล้ว',
  hi: 'यह भुगतान संदर्भ पहले ही दर्ज हो चुका है।',
  ta: 'இந்தக் கட்டணக் குறிப்பு ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது.',
  my: 'ဤပေးချေမှုရည်ညွှန်းကို မှတ်တမ်းတင်ပြီးဖြစ်သည်။',
};
const field = 'border-input bg-background w-full rounded-md border px-3 py-2';
function Label({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span>{title}</span>
      {children}
    </label>
  );
}
export function ClaimExpensePayments({
  companyId,
  userId,
  claim,
  onChanged,
  onLock,
}: {
  companyId: string;
  userId: string;
  claim: Claim;
  onChanged: () => void;
  onLock?: (locked: boolean) => void;
}) {
  const key = `claim-expense-pending:${userId}:${companyId}:${claim.id}`;
  const [pending, setPending] = useState<Pending | null>(null),
    [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      setPending(JSON.parse(sessionStorage.getItem(key) || 'null'));
    } catch {
      setError(true);
    }
    setReady(true);
  }, [key]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [duplicate, setDuplicate] = useState(false);
  const [amount, setAmount] = useState(''),
    [paidOn, setPaidOn] = useState(''),
    [method, setMethod] = useState('bank_transfer'),
    [reference, setReference] = useState(''),
    [evidence, setEvidence] = useState(''),
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false);
  const [correctId, setCorrectId] = useState(''),
    [correctReason, setCorrectReason] = useState(''),
    [noPayment, setNoPayment] = useState(false);
  const facts = useQuery({
    queryKey: ['claim-expense-facts', userId, companyId, claim.id],
    queryFn: ({ signal }) =>
      apiGet<Fact[]>(
        '/api/hr/claims?' +
          new URLSearchParams({
            companyId,
            view: 'expense-payments',
            id: claim.id,
          }),
        { signal }
      ),
    retry: false,
  });
  useEffect(() => {
    onLock?.(!ready || busy || !!pending);
    return () => onLock?.(false);
  }, [ready, busy, pending, onLock]);
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);
  async function execute(item: Pending, previouslyUncertain: boolean) {
    if (busy || !ready) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(item));
    } catch {
      setError(true);
      return;
    }
    setPending(item);
    setBusy(true);
    setError(false);
    setDuplicate(false);
    try {
      await apiPost('/api/hr/claims', {
        companyId,
        action: item.action,
        input: item.input,
      });
      sessionStorage.removeItem(key);
      setPending(null);
      setConfirmed(false);
      setNoPayment(false);
      setCorrectId('');
      setAmount('');
      setReference('');
      setEvidence('');
      setReason('');
      setCorrectReason('');
      await facts.refetch();
      onChanged();
    } catch (e) {
      const definite =
        e instanceof ApiError &&
        e.responseValidated &&
        !!e.httpStatus &&
        e.httpStatus >= 400 &&
        e.httpStatus < 500;
      if (definite && !previouslyUncertain) {
        sessionStorage.removeItem(key);
        setPending(null);
        setDuplicate(
          e instanceof ApiError && e.message === 'PAYMENT_REFERENCE_USED'
        );
        setError(true);
      }
    } finally {
      setBusy(false);
    }
  }
  function record() {
    const amountCents = toMinorUnits(amount, claim.currency);
    if (
      !amountCents ||
      !paidOn ||
      !reference.trim() ||
      !evidence.trim() ||
      !reason.trim() ||
      !confirmed
    ) {
      setError(true);
      return;
    }
    void execute(
      {
        action: 'payment.expense.record',
        input: {
          id: claim.id,
          version: claim.version,
          amountCents,
          paidOn,
          method,
          reference: reference.trim(),
          evidence: evidence.trim(),
          reason: reason.trim(),
          confirmedExternalPayment: true,
          operationKey: crypto.randomUUID(),
        },
      },
      false
    );
  }
  function correct(fact: Fact) {
    if (!correctReason.trim() || !noPayment) {
      setError(true);
      return;
    }
    void execute(
      {
        action: 'payment.expense.void',
        input: {
          id: claim.id,
          version: claim.version,
          paymentId: fact.id,
          paymentVersion: fact.version,
          reason: correctReason.trim(),
          confirmedNoPaymentOccurred: true,
          operationKey: crypto.randomUUID(),
        },
      },
      false
    );
  }
  const formatted = (n: number, c: string) => {
    const f = new Intl.NumberFormat(getLocale(), {
      style: 'currency',
      currency: c,
    });
    return f.format(n / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
  };
  const canRecord =
    ready &&
    facts.isSuccess &&
    !facts.isFetching &&
    ['approved', 'partially_paid'].includes(claim.status) &&
    claim.amountCents > claim.paidCents + claim.allocatedCents;
  return (
    <section
      className="space-y-4 rounded-xl border p-4"
      aria-label={expensePaymentText('title')}
    >
      <div>
        <h2 className="font-semibold">{expensePaymentText('title')}</h2>
        <p className="text-muted-foreground text-sm">
          {expensePaymentText('description')}
        </p>
      </div>
      {pending && (
        <div role="alert" className="space-y-2 rounded border p-3">
          <p>{expensePaymentText('unknownResult')}</p>
          <Button disabled={busy} onClick={() => void execute(pending, true)}>
            {expensePaymentText('retry')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert">
          {duplicate
            ? referenceUsed[getLocale()] || referenceUsed.en
            : expensePaymentText('invalid')}
        </p>
      )}
      {facts.error && (
        <div role="alert">
          {expensePaymentText('loadError')}{' '}
          <Button variant="outline" onClick={() => void facts.refetch()}>
            {expensePaymentText('refresh')}
          </Button>
        </div>
      )}
      {facts.data?.length === 0 && (
        <p className="text-muted-foreground text-sm">
          {expensePaymentText('noRecords')}
        </p>
      )}
      {!facts.isFetching &&
        !facts.error &&
        facts.data?.map((fact) => (
          <div
            key={fact.id}
            className="space-y-2 rounded-lg border p-3 text-sm"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <strong>{formatted(fact.amountCents, fact.currency)}</strong>
              <span>
                {fact.status === 'recorded'
                  ? expensePaymentText('recorded')
                  : expensePaymentText('corrected')}
              </span>
            </div>
            <p>
              {expensePaymentText('date')}: {fact.paidOn} ·{' '}
              {expensePaymentText('evidence')}: {fact.evidence}
            </p>
            <p>
              {expensePaymentText('method')}:{' '}
              {expensePaymentText(
                fact.method === 'bank_transfer'
                  ? 'bankTransfer'
                  : fact.method === 'cash'
                    ? 'cash'
                    : 'other'
              )}
            </p>
            <p>
              {expensePaymentText('reference')}: {fact.reference}
            </p>
            {fact.voidReason && (
              <p>
                {expensePaymentText('correctionReason')}: {fact.voidReason}
              </p>
            )}
            {fact.status === 'recorded' && !pending && (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setCorrectId(fact.id);
                    setCorrectReason('');
                    setNoPayment(false);
                  }}
                >
                  {expensePaymentText('correctEntry')}
                </Button>
                {correctId === fact.id && (
                  <div className="space-y-2">
                    <Label title={expensePaymentText('correctionReason')}>
                      <input
                        className={field}
                        value={correctReason}
                        onChange={(e) => setCorrectReason(e.target.value)}
                      />
                    </Label>
                    <label className="flex gap-2">
                      <input
                        type="checkbox"
                        checked={noPayment}
                        onChange={(e) => setNoPayment(e.target.checked)}
                      />
                      {expensePaymentText('confirmNoPayment')}
                    </label>
                    <Button disabled={busy} onClick={() => correct(fact)}>
                      {expensePaymentText('submitCorrection')}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
      {!ready || facts.isFetching || facts.error ? null : !canRecord ? (
        <p className="text-muted-foreground text-sm">
          {expensePaymentText('unavailable')}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <p className="sm:col-span-2">
            {expensePaymentText('remaining')}:{' '}
            {formatted(
              claim.amountCents - claim.paidCents - claim.allocatedCents,
              claim.currency
            )}
          </p>
          <Label title={expensePaymentText('amount')}>
            <input
              className={field}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Label>
          <Label title={expensePaymentText('paymentDate')}>
            <input
              className={field}
              type="date"
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
            />
          </Label>
          <Label title={expensePaymentText('method')}>
            <select
              className={field}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="bank_transfer">
                {expensePaymentText('bankTransfer')}
              </option>
              <option value="cash">{expensePaymentText('cash')}</option>
              <option value="other">{expensePaymentText('other')}</option>
            </select>
          </Label>
          <Label title={expensePaymentText('paymentReference')}>
            <input
              className={field}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </Label>
          <Label title={expensePaymentText('evidenceDescription')}>
            <input
              className={field}
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
            />
          </Label>
          <Label title={expensePaymentText('reason')}>
            <input
              className={field}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Label>
          <label className="flex gap-2 sm:col-span-2">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {expensePaymentText('confirmPaid')}
          </label>
          <Button disabled={busy || !!pending} onClick={record}>
            {expensePaymentText('recordPayment')}
          </Button>
        </div>
      )}
    </section>
  );
}
