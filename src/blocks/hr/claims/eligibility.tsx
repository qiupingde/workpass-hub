import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { intlLocale } from '@/config/locale';
import { apiGet } from '@/lib/api-client';
import { displayNumberFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime';

type Limit = { mode: 'unset' | 'unlimited' | 'limited'; cents?: number };
const amount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const mode = z.enum(['unset', 'unlimited', 'limited']);
const eligibilitySchema = z.object({
  eligible: z.boolean(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  perClaim: z.object({ mode, cents: amount.optional() }),
  buckets: z
    .array(
      z.object({
        bucket: z.string(),
        mode,
        grantedCents: amount.nullable(),
        reservedCents: amount,
        spentCents: amount,
        availableCents: amount.nullable(),
      })
    )
    .length(2),
});
export function parseClaimEligibility(input: unknown, date: string) {
  const data = eligibilitySchema.parse(input);
  if (data.perClaim.mode === 'limited' && data.perClaim.cents === undefined)
    throw new Error('Incomplete claim limit');
  if (
    data.buckets[0].bucket !== date.slice(0, 7) ||
    data.buckets[1].bucket !== date.slice(0, 4)
  )
    throw new Error('Allowance period changed');
  for (const bucket of data.buckets) {
    if (bucket.mode === 'limited') {
      if (
        bucket.grantedCents === null ||
        bucket.availableCents === null ||
        bucket.availableCents !==
          Math.max(
            0,
            bucket.grantedCents - bucket.reservedCents - bucket.spentCents
          )
      )
        throw new Error('Incomplete allowance balance');
    } else if (bucket.grantedCents !== null || bucket.availableCents !== null)
      throw new Error('Invalid allowance limit');
  }
  return data;
}

const text: Record<string, string[]> = {
  en: [
    'Claim eligibility',
    'Select a category and date to check your allowance.',
    'Checking allowance…',
    'Could not load allowance.',
    'Retry',
    'Eligible on this date',
    'Not eligible on this date',
    'Per claim',
    'Monthly',
    'Yearly',
    'Limit',
    'Pending approval',
    'Approved',
    'Available',
    'Unlimited',
    'Not configured',
    'Allowance is indicative; final checks happen on submission.',
  ],
  zh: [
    '报销资格与额度',
    '选择类别和日期后查看额度。',
    '正在查询额度…',
    '无法读取额度。',
    '重试',
    '该日期符合资格',
    '该日期不符合资格',
    '每次上限',
    '本月',
    '本年',
    '上限',
    '待审批占用',
    '已批准',
    '可用',
    '不限额',
    '未设置',
    '额度仅供参考，提交时以服务端校验为准。',
  ],
  bn: [
    'দাবির যোগ্যতা',
    'সীমা দেখতে বিভাগ ও তারিখ বেছে নিন।',
    'সীমা পরীক্ষা করা হচ্ছে…',
    'সীমা লোড করা যায়নি।',
    'আবার চেষ্টা',
    'এই তারিখে যোগ্য',
    'এই তারিখে যোগ্য নন',
    'প্রতি দাবি',
    'মাসিক',
    'বার্ষিক',
    'সীমা',
    'অনুমোদনের অপেক্ষায়',
    'অনুমোদিত',
    'অবশিষ্ট',
    'সীমাহীন',
    'সেট করা নেই',
    'সীমা নির্দেশক; জমা দেওয়ার সময় চূড়ান্ত যাচাই হবে।',
  ],
  ms: [
    'Kelayakan tuntutan',
    'Pilih kategori dan tarikh untuk menyemak had.',
    'Menyemak had…',
    'Had tidak dapat dimuatkan.',
    'Cuba lagi',
    'Layak pada tarikh ini',
    'Tidak layak pada tarikh ini',
    'Setiap tuntutan',
    'Bulanan',
    'Tahunan',
    'Had',
    'Menunggu kelulusan',
    'Diluluskan',
    'Tersedia',
    'Tanpa had',
    'Belum ditetapkan',
    'Had adalah anggaran; semakan akhir dibuat semasa penghantaran.',
  ],
  th: [
    'สิทธิ์เบิกค่าใช้จ่าย',
    'เลือกประเภทและวันที่เพื่อตรวจสอบวงเงิน',
    'กำลังตรวจสอบวงเงิน…',
    'โหลดวงเงินไม่ได้',
    'ลองอีกครั้ง',
    'มีสิทธิ์ในวันที่เลือก',
    'ไม่มีสิทธิ์ในวันที่เลือก',
    'ต่อรายการ',
    'รายเดือน',
    'รายปี',
    'วงเงิน',
    'รออนุมัติ',
    'อนุมัติแล้ว',
    'คงเหลือ',
    'ไม่จำกัด',
    'ยังไม่ได้ตั้งค่า',
    'วงเงินเป็นข้อมูลเบื้องต้น ระบบจะตรวจสอบอีกครั้งเมื่อส่ง',
  ],
  hi: [
    'दावे की पात्रता',
    'सीमा देखने के लिए श्रेणी और तारीख चुनें।',
    'सीमा जाँची जा रही है…',
    'सीमा लोड नहीं हो सकी।',
    'पुनः प्रयास',
    'इस तारीख को पात्र',
    'इस तारीख को पात्र नहीं',
    'प्रति दावा',
    'मासिक',
    'वार्षिक',
    'सीमा',
    'अनुमोदन लंबित',
    'अनुमोदित',
    'उपलब्ध',
    'असीमित',
    'निर्धारित नहीं',
    'यह सीमा सांकेतिक है; जमा करने पर अंतिम जाँच होगी।',
  ],
  my: [
    'တောင်းဆိုခွင့်နှင့် ပမာဏ',
    'ပမာဏကြည့်ရန် အမျိုးအစားနှင့် ရက်စွဲရွေးပါ။',
    'ပမာဏစစ်ဆေးနေသည်…',
    'ပမာဏကို မဖတ်နိုင်ပါ။',
    'ထပ်ကြိုးစားရန်',
    'ဤရက်တွင် အကျုံးဝင်သည်',
    'ဤရက်တွင် အကျုံးမဝင်ပါ',
    'တစ်ကြိမ်လျှင်',
    'လစဉ်',
    'နှစ်စဉ်',
    'ကန့်သတ်ချက်',
    'ခွင့်ပြုရန် စောင့်ဆိုင်းနေသည်',
    'ခွင့်ပြုပြီး',
    'ကျန်ရှိ',
    'အကန့်အသတ်မရှိ',
    'မသတ်မှတ်ရသေး',
    'ပမာဏသည် အညွှန်းသာဖြစ်ပြီး တင်သွင်းချိန်တွင် ထပ်စစ်မည်။',
  ],
  ta: [
    'கோரிக்கை தகுதி',
    'வரம்பைக் காண வகையையும் தேதியையும் தேர்ந்தெடுக்கவும்.',
    'வரம்பு சரிபார்க்கப்படுகிறது…',
    'வரம்பை ஏற்ற முடியவில்லை.',
    'மீண்டும் முயற்சிக்கவும்',
    'இந்தத் தேதியில் தகுதி உண்டு',
    'இந்தத் தேதியில் தகுதி இல்லை',
    'ஒவ்வொரு கோரிக்கைக்கும்',
    'மாதாந்திரம்',
    'ஆண்டுதோறும்',
    'வரம்பு',
    'ஒப்புதலுக்குக் காத்திருப்பவை',
    'ஒப்புதல் பெற்றவை',
    'கிடைக்கும் தொகை',
    'வரம்பற்றது',
    'அமைக்கப்படவில்லை',
    'இது தோராயமான வரம்பு; சமர்ப்பிக்கும்போது இறுதிச் சரிபார்ப்பு நடைபெறும்.',
  ],
};
export const eligibilityText = (locale: string, index: number) =>
  (text[locale] ?? text.en)[index];

export function formatEligibilityMoney(
  locale: string,
  currency: string,
  cents: number
) {
  const formatter = displayNumberFormat(intlLocale(locale), {
    style: 'currency',
    currency,
  });
  return formatter.format(
    cents / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2)
  );
}

export function ClaimEligibility({
  companyId,
  userId,
  sessionId,
  personId,
  category,
  date,
  revision,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  personId: string;
  category: string;
  date: string;
  revision: number;
}) {
  const locale = getLocale();
  const t = (i: number) => eligibilityText(locale, i);
  const enabled = !!category && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const result = useQuery({
    queryKey: [
      'claim-eligibility',
      userId,
      sessionId,
      companyId,
      personId,
      category,
      date,
      locale,
      revision,
    ],
    queryFn: async ({ signal }) =>
      parseClaimEligibility(
        await apiGet<unknown>(
          '/api/hr/claims?' +
            new URLSearchParams({
              companyId,
              view: 'eligibility',
              personId,
              category,
              occurredOn: date,
              locale,
            }),
          { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }
        ),
        date
      ),
    enabled,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  let data: ReturnType<typeof parseClaimEligibility> | undefined;
  let invalidCachedData = false;
  if (result.data !== undefined) {
    try {
      data = parseClaimEligibility(result.data, date);
    } catch {
      invalidCachedData = true;
    }
  }
  const format = (cents: number) =>
    formatEligibilityMoney(locale, data!.currency, cents);
  const limit = (mode: Limit['mode'], cents: number | null | undefined) =>
    mode === 'unlimited'
      ? t(14)
      : mode === 'unset' || cents == null
        ? t(15)
        : format(cents);
  return (
    <section
      className="bg-muted/20 space-y-3 rounded-lg border p-4"
      aria-label={t(0)}
    >
      <h3 className="font-semibold">{t(0)}</h3>
      {!enabled ? (
        <p>{t(1)}</p>
      ) : result.isPending ? (
        <p role="status">{t(2)}</p>
      ) : result.isError || invalidCachedData ? (
        <div role="alert">
          <span>{t(3)} </span>
          <button
            type="button"
            className="underline"
            onClick={() => void result.refetch()}
          >
            {t(4)}
          </button>
        </div>
      ) : (
        data && (
          <>
            <p>{data.eligible ? t(5) : t(6)}</p>
            <p>
              {t(7)}:{' '}
              <strong>{limit(data.perClaim.mode, data.perClaim.cents)}</strong>
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              {data.buckets.map((bucket, i) => (
                <div
                  key={bucket.bucket}
                  className="bg-background rounded-md border p-3"
                >
                  <p className="font-medium">
                    {i === 0 ? t(8) : t(9)} · {bucket.bucket}
                  </p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt>{t(10)}</dt>
                    <dd>{limit(bucket.mode, bucket.grantedCents)}</dd>
                    <dt>{t(11)}</dt>
                    <dd>{format(bucket.reservedCents)}</dd>
                    <dt>{t(12)}</dt>
                    <dd>{format(bucket.spentCents)}</dd>
                    <dt>{t(13)}</dt>
                    <dd>{limit(bucket.mode, bucket.availableCents)}</dd>
                  </dl>
                </div>
              ))}
            </div>
            <p className="text-muted-foreground text-sm">{t(16)}</p>
          </>
        )
      )}
    </section>
  );
}
