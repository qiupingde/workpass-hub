import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { t } from './helpers';

const text: Record<string, string[]> = {
  en: [
    'Company family correction requests',
    'Load requests',
    'No pending requests',
    'Review',
    'Before',
    'Requested',
    'Employee reason',
    'Decision reason (visible to employee)',
    'Approve',
    'Reject',
    'Result uncertain; retry the same decision before leaving.',
    'Could not load or save. Refresh and review again.',
    'Previous',
    'Next',
    'Request is stale; approval is unavailable.',
    'Close',
    'Decision saved.',
  ],
  zh: [
    '公司家庭资料更正申请',
    '加载申请',
    '暂无待审核申请',
    '查看审核',
    '原资料',
    '申请更正为',
    '员工说明',
    '审核说明（员工可见）',
    '批准',
    '驳回',
    '审核结果尚未确认，请在离开前重试同一操作。',
    '读取或保存失败，请刷新后重新审核。',
    '上一页',
    '下一页',
    '原资料已变化，无法批准。',
    '关闭',
    '审核已保存。',
  ],
  bn: [
    'কোম্পানির পারিবারিক তথ্য সংশোধনের আবেদন',
    'আবেদন দেখুন',
    'কোনো অপেক্ষমাণ আবেদন নেই',
    'পর্যালোচনা',
    'আগের তথ্য',
    'প্রস্তাবিত তথ্য',
    'কর্মীর কারণ',
    'সিদ্ধান্তের কারণ (কর্মী দেখতে পারবেন)',
    'অনুমোদন',
    'প্রত্যাখ্যান',
    'ফলাফল অনিশ্চিত; যাওয়ার আগে একই সিদ্ধান্ত আবার পাঠান।',
    'লোড বা সংরক্ষণ করা যায়নি। রিফ্রেশ করে আবার দেখুন।',
    'আগের',
    'পরের',
    'মূল তথ্য বদলেছে; অনুমোদন করা যাবে না।',
    'বন্ধ',
    'সিদ্ধান্ত সংরক্ষিত।',
  ],
  ms: [
    'Permohonan pembetulan keluarga syarikat',
    'Muatkan permohonan',
    'Tiada permohonan menunggu',
    'Semak',
    'Sebelum',
    'Dicadangkan',
    'Sebab pekerja',
    'Sebab keputusan (dilihat pekerja)',
    'Luluskan',
    'Tolak',
    'Keputusan tidak pasti; cuba semula keputusan yang sama sebelum keluar.',
    'Gagal memuat atau menyimpan. Muat semula dan semak lagi.',
    'Sebelum',
    'Seterusnya',
    'Rekod asal berubah; kelulusan tidak tersedia.',
    'Tutup',
    'Keputusan disimpan.',
  ],
  th: [
    'คำขอแก้ไขข้อมูลครอบครัวของบริษัท',
    'โหลดคำขอ',
    'ไม่มีคำขอรอตรวจสอบ',
    'ตรวจสอบ',
    'ข้อมูลเดิม',
    'ข้อมูลที่ขอแก้ไข',
    'เหตุผลของพนักงาน',
    'เหตุผลการตัดสินใจ (พนักงานเห็นได้)',
    'อนุมัติ',
    'ปฏิเสธ',
    'ยังไม่ทราบผล โปรดลองส่งการตัดสินใจเดิมอีกครั้งก่อนออก',
    'โหลดหรือบันทึกไม่ได้ โปรดรีเฟรชและตรวจสอบใหม่',
    'ก่อนหน้า',
    'ถัดไป',
    'ข้อมูลเดิมเปลี่ยนแล้ว ไม่สามารถอนุมัติได้',
    'ปิด',
    'บันทึกการตัดสินใจแล้ว',
  ],
  hi: [
    'कंपनी के परिवार विवरण सुधार अनुरोध',
    'अनुरोध लोड करें',
    'कोई लंबित अनुरोध नहीं',
    'समीक्षा',
    'पहले',
    'प्रस्तावित',
    'कर्मचारी का कारण',
    'निर्णय का कारण (कर्मचारी देख सकेगा)',
    'मंजूर करें',
    'अस्वीकार करें',
    'परिणाम निश्चित नहीं है; जाने से पहले वही निर्णय फिर भेजें।',
    'लोड या सहेजना विफल। रीफ़्रेश करके फिर समीक्षा करें।',
    'पिछला',
    'अगला',
    'मूल विवरण बदल गया है; स्वीकृति उपलब्ध नहीं है।',
    'बंद करें',
    'निर्णय सहेजा गया।',
  ],
  my: [
    'ကုမ္ပဏီ၏ မိသားစုအချက်အလက် ပြင်ဆင်ရန်တောင်းဆိုချက်',
    'တောင်းဆိုချက်များ ဖွင့်ပါ',
    'စောင့်ဆိုင်းနေသော တောင်းဆိုချက်မရှိပါ',
    'စစ်ဆေးပါ',
    'မူလအချက်အလက်',
    'တောင်းဆိုထားသောအချက်အလက်',
    'ဝန်ထမ်းအကြောင်းပြချက်',
    'ဆုံးဖြတ်ချက်အကြောင်းပြချက် (ဝန်ထမ်းမြင်နိုင်သည်)',
    'အတည်ပြုပါ',
    'ငြင်းပယ်ပါ',
    'ရလဒ်မသေချာပါ။ မထွက်မီ ဆုံးဖြတ်ချက်တူကို ထပ်ပို့ပါ။',
    'ဖွင့်ရန် သို့မဟုတ် သိမ်းရန် မရပါ။ ပြန်ဖွင့်ပြီး စစ်ဆေးပါ။',
    'ရှေ့သို့',
    'နောက်သို့',
    'မူလအချက်အလက် ပြောင်းသွားသဖြင့် အတည်မပြုနိုင်ပါ။',
    'ပိတ်ပါ',
    'ဆုံးဖြတ်ချက် သိမ်းပြီးပါပြီ။',
  ],
  ta: [
    'நிறுவனக் குடும்ப விவரத் திருத்தக் கோரிக்கைகள்',
    'கோரிக்கைகளை ஏற்று',
    'நிலுவையில் கோரிக்கைகள் இல்லை',
    'மதிப்பாய்வு',
    'முந்தையது',
    'கோரியது',
    'பணியாளர் காரணம்',
    'முடிவின் காரணம் (பணியாளர் காணலாம்)',
    'ஒப்புதல்',
    'நிராகரி',
    'முடிவு உறுதியாகவில்லை; வெளியேறும் முன் அதே முடிவை மீண்டும் அனுப்பவும்.',
    'ஏற்றவோ சேமிக்கவோ முடியவில்லை. புதுப்பித்து மீண்டும் பார்க்கவும்.',
    'முந்தையது',
    'அடுத்தது',
    'மூல விவரம் மாறிவிட்டது; ஒப்புதல் வழங்க முடியாது.',
    'மூடு',
    'முடிவு சேமிக்கப்பட்டது.',
  ],
};
export const familyReviewText = (locale: string, index: number) =>
  (text[locale] ?? text.en)[index];
const l = (index: number) => familyReviewText(getLocale(), index);
const id = z.string().min(1).max(100);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + 'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  });
const fields = z
  .object({
    name: z.string().min(1).max(120),
    relation: z.enum(['spouse', 'child', 'parent', 'other']),
    birthDate: date.nullable(),
  })
  .strict();
const row = z
  .object({
    id,
    companyId: id,
    personId: id,
    memberId: id,
    status: z.literal('pending'),
    version: z.number().int().positive(),
    createdAt: z.number().int().nonnegative().safe(),
    decidedAt: z.null(),
  })
  .strict();
const cursor = z
  .object({ id, createdAt: z.number().int().nonnegative().safe() })
  .strict();
export const pageSchema = z
  .object({ items: z.array(row).max(20), nextCursor: cursor.nullable() })
  .strict();
export const detailSchema = z
  .object({
    id,
    companyId: id,
    personId: id,
    memberId: id,
    version: z.number().int().positive(),
    status: z.literal('pending'),
    createdAt: z.number().int().nonnegative().safe(),
    before: fields,
    proposed: fields,
    reason: z.string().min(1).max(500),
    stale: z.boolean(),
    review: z.null(),
    personName: z.string().min(1),
    snapshotFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
type Page = z.infer<typeof pageSchema>;
type Detail = z.infer<typeof detailSchema>;
type Cursor = z.infer<typeof cursor>;

/** A separate identity-keyed subtree clears sensitive data after session or tenant changes. */
export function FamilyCorrectionReviewCandidate({
  companyId,
  userId,
  onDecided,
}: {
  companyId: string;
  userId: string;
  onDecided: (personId: string) => void;
}) {
  const session = useSession();
  const sessionId =
    session.error || session.data?.user.id !== userId
      ? ''
      : (session.data?.session.id ?? '');
  return sessionId ? (
    <Review
      key={JSON.stringify([companyId, userId, sessionId])}
      companyId={companyId}
      onDecided={onDecided}
    />
  ) : null;
}

export function Review({
  companyId,
  onDecided,
}: {
  companyId: string;
  onDecided?: (personId: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [page, setPage] = useState<Page | null>(null),
    [stack, setStack] = useState<Array<Cursor | null>>([null]);
  const [detail, setDetail] = useState<Detail | null>(null),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [saved, setSaved] = useState(false);
  const pending = useRef<Record<string, unknown> | null>(null),
    lock = useRef(false);
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      (!uncertain && !(busy && pending.current))
    )
      return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, uncertain]);
  const url = (params: Record<string, string>) =>
    '/api/hr/family-correction-candidate?' +
    new URLSearchParams({ companyId, mode: 'review', ...params });
  const load = async (next: Cursor | null, history: Array<Cursor | null>) => {
    if (lock.current || pending.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setDetail(null);
    setPage(null);
    try {
      const data = pageSchema.parse(
        await apiGet(
          url({
            view: 'list',
            limit: '20',
            ...(next
              ? { cursorAt: String(next.createdAt), cursorId: next.id }
              : {}),
          })
        )
      );
      if (
        data.items.some((x) => x.companyId !== companyId) ||
        new Set(data.items.map((x) => x.id)).size !== data.items.length ||
        (data.nextCursor &&
          (data.items.at(-1)?.id !== data.nextCursor.id ||
            data.items.at(-1)?.createdAt !== data.nextCursor.createdAt))
      )
        throw new Error('Invalid response');
      setPage(data);
      setStack(history);
      setOpen(true);
      setSaved(false);
    } catch {
      setFailed(true);
      setOpen(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const read = async (item: Page['items'][number]) => {
    if (lock.current || pending.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setDetail(null);
    setReason('');
    try {
      const data = detailSchema.parse(
        await apiGet(url({ view: 'detail', id: item.id }))
      );
      if (
        data.companyId !== companyId ||
        data.id !== item.id ||
        data.personId !== item.personId ||
        data.memberId !== item.memberId ||
        data.version !== item.version
      )
        throw new Error('Invalid response');
      setDetail(data);
    } catch {
      setPage(null);
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const decide = async (decision: 'approve' | 'reject') => {
    if (
      lock.current ||
      !detail ||
      (!pending.current &&
        (!reason.trim() || (decision === 'approve' && detail.stale)))
    )
      return;
    const data = pending.current ?? {
      id: detail.id,
      version: detail.version,
      decision,
      reason: reason.trim(),
      snapshotFingerprint: detail.snapshotFingerprint,
      idempotencyKey: crypto.randomUUID(),
    };
    pending.current = data;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    let affectedPerson: string | undefined;
    try {
      const result = z
        .object({ id, version: z.number().int().positive() })
        .strict()
        .parse(
          await apiPost('/api/hr/family-correction-candidate', {
            companyId,
            action: 'decide',
            data,
          })
        );
      if (result.id !== detail.id || result.version !== detail.version + 1)
        throw new Error('Invalid response');
      pending.current = null;
      setUncertain(false);
      setDetail(null);
      setPage(null);
      setSaved(true);
      affectedPerson = detail.personId;
    } catch (e) {
      if (
        e instanceof ApiError &&
        (e.httpStatus === 401 || e.httpStatus === 403)
      ) {
        pending.current = null;
        setDetail(null);
        setPage(null);
        setReason('');
        setUncertain(false);
        setFailed(true);
      } else if (
        !uncertain &&
        e instanceof ApiError &&
        e.responseValidated &&
        !!e.httpStatus &&
        e.httpStatus >= 400 &&
        e.httpStatus < 500
      ) {
        pending.current = null;
        setDetail(null);
        setPage(null);
        setFailed(true);
      } else setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
    if (affectedPerson) onDecided?.(affectedPerson);
  };
  const viewFields = (value: z.infer<typeof fields>) => (
    <dl>
      <dt>{t('family.name')}</dt>
      <dd>{value.name}</dd>
      <dt>{t('family.relationship')}</dt>
      <dd>{t('family.' + value.relation)}</dd>
      <dt>{t('family.birthDate')}</dt>
      <dd>{value.birthDate ?? '—'}</dd>
    </dl>
  );
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <h3 className="font-semibold">{l(0)}</h3>
      {!open && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void load(null, [null])}
        >
          {l(1)}
        </Button>
      )}
      {saved && <p role="status">{l(16)}</p>}
      {failed && <p role="alert">{l(11)}</p>}
      {open && !detail && (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void load(stack.at(-1) ?? null, stack)}
          >
            {l(1)}
          </Button>
          {page &&
            (page.items.length ? (
              <ul>
                {page.items.map((item) => (
                  <li key={item.id} className="flex items-center gap-2">
                    <time>
                      {new Date(item.createdAt).toLocaleDateString(getLocale())}
                    </time>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void read(item)}
                    >
                      {l(3)} · {item.id.slice(0, 8)}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{l(2)}</p>
            ))}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy || stack.length === 1}
              onClick={() => {
                const prev = stack.slice(0, -1);
                void load(prev.at(-1) ?? null, prev);
              }}
            >
              {l(12)}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !page?.nextCursor}
              onClick={() => {
                if (page?.nextCursor)
                  void load(page.nextCursor, [...stack, page.nextCursor]);
              }}
            >
              {l(13)}
            </Button>
          </div>
        </>
      )}
      {detail && (
        <div className="space-y-3">
          <h4 className="font-medium">{detail.personName}</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <h5>{l(4)}</h5>
              {viewFields(detail.before)}
            </div>
            <div>
              <h5>{l(5)}</h5>
              {viewFields(detail.proposed)}
            </div>
          </div>
          <p>
            {l(6)}: {detail.reason}
          </p>
          {detail.stale && <p role="alert">{l(14)}</p>}
          <label className="block">
            {l(7)}
            <textarea
              className="w-full rounded border p-2"
              maxLength={500}
              value={reason}
              disabled={busy || uncertain}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {uncertain && <p role="alert">{l(10)}</p>}
          <div className="flex gap-2">
            {uncertain ? (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void decide('approve')}
              >
                {t('family.retry')}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  disabled={busy || !reason.trim() || detail.stale}
                  onClick={() => void decide('approve')}
                >
                  {l(8)}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !reason.trim()}
                  onClick={() => void decide('reject')}
                >
                  {l(9)}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setDetail(null);
                    setReason('');
                  }}
                >
                  {l(15)}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
