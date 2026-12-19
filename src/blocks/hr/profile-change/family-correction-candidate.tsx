import { useRef, useState } from 'react';
import { z } from 'zod';

import { ApiError, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import {
  familyRecoveryText,
  type FamilyRecoveryController,
} from './family-recovery-candidate';

type Family = {
  id: string;
  version: number;
  name: string;
  relation: 'spouse' | 'child' | 'parent' | 'other';
  birthDate: string | null;
};
const copy: Record<string, string[]> = {
  en: [
    'Request correction',
    'Reason for correction',
    'Send request',
    'Request submitted. Check its current status in My correction requests.',
    'The result is uncertain. Retry the same request before leaving.',
    'Cancel',
    'Could not send. Check the information and try again.',
    'The record or request may have changed. Cancel, reopen family details and check your requests before trying again.',
  ],
  zh: [
    '申请更正',
    '更正原因',
    '提交申请',
    '申请已提交，请在“我的更正申请”查看当前状态。',
    '提交结果尚未确认，请在离开前重试同一申请。',
    '取消',
    '提交失败，请检查资料后重试。',
    '资料或申请可能已变化。请先取消、重新查看家庭资料及申请记录，再决定是否重新提交。',
  ],
  bn: [
    'সংশোধনের আবেদন',
    'সংশোধনের কারণ',
    'আবেদন পাঠান',
    'আবেদন পাঠানো হয়েছে। আমার সংশোধনের আবেদনে বর্তমান অবস্থা দেখুন।',
    'ফলাফল নিশ্চিত নয়। চলে যাওয়ার আগে একই আবেদন আবার পাঠান।',
    'বাতিল',
    'পাঠানো যায়নি। তথ্য যাচাই করে আবার চেষ্টা করুন।',
    'তথ্য বা আবেদন পরিবর্তিত হতে পারে। বাতিল করে পরিবারের তথ্য ও আবেদন আবার দেখে তারপর চেষ্টা করুন।',
  ],
  ms: [
    'Mohon pembetulan',
    'Sebab pembetulan',
    'Hantar permohonan',
    'Permohonan dihantar. Semak status semasa dalam Permohonan pembetulan saya.',
    'Keputusan belum pasti. Cuba semula permohonan yang sama sebelum keluar.',
    'Batal',
    'Tidak dapat menghantar. Semak maklumat dan cuba lagi.',
    'Rekod atau permohonan mungkin telah berubah. Batal, buka semula maklumat keluarga dan semak permohonan sebelum mencuba lagi.',
  ],
  th: [
    'ขอแก้ไข',
    'เหตุผลในการแก้ไข',
    'ส่งคำขอ',
    'ส่งคำขอแล้ว โปรดดูสถานะปัจจุบันในคำขอแก้ไขของฉัน',
    'ยังไม่ทราบผล โปรดลองส่งคำขอเดิมอีกครั้งก่อนออก',
    'ยกเลิก',
    'ส่งไม่ได้ โปรดตรวจสอบข้อมูลแล้วลองอีกครั้ง',
    'ข้อมูลหรือคำขออาจเปลี่ยนแปลง โปรดยกเลิก เปิดข้อมูลครอบครัวอีกครั้ง และตรวจสอบคำขอก่อนลองใหม่',
  ],
  hi: [
    'सुधार का अनुरोध',
    'सुधार का कारण',
    'अनुरोध भेजें',
    'अनुरोध भेजा गया। वर्तमान स्थिति मेरे सुधार अनुरोध में देखें।',
    'परिणाम निश्चित नहीं है। जाने से पहले वही अनुरोध फिर भेजें।',
    'रद्द करें',
    'भेजा नहीं जा सका। जानकारी जाँचकर फिर प्रयास करें।',
    'रिकॉर्ड या अनुरोध बदल गया हो सकता है। रद्द करें, परिवार की जानकारी दोबारा खोलें और फिर प्रयास करने से पहले अनुरोध जाँचें।',
  ],
  my: [
    'ပြင်ဆင်ရန် တောင်းဆိုပါ',
    'ပြင်ဆင်ရသည့် အကြောင်းရင်း',
    'တောင်းဆိုချက်ပို့ပါ',
    'တောင်းဆိုချက်ပို့ပြီးပါပြီ။ လက်ရှိအခြေအနေကို ကျွန်ုပ်၏တောင်းဆိုချက်များတွင် ကြည့်ပါ။',
    'ရလဒ်မသေချာပါ။ မထွက်မီ တောင်းဆိုချက်တူကို ထပ်ပို့ပါ။',
    'ပယ်ဖျက်ရန်',
    'ပို့၍မရပါ။ အချက်အလက်စစ်ပြီး ထပ်ကြိုးစားပါ။',
    'မှတ်တမ်း သို့မဟုတ် တောင်းဆိုချက် ပြောင်းလဲသွားနိုင်သည်။ ပယ်ဖျက်ပြီး မိသားစုအချက်အလက်နှင့် တောင်းဆိုချက်များကို ပြန်စစ်ပါ။',
  ],
  ta: [
    'திருத்தம் கோரு',
    'திருத்தத்திற்கான காரணம்',
    'கோரிக்கையை அனுப்பு',
    'கோரிக்கை அனுப்பப்பட்டது. தற்போதைய நிலையை எனது திருத்தக் கோரிக்கைகளில் காணவும்.',
    'முடிவு உறுதியாகவில்லை. வெளியேறும் முன் அதே கோரிக்கையை மீண்டும் அனுப்பவும்.',
    'ரத்து செய்',
    'அனுப்ப முடியவில்லை. தகவலைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.',
    'பதிவு அல்லது கோரிக்கை மாறியிருக்கலாம். ரத்து செய்து, குடும்ப விவரங்களையும் கோரிக்கைகளையும் மீண்டும் சரிபார்க்கவும்.',
  ],
};
export const familyCorrectionText = (locale: string, n: number) =>
  (copy[locale] ?? copy.en)[n];
const label = (n: number) => familyCorrectionText(getLocale(), n);

/** Isolated development candidate. The server independently enforces its test gate. */
export function FamilyCorrectionCandidate({
  companyId,
  item,
  onLockedChange,
  onAccessDenied,
  disabled = false,
  recovery,
}: {
  companyId: string;
  item: Family;
  onLockedChange: (locked: boolean) => void;
  onAccessDenied?: () => void;
  disabled?: boolean;
  recovery?: FamilyRecoveryController;
}) {
  const [open, setOpen] = useState(false),
    [name, setName] = useState(item.name),
    [relation, setRelation] = useState(item.relation),
    [birthDate, setBirthDate] = useState(item.birthDate ?? ''),
    [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState(false),
    [conflict, setConflict] = useState(false),
    [storageError, setStorageError] = useState(false),
    [sent, setSent] = useState(false);
  const pending = useRef<Record<string, unknown> | null>(null),
    source = useRef({ companyId, id: item.id, version: item.version }),
    lock = useRef(false);
  const send = async () => {
    if (lock.current || disabled) return;
    // Never send a draft after its tenant or family record has changed.
    if (
      source.current.companyId !== companyId ||
      source.current.id !== item.id
    ) {
      setError(true);
      return;
    }
    const data = pending.current ?? {
      memberId: source.current.id,
      memberVersion: source.current.version,
      proposed: { name: name.trim(), relation, birthDate: birthDate || null },
      reason: reason.trim(),
      idempotencyKey: crypto.randomUUID(),
    };
    pending.current = data;
    lock.current = true;
    setBusy(true);
    setError(false);
    setConflict(false);
    setStorageError(false);
    onLockedChange(true);
    const token = {
      operation: 'submit' as const,
      requestKey: String(data.idempotencyKey),
    };
    try {
      recovery?.remember(token);
    } catch {
      pending.current = null;
      lock.current = false;
      setBusy(false);
      setError(true);
      setStorageError(true);
      return;
    }
    try {
      z.object({ id: z.string().min(1).max(100), version: z.literal(1) })
        .strict()
        .parse(
          await apiPost('/api/hr/family-correction-candidate', {
            companyId: source.current.companyId,
            action: 'submit',
            data,
          })
        );
      try {
        recovery?.forget(token);
      } catch {
        /* Retain the reminder for later verification. */
      }
      pending.current = null;
      setUncertain(false);
      setSent(true);
      setOpen(false);
      onLockedChange(false);
    } catch (e) {
      if (
        e instanceof ApiError &&
        (e.httpStatus === 401 || e.httpStatus === 403)
      ) {
        pending.current = null;
        setName('');
        setBirthDate('');
        setReason('');
        setUncertain(false);
        onLockedChange(false);
        onAccessDenied?.();
        return;
      }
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
        setConflict(e.httpStatus === 409);
        setError(true);
      } else setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  if (sent) return <p role="status">{label(3)}</p>;
  if (
    open &&
    (source.current.companyId !== companyId || source.current.id !== item.id)
  )
    return (
      <div role="alert">
        <p>{label(6)}</p>
        <Button
          type="button"
          variant="outline"
          disabled={busy || uncertain}
          onClick={() => {
            setOpen(false);
            setName('');
            setBirthDate('');
            setReason('');
            onLockedChange(false);
          }}
        >
          {label(5)}
        </Button>
      </div>
    );
  if (!open)
    return (
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          source.current = { companyId, id: item.id, version: item.version };
          setName(item.name);
          setRelation(item.relation);
          setBirthDate(item.birthDate ?? '');
          setReason('');
          setError(false);
          setConflict(false);
          setStorageError(false);
          setOpen(true);
          onLockedChange(true);
        }}
      >
        {label(0)}
      </Button>
    );
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <fieldset disabled={busy || uncertain || disabled} className="space-y-2">
        <label className="block">
          {t('family.name')}
          <input
            className="w-full rounded border p-2"
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="block">
          {t('family.relationship')}
          <select
            className="w-full rounded border p-2"
            value={relation}
            onChange={(e) => setRelation(e.target.value as Family['relation'])}
          >
            {(['spouse', 'child', 'parent', 'other'] as const).map((v) => (
              <option key={v} value={v}>
                {t('family.' + v)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          {t('family.birthDate')}
          <input
            className="w-full rounded border p-2"
            type="date"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
          />
        </label>
        <label className="block">
          {label(1)}
          <textarea
            className="w-full rounded border p-2"
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </fieldset>
      {uncertain && <p role="alert">{label(4)}</p>}
      {error && (
        <p role="alert">
          {storageError
            ? familyRecoveryText(getLocale(), 8)
            : label(conflict ? 7 : 6)}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={
            disabled || busy || (!uncertain && (!name.trim() || !reason.trim()))
          }
        >
          {uncertain ? t('family.retry') : label(2)}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || uncertain || disabled}
          onClick={() => {
            setOpen(false);
            onLockedChange(false);
          }}
        >
          {label(5)}
        </Button>
      </div>
    </form>
  );
}
