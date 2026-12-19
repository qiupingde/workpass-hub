import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { intlLocale } from '@/config/locale';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { displayDateString } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import {
  familyRecoveryText,
  type FamilyRecoveryController,
} from './family-recovery-candidate';

const copy: Record<string, string[]> = {
  en: [
    'My correction requests',
    'Pending',
    'Completed',
    'Load requests',
    'No requests on this page.',
    'View',
    'Approved',
    'Rejected',
    'Cancelled',
    'Requested',
    'Review result',
    'Reason to withdraw',
    'Withdraw request',
    'Keep request',
    'Result uncertain. Retry the same withdrawal before leaving.',
    'Could not load or save; refresh and try again.',
    'Previous',
    'Next',
    'Request withdrawn.',
    'Close',
    'Original',
    'Your reason',
  ],
  zh: [
    '我的更正申请',
    '待审核',
    '已处理',
    '加载申请',
    '本页没有申请。',
    '查看',
    '已批准',
    '已驳回',
    '已撤回',
    '申请内容',
    '审核结果',
    '撤回原因',
    '确认撤回',
    '保留申请',
    '结果尚未确认，请离开前重试同一次撤回。',
    '读取或保存失败，请刷新后重试。',
    '上一页',
    '下一页',
    '申请已撤回。',
    '关闭',
    '原资料',
    '申请原因',
  ],
  bn: [
    'আমার সংশোধনের আবেদন',
    'অপেক্ষমাণ',
    'সম্পন্ন',
    'আবেদন দেখুন',
    'এই পৃষ্ঠায় আবেদন নেই।',
    'দেখুন',
    'অনুমোদিত',
    'প্রত্যাখ্যাত',
    'প্রত্যাহৃত',
    'আবেদনের তথ্য',
    'পর্যালোচনার ফল',
    'প্রত্যাহারের কারণ',
    'আবেদন প্রত্যাহার',
    'আবেদন রাখুন',
    'ফল নিশ্চিত নয়। যাওয়ার আগে একই প্রত্যাহার আবার পাঠান।',
    'লোড বা সংরক্ষণ হয়নি; রিফ্রেশ করে আবার চেষ্টা করুন।',
    'আগের',
    'পরের',
    'আবেদন প্রত্যাহৃত।',
    'বন্ধ',
    'আগের তথ্য',
    'আপনার কারণ',
  ],
  ms: [
    'Permohonan pembetulan saya',
    'Menunggu',
    'Selesai',
    'Muatkan permohonan',
    'Tiada permohonan pada halaman ini.',
    'Lihat',
    'Diluluskan',
    'Ditolak',
    'Ditarik balik',
    'Maklumat dimohon',
    'Hasil semakan',
    'Sebab tarik balik',
    'Tarik balik permohonan',
    'Kekalkan permohonan',
    'Keputusan belum pasti. Cuba semula penarikan yang sama sebelum keluar.',
    'Gagal memuat atau menyimpan; muat semula dan cuba lagi.',
    'Sebelum',
    'Seterusnya',
    'Permohonan ditarik balik.',
    'Tutup',
    'Maklumat asal',
    'Sebab anda',
  ],
  th: [
    'คำขอแก้ไขของฉัน',
    'รอตรวจสอบ',
    'ดำเนินการแล้ว',
    'โหลดคำขอ',
    'ไม่มีคำขอในหน้านี้',
    'ดู',
    'อนุมัติแล้ว',
    'ปฏิเสธแล้ว',
    'ถอนแล้ว',
    'ข้อมูลที่ขอ',
    'ผลการตรวจสอบ',
    'เหตุผลในการถอน',
    'ถอนคำขอ',
    'เก็บคำขอไว้',
    'ยังไม่ทราบผล โปรดลองถอนคำขอเดิมอีกครั้งก่อนออก',
    'โหลดหรือบันทึกไม่ได้ โปรดรีเฟรชแล้วลองอีกครั้ง',
    'ก่อนหน้า',
    'ถัดไป',
    'ถอนคำขอแล้ว',
    'ปิด',
    'ข้อมูลเดิม',
    'เหตุผลของคุณ',
  ],
  hi: [
    'मेरे सुधार अनुरोध',
    'लंबित',
    'पूर्ण',
    'अनुरोध लोड करें',
    'इस पृष्ठ पर कोई अनुरोध नहीं।',
    'देखें',
    'मंजूर',
    'अस्वीकृत',
    'वापस लिया गया',
    'अनुरोधित विवरण',
    'समीक्षा परिणाम',
    'वापस लेने का कारण',
    'अनुरोध वापस लें',
    'अनुरोध रखें',
    'परिणाम निश्चित नहीं है। जाने से पहले वही अनुरोध फिर भेजें।',
    'लोड या सहेजना विफल; रीफ़्रेश करके फिर प्रयास करें।',
    'पिछला',
    'अगला',
    'अनुरोध वापस लिया गया।',
    'बंद करें',
    'मूल विवरण',
    'आपका कारण',
  ],
  my: [
    'ကျွန်ုပ်၏ ပြင်ဆင်ရန်တောင်းဆိုချက်များ',
    'စောင့်ဆိုင်းနေသည်',
    'ပြီးစီးသည်',
    'တောင်းဆိုချက်များဖွင့်ပါ',
    'ဤစာမျက်နှာတွင် တောင်းဆိုချက်မရှိပါ။',
    'ကြည့်ပါ',
    'အတည်ပြုပြီး',
    'ငြင်းပယ်ပြီး',
    'ပြန်ရုပ်သိမ်းပြီး',
    'တောင်းဆိုထားသောအချက်အလက်',
    'စစ်ဆေးမှုရလဒ်',
    'ပြန်ရုပ်သိမ်းရသည့်အကြောင်းရင်း',
    'တောင်းဆိုချက်ပြန်ရုပ်သိမ်းပါ',
    'တောင်းဆိုချက်ဆက်ထားပါ',
    'ရလဒ်မသေချာပါ။ မထွက်မီ တူညီသောတောင်းဆိုချက်ကို ထပ်ပို့ပါ။',
    'ဖွင့်ရန် သို့မဟုတ် သိမ်းရန် မရပါ။ ပြန်ကြိုးစားပါ။',
    'ရှေ့သို့',
    'နောက်သို့',
    'တောင်းဆိုချက် ပြန်ရုပ်သိမ်းပြီးပါပြီ။',
    'ပိတ်ပါ',
    'မူလအချက်အလက်',
    'သင့်အကြောင်းပြချက်',
  ],
  ta: [
    'எனது திருத்தக் கோரிக்கைகள்',
    'நிலுவையில்',
    'முடிந்தவை',
    'கோரிக்கைகளை ஏற்று',
    'இந்தப் பக்கத்தில் கோரிக்கைகள் இல்லை.',
    'காண்க',
    'ஒப்புதல்',
    'நிராகரிக்கப்பட்டது',
    'திரும்பப் பெறப்பட்டது',
    'கோரிய விவரம்',
    'மதிப்பாய்வு முடிவு',
    'திரும்பப் பெறுவதற்கான காரணம்',
    'கோரிக்கையைத் திரும்பப் பெறு',
    'கோரிக்கையை வைத்திரு',
    'முடிவு உறுதியாகவில்லை. வெளியேறும் முன் அதே கோரிக்கையை மீண்டும் அனுப்பவும்.',
    'ஏற்றவோ சேமிக்கவோ முடியவில்லை; புதுப்பித்து மீண்டும் முயற்சிக்கவும்.',
    'முந்தையது',
    'அடுத்தது',
    'கோரிக்கை திரும்பப் பெறப்பட்டது.',
    'மூடு',
    'முந்தைய விவரம்',
    'உங்கள் காரணம்',
  ],
};
const withdrawAction: Record<string, string> = {
  en: 'Withdraw request',
  zh: '撤回申请',
  bn: 'আবেদন প্রত্যাহার করুন',
  ms: 'Tarik balik permohonan',
  th: 'ถอนคำขอ',
  hi: 'अनुरोध वापस लें',
  my: 'တောင်းဆိုချက် ပြန်ရုပ်သိမ်းပါ',
  ta: 'கோரிக்கையைத் திரும்பப் பெறு',
};
export const familyHistoryText = (locale: string, n: number) =>
  n === 22
    ? (withdrawAction[locale] ?? withdrawAction.en)
    : (copy[locale] ?? copy.en)[n];
const l = (n: number) => familyHistoryText(getLocale(), n);
const id = z.string().min(1).max(100);
const day = z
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
    birthDate: day.nullable(),
  })
  .strict();
const status = z.enum(['pending', 'approved', 'rejected', 'cancelled']);
const cursorSchema = z
  .object({ id, createdAt: z.number().int().nonnegative().safe() })
  .strict();
const rowSchema = z
  .object({
    id,
    companyId: id,
    personId: id,
    memberId: id,
    status,
    version: z.number().int().positive(),
    createdAt: z.number().int().nonnegative().safe(),
    decidedAt: z.number().int().nonnegative().safe().nullable(),
  })
  .strict();
export const familyHistoryPageSchema = z
  .object({
    items: z.array(rowSchema).max(20),
    nextCursor: cursorSchema.nullable(),
  })
  .strict();
const review = z
  .object({
    decision: z.enum(['approve', 'reject', 'cancel']),
    reason: z.string().min(1).max(500),
    reviewerId: id,
    decidedAt: z.number().int().nonnegative().safe(),
  })
  .strict();
export const familyHistoryDetailSchema = z
  .object({
    id,
    companyId: id,
    personId: id,
    memberId: id,
    status,
    version: z.number().int().positive(),
    createdAt: z.number().int().nonnegative().safe(),
    before: fields,
    proposed: fields,
    reason: z.string().min(1).max(500),
    stale: z.boolean().nullable(),
    review: review.nullable(),
  })
  .strict()
  .refine((v) =>
    v.status === 'pending'
      ? v.review === null && v.stale !== null
      : v.stale === null &&
        v.review?.decision ===
          (
            {
              approved: 'approve',
              rejected: 'reject',
              cancelled: 'cancel',
            } as Record<string, string>
          )[v.status]
  );
type Cursor = z.infer<typeof cursorSchema>;
type Page = z.infer<typeof familyHistoryPageSchema>;
type Detail = z.infer<typeof familyHistoryDetailSchema>;

/** Parent keys this panel by user, session, company and employee. */
export function FamilyCorrectionHistoryCandidate({
  companyId,
  personId,
  disabled,
  onLockedChange,
  onAccessDenied,
  onWithdrawn,
  writeDisabled = false,
  recovery,
}: {
  companyId: string;
  personId: string;
  disabled: boolean;
  onLockedChange: (locked: boolean) => void;
  onAccessDenied: () => void;
  onWithdrawn: (memberId: string) => void;
  writeDisabled?: boolean;
  recovery?: FamilyRecoveryController;
}) {
  const [open, setOpen] = useState(false),
    [mode, setMode] = useState<'pending' | 'closed'>('pending'),
    [page, setPage] = useState<Page | null>(null),
    [stack, setStack] = useState<Array<Cursor | null>>([null]);
  const [detail, setDetail] = useState<Detail | null>(null),
    [reason, setReason] = useState(''),
    [withdrawing, setWithdrawing] = useState(false),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [storageError, setStorageError] = useState(false),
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
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, uncertain]);
  const url = (q: Record<string, string>) =>
    '/api/hr/family-correction-candidate?' +
    new URLSearchParams({ companyId, mode: 'self', ...q });
  const denied = (e: unknown) => {
    if (
      e instanceof ApiError &&
      (e.httpStatus === 401 || e.httpStatus === 403)
    ) {
      pending.current = null;
      setPage(null);
      setDetail(null);
      setReason('');
      setUncertain(false);
      setWithdrawing(false);
      onLockedChange(false);
      onAccessDenied();
      return true;
    }
    return false;
  };
  const load = async (
    kind: 'pending' | 'closed',
    next: Cursor | null,
    history: Array<Cursor | null>
  ) => {
    if (disabled || lock.current || pending.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setStorageError(false);
    setPage(null);
    setDetail(null);
    setSaved(false);
    try {
      const result = familyHistoryPageSchema.parse(
        await apiGet(
          url({
            view: 'list',
            status: kind,
            limit: '20',
            ...(next
              ? { cursorAt: String(next.createdAt), cursorId: next.id }
              : {}),
          })
        )
      );
      if (
        result.items.some(
          (x) =>
            x.companyId !== companyId ||
            x.personId !== personId ||
            (kind === 'pending'
              ? x.status !== 'pending'
              : x.status === 'pending')
        ) ||
        new Set(result.items.map((x) => x.id)).size !== result.items.length ||
        (result.nextCursor &&
          (result.items.at(-1)?.id !== result.nextCursor.id ||
            result.items.at(-1)?.createdAt !== result.nextCursor.createdAt))
      )
        throw new Error('Invalid response');
      setPage(result);
      setMode(kind);
      setStack(history);
      setOpen(true);
    } catch (e) {
      if (!denied(e)) {
        setFailed(true);
        setOpen(true);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const read = async (item: Page['items'][number]) => {
    if (disabled || lock.current || pending.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setStorageError(false);
    setDetail(null);
    try {
      const data = familyHistoryDetailSchema.parse(
        await apiGet(url({ view: 'detail', id: item.id }))
      );
      if (
        data.companyId !== companyId ||
        data.personId !== personId ||
        data.id !== item.id ||
        data.memberId !== item.memberId ||
        data.version !== item.version ||
        data.status !== item.status
      )
        throw new Error('Invalid response');
      setDetail(data);
    } catch (e) {
      setPage(null);
      if (!denied(e)) setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (
      disabled ||
      writeDisabled ||
      lock.current ||
      !detail ||
      (!pending.current && (!reason.trim() || detail.status !== 'pending'))
    )
      return;
    const data = pending.current ?? {
      id: detail.id,
      version: detail.version,
      decision: 'cancel',
      reason: reason.trim(),
      idempotencyKey: crypto.randomUUID(),
    };
    pending.current = data;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setStorageError(false);
    onLockedChange(true);
    let withdrawnMember: string | undefined;
    const token = {
      operation: 'cancel' as const,
      requestKey: String(data.idempotencyKey),
    };
    try {
      recovery?.remember(token);
    } catch {
      pending.current = null;
      lock.current = false;
      setBusy(false);
      setFailed(true);
      setStorageError(true);
      return;
    }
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
      try {
        recovery?.forget(token);
      } catch {
        /* Retain the reminder for later verification. */
      }
      pending.current = null;
      setUncertain(false);
      setWithdrawing(false);
      setDetail(null);
      setPage(null);
      setReason('');
      setSaved(true);
      onLockedChange(false);
      withdrawnMember = detail.memberId;
    } catch (e) {
      if (!denied(e)) {
        const definite =
          !uncertain &&
          e instanceof ApiError &&
          e.responseValidated &&
          !!e.httpStatus &&
          e.httpStatus >= 400 &&
          e.httpStatus < 500;
        if (definite) {
          try {
            recovery?.forget(token);
          } catch {
            /* Retain the reminder for later verification. */
          }
          pending.current = null;
          setPage(null);
          setDetail(null);
          setWithdrawing(false);
          setReason('');
          setFailed(true);
          onLockedChange(false);
        } else setUncertain(true);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
    if (withdrawnMember) onWithdrawn(withdrawnMember);
  };
  const statusLabel = (s: Page['items'][number]['status']) =>
    l(({ pending: 1, approved: 6, rejected: 7, cancelled: 8 } as const)[s]);
  const viewFields = (v: z.infer<typeof fields>) => (
    <dl>
      <dt>{t('family.name')}</dt>
      <dd>{v.name}</dd>
      <dt>{t('family.relationship')}</dt>
      <dd>{t('family.' + v.relation)}</dd>
      <dt>{t('family.birthDate')}</dt>
      <dd>
        {v.birthDate
          ? displayDateString(
              new Date(v.birthDate + 'T00:00:00Z'),
              intlLocale(getLocale()),
              { timeZone: 'UTC', dateStyle: 'medium' }
            )
          : '—'}
      </dd>
    </dl>
  );
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <h3 className="font-semibold">{l(0)}</h3>
      {!open && (
        <Button
          type="button"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => void load('pending', null, [null])}
        >
          {l(3)}
        </Button>
      )}
      {failed && (
        <p role="alert">
          {storageError ? familyRecoveryText(getLocale(), 8) : l(15)}
        </p>
      )}
      {saved && <p role="status">{l(18)}</p>}
      {open && !detail && (
        <>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled || busy}
              onClick={() => void load('pending', null, [null])}
            >
              {l(1)}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || busy}
              onClick={() => void load('closed', null, [null])}
            >
              {l(2)}
            </Button>
          </div>
          {page &&
            (page.items.length ? (
              <ul>
                {page.items.map((item) => (
                  <li key={item.id} className="flex items-center gap-2">
                    <span>{statusLabel(item.status)}</span>
                    <time>
                      {displayDateString(
                        new Date(item.createdAt),
                        intlLocale(getLocale()),
                        { dateStyle: 'medium' }
                      )}
                    </time>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled || busy}
                      onClick={() => void read(item)}
                    >
                      {l(5)} · {item.id.slice(0, 8)}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{l(4)}</p>
            ))}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={disabled || busy || stack.length === 1}
              onClick={() => {
                const prev = stack.slice(0, -1);
                void load(mode, prev.at(-1) ?? null, prev);
              }}
            >
              {l(16)}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || busy || !page?.nextCursor}
              onClick={() => {
                if (page?.nextCursor)
                  void load(mode, page.nextCursor, [...stack, page.nextCursor]);
              }}
            >
              {l(17)}
            </Button>
          </div>
        </>
      )}
      {detail && (
        <div className="space-y-3">
          <p>{statusLabel(detail.status)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <h4>{l(20)}</h4>
              {viewFields(detail.before)}
            </div>
            <div>
              <h4>{l(9)}</h4>
              {viewFields(detail.proposed)}
            </div>
          </div>
          <p>
            {l(21)}: {detail.reason}
          </p>
          {detail.review && (
            <p>
              {l(10)}: {detail.review.reason}
            </p>
          )}
          {withdrawing && (
            <label className="block">
              {l(11)}
              <textarea
                className="w-full rounded border p-2"
                maxLength={500}
                value={reason}
                disabled={busy || uncertain}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {uncertain && <p role="alert">{l(14)}</p>}
          <div className="flex gap-2">
            {detail.status === 'pending' &&
              (withdrawing ? (
                <>
                  <Button
                    type="button"
                    disabled={busy || (!uncertain && !reason.trim())}
                    onClick={() => void cancel()}
                  >
                    {uncertain ? t('family.retry') : l(12)}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || uncertain}
                    onClick={() => {
                      setWithdrawing(false);
                      setReason('');
                      onLockedChange(false);
                    }}
                  >
                    {l(13)}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled || writeDisabled || busy}
                  onClick={() => {
                    setWithdrawing(true);
                    onLockedChange(true);
                  }}
                >
                  {l(22)}
                </Button>
              ))}
            <Button
              type="button"
              variant="outline"
              disabled={disabled || busy || uncertain || withdrawing}
              onClick={() => setDetail(null)}
            >
              {l(19)}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
