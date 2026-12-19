import type { Receipt } from '@/modules/hr/claims/types';

const labels: Record<string, [string, string, string, string, string]> = {
  en: [
    'Exchange basis',
    'Equivalent amounts',
    'Converted amount',
    'Confirmed',
    'Not confirmed',
  ],
  zh: ['汇率依据', '等值金额', '折算金额', '已确认', '未确认'],
  bn: [
    'বিনিময়ের ভিত্তি',
    'সমমূল্যের পরিমাণ',
    'রূপান্তরিত পরিমাণ',
    'নিশ্চিত',
    'নিশ্চিত নয়',
  ],
  ms: [
    'Asas pertukaran',
    'Amaun yang setara',
    'Amaun ditukar',
    'Disahkan',
    'Belum disahkan',
  ],
  th: [
    'หลักฐานอัตราแลกเปลี่ยน',
    'จำนวนเงินที่มีมูลค่าเท่ากัน',
    'จำนวนเงินหลังแปลง',
    'ยืนยันแล้ว',
    'ยังไม่ยืนยัน',
  ],
  hi: [
    'विनिमय का आधार',
    'समान मूल्य की राशियाँ',
    'परिवर्तित राशि',
    'पुष्टि की गई',
    'पुष्टि नहीं हुई',
  ],
  my: [
    'ငွေလဲနှုန်းအခြေခံ',
    'တန်ဖိုးညီမျှသော ငွေပမာဏများ',
    'ပြောင်းလဲပြီးပမာဏ',
    'အတည်ပြုပြီး',
    'အတည်မပြုရသေး',
  ],
  ta: [
    'மாற்று விகித ஆதாரம்',
    'சம மதிப்புள்ள தொகைகள்',
    'மாற்றிய தொகை',
    'உறுதிப்படுத்தப்பட்டது',
    'உறுதிப்படுத்தப்படவில்லை',
  ],
};

/** The persisted ratio converts source minor units to target minor units. */
export function convertedMinorUnits(receipt: Receipt): number | null {
  const fx = receipt.fx;
  if (
    !fx ||
    !Number.isSafeInteger(receipt.originalCents) ||
    receipt.originalCents <= 0 ||
    !Number.isSafeInteger(fx.numerator) ||
    fx.numerator <= 0 ||
    !Number.isSafeInteger(fx.denominator) ||
    fx.denominator <= 0
  )
    return null;
  const denominator = BigInt(fx.denominator);
  const result =
    (BigInt(receipt.originalCents) * BigInt(fx.numerator) + denominator / 2n) /
    denominator;
  return result > 0n && result <= 1_000_000_000n ? Number(result) : null;
}

export function ClaimFxDetails({
  receipt,
  currency,
  locale,
  formatMoney,
}: {
  receipt: Receipt;
  currency: string;
  locale: string;
  formatMoney: (minor: number, currency: string) => string;
}) {
  const fx = receipt.fx;
  if (!fx) return null;
  const l = labels[locale] ?? labels.en;
  const converted = convertedMinorUnits(receipt);
  return (
    <div className="text-muted-foreground space-y-1 text-sm">
      <p>
        {l[0]}: {fx.reference} · {fx.confirmed ? l[3] : l[4]}
      </p>
      <p>
        {l[1]}: {formatMoney(fx.denominator, receipt.originalCurrency)} →{' '}
        {formatMoney(fx.numerator, currency)}
      </p>
      {fx.confirmed && converted !== null && (
        <p>
          {l[2]}: {formatMoney(converted, currency)}
        </p>
      )}
    </div>
  );
}
