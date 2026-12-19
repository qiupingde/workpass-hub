import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { isAppLocale, type AppLocale } from '@/config/locale';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { Section, selectClass } from './common';
import {
  clearClaimSettingJournal,
  readClaimSettingJournal,
  writeClaimSettingJournal,
  type ClaimSettingRequest,
} from './payroll-claim-recovery';

const storageMessages: Record<AppLocale, string> = {
  en: 'The save recovery record is unavailable. Check browser storage or contact an administrator before changing this setting.',
  zh: '无法读取或保存操作恢复记录。请检查浏览器存储或联系管理员后再修改此设置。',
  bn: 'সংরক্ষণের পুনরুদ্ধার রেকর্ড পাওয়া যাচ্ছে না। এই সেটিং বদলানোর আগে ব্রাউজার স্টোরেজ পরীক্ষা করুন বা প্রশাসকের সাথে যোগাযোগ করুন।',
  ms: 'Rekod pemulihan simpanan tidak tersedia. Semak storan pelayar atau hubungi pentadbir sebelum menukar tetapan ini.',
  th: 'ไม่สามารถใช้ข้อมูลกู้คืนการบันทึกได้ โปรดตรวจสอบพื้นที่จัดเก็บของเบราว์เซอร์หรือติดต่อผู้ดูแลก่อนเปลี่ยนการตั้งค่า',
  hi: 'सहेजने का पुनर्प्राप्ति रिकॉर्ड उपलब्ध नहीं है। सेटिंग बदलने से पहले ब्राउज़र संग्रहण जाँचें या व्यवस्थापक से संपर्क करें।',
  my: 'သိမ်းဆည်းမှု ပြန်လည်ရယူရေးမှတ်တမ်း မရနိုင်ပါ။ သတ်မှတ်ချက်မပြောင်းမီ ဘရောက်ဇာသိုလှောင်မှုကို စစ်ပါ သို့မဟုတ် စီမံခန့်ခွဲသူကို ဆက်သွယ်ပါ။',
  ta: 'சேமிப்பு மீட்புப் பதிவு கிடைக்கவில்லை. அமைப்பை மாற்றும் முன் உலாவி சேமிப்பகத்தைச் சரிபார்க்கவும் அல்லது நிர்வாகியைத் தொடர்பு கொள்ளவும்.',
};

type Labels = {
  title: string;
  description: string;
  platformOff: string;
  enabled: string;
  disabled: string;
  state: string;
  reason: string;
  save: string;
  loading: string;
  loadError: string;
  retry: string;
  unknown: string;
  error: string;
  changed: string;
};
const labels: Record<AppLocale, Labels> = {
  en: {
    title: 'Pay expenses with payroll',
    description:
      'Choose whether finance can add approved expenses to payroll. Turning this off blocks new payments; existing bank submissions still need reconciliation.',
    platformOff:
      'The platform has not enabled this feature. Your company setting will take effect only when it is available.',
    enabled: 'Enabled',
    disabled: 'Disabled',
    state: 'Company setting',
    reason: 'Reason for change',
    save: 'Save setting',
    loading: 'Loading setting…',
    loadError: 'The setting could not be loaded.',
    retry: 'Retry',
    unknown:
      'The save result is unknown. Retry the same request before making another change.',
    error:
      'The setting was not saved. Refresh and check your access or try again.',
    changed:
      'The setting changed while you were editing. Refresh before saving.',
  },
  zh: {
    title: '报销随工资支付',
    description:
      '设置财务是否可将已批准的报销加入工资。关闭后将阻止新付款，已提交银行的批次仍需完成对账。',
    platformOff: '平台尚未开放此功能；公司设置将在平台开放后生效。',
    enabled: '已启用',
    disabled: '已关闭',
    state: '公司设置',
    reason: '修改原因',
    save: '保存设置',
    loading: '正在读取设置…',
    loadError: '无法读取设置。',
    retry: '重试',
    unknown: '保存结果尚未确认，请先重试同一次请求，再进行其他修改。',
    error: '设置未保存，请刷新并检查权限或重试。',
    changed: '设置在编辑期间已变更，请刷新后再保存。',
  },
  bn: {
    title: 'বেতনের সাথে খরচ পরিশোধ',
    description:
      'অনুমোদিত খরচ বেতনে যোগ করতে অর্থ বিভাগকে অনুমতি দিন। বন্ধ করলে নতুন পরিশোধ বন্ধ হবে; ব্যাংকে পাঠানো ব্যাচের মিল এখনও করতে হবে।',
    platformOff:
      'প্ল্যাটফর্মে সুবিধাটি চালু নেই। চালু হলে কোম্পানির সেটিং কার্যকর হবে।',
    enabled: 'চালু',
    disabled: 'বন্ধ',
    state: 'কোম্পানির সেটিং',
    reason: 'পরিবর্তনের কারণ',
    save: 'সেটিং সংরক্ষণ',
    loading: 'সেটিং লোড হচ্ছে…',
    loadError: 'সেটিং লোড করা যায়নি।',
    retry: 'আবার চেষ্টা',
    unknown: 'সংরক্ষণের ফল অজানা। অন্য পরিবর্তনের আগে একই অনুরোধ আবার পাঠান।',
    error:
      'সেটিং সংরক্ষিত হয়নি। রিফ্রেশ করে অনুমতি যাচাই করুন বা আবার চেষ্টা করুন।',
    changed: 'সম্পাদনার সময় সেটিং বদলেছে। সংরক্ষণের আগে রিফ্রেশ করুন।',
  },
  ms: {
    title: 'Bayar tuntutan bersama gaji',
    description:
      'Benarkan kewangan memasukkan tuntutan yang diluluskan ke dalam gaji. Menutupnya menyekat bayaran baharu; kumpulan yang dihantar ke bank masih perlu diselaraskan.',
    platformOff:
      'Platform belum mengaktifkan fungsi ini. Tetapan syarikat berkuat kuasa apabila tersedia.',
    enabled: 'Diaktifkan',
    disabled: 'Dimatikan',
    state: 'Tetapan syarikat',
    reason: 'Sebab perubahan',
    save: 'Simpan tetapan',
    loading: 'Memuatkan tetapan…',
    loadError: 'Tetapan tidak dapat dimuatkan.',
    retry: 'Cuba lagi',
    unknown:
      'Keputusan simpanan tidak diketahui. Cuba semula permintaan yang sama sebelum membuat perubahan lain.',
    error:
      'Tetapan tidak disimpan. Muat semula dan semak akses atau cuba lagi.',
    changed:
      'Tetapan berubah semasa anda mengedit. Muat semula sebelum menyimpan.',
  },
  th: {
    title: 'จ่ายค่าใช้จ่ายพร้อมเงินเดือน',
    description:
      'อนุญาตให้ฝ่ายการเงินเพิ่มค่าใช้จ่ายที่อนุมัติแล้วในเงินเดือน เมื่อปิดจะระงับการจ่ายใหม่ แต่รายการที่ส่งธนาคารแล้วยังต้องตรวจสอบยอด',
    platformOff:
      'แพลตฟอร์มยังไม่เปิดใช้ฟังก์ชันนี้ การตั้งค่าบริษัทจะมีผลเมื่อเปิดใช้',
    enabled: 'เปิดใช้',
    disabled: 'ปิดใช้',
    state: 'การตั้งค่าบริษัท',
    reason: 'เหตุผลที่เปลี่ยน',
    save: 'บันทึกการตั้งค่า',
    loading: 'กำลังโหลดการตั้งค่า…',
    loadError: 'โหลดการตั้งค่าไม่ได้',
    retry: 'ลองอีกครั้ง',
    unknown: 'ไม่ทราบผลการบันทึก โปรดลองคำขอเดิมอีกครั้งก่อนเปลี่ยนแปลงอื่น',
    error: 'ไม่ได้บันทึกการตั้งค่า โปรดโหลดใหม่ ตรวจสอบสิทธิ์ หรือลองอีกครั้ง',
    changed: 'การตั้งค่าเปลี่ยนระหว่างแก้ไข โปรดโหลดใหม่ก่อนบันทึก',
  },
  hi: {
    title: 'वेतन के साथ खर्च का भुगतान',
    description:
      'वित्त विभाग को स्वीकृत खर्च वेतन में जोड़ने दें। बंद करने पर नए भुगतान रुकेंगे; बैंक को भेजे बैच का मिलान फिर भी करना होगा।',
    platformOff:
      'प्लेटफ़ॉर्म पर यह सुविधा उपलब्ध नहीं है। उपलब्ध होने पर कंपनी की सेटिंग लागू होगी।',
    enabled: 'चालू',
    disabled: 'बंद',
    state: 'कंपनी सेटिंग',
    reason: 'बदलाव का कारण',
    save: 'सेटिंग सहेजें',
    loading: 'सेटिंग लोड हो रही है…',
    loadError: 'सेटिंग लोड नहीं हुई।',
    retry: 'फिर प्रयास करें',
    unknown:
      'सहेजने का परिणाम अज्ञात है। अन्य बदलाव से पहले वही अनुरोध फिर भेजें।',
    error:
      'सेटिंग नहीं सहेजी गई। रीफ़्रेश करके अनुमति जाँचें या फिर प्रयास करें।',
    changed: 'संपादन के दौरान सेटिंग बदली। सहेजने से पहले रीफ़्रेश करें।',
  },
  my: {
    title: 'လစာနှင့်အတူ ကုန်ကျစရိတ်ပေးချေခြင်း',
    description:
      'အတည်ပြုပြီးကုန်ကျစရိတ်များကို လစာတွင် ထည့်သွင်းရန် ငွေကြေးဌာနကို ခွင့်ပြုပါ။ ပိတ်လျှင် ပေးချေမှုအသစ်များ ရပ်မည်ဖြစ်သော်လည်း ဘဏ်သို့ပို့ပြီးသော စာရင်းများကို ဆက်လက်တိုက်ဆိုင်ရမည်။',
    platformOff:
      'ပလက်ဖောင်းတွင် ဤလုပ်ဆောင်ချက်ကို မဖွင့်ရသေးပါ။ ဖွင့်သောအခါ ကုမ္ပဏီသတ်မှတ်ချက် အကျိုးသက်ရောက်မည်။',
    enabled: 'ဖွင့်ထားသည်',
    disabled: 'ပိတ်ထားသည်',
    state: 'ကုမ္ပဏီသတ်မှတ်ချက်',
    reason: 'ပြောင်းလဲရသည့်အကြောင်းရင်း',
    save: 'သတ်မှတ်ချက် သိမ်းမည်',
    loading: 'သတ်မှတ်ချက် ဖတ်နေသည်…',
    loadError: 'သတ်မှတ်ချက် ဖတ်၍မရပါ။',
    retry: 'ထပ်ကြိုးစားမည်',
    unknown:
      'သိမ်းဆည်းမှုရလဒ် မသိရပါ။ အခြားပြောင်းလဲမှုမလုပ်မီ တူညီသောတောင်းဆိုချက်ကို ထပ်ကြိုးစားပါ။',
    error:
      'မသိမ်းဆည်းနိုင်ပါ။ ပြန်ဖွင့်ပြီး ခွင့်ပြုချက်စစ်ပါ သို့မဟုတ် ထပ်ကြိုးစားပါ။',
    changed: 'ပြင်နေစဉ် သတ်မှတ်ချက် ပြောင်းလဲသွားသည်။ မသိမ်းမီ ပြန်ဖွင့်ပါ။',
  },
  ta: {
    title: 'சம்பளத்துடன் செலவுத் தொகை செலுத்துதல்',
    description:
      'ஒப்புதல் பெற்ற செலவுகளைச் சம்பளத்தில் சேர்க்க நிதிப் பிரிவை அனுமதிக்கவும். முடக்கினால் புதிய செலுத்துதல்கள் நிற்கும்; வங்கிக்கு அனுப்பிய தொகுப்புகளை இன்னும் சரிபார்க்க வேண்டும்.',
    platformOff:
      'தளத்தில் இந்த வசதி இன்னும் இயக்கப்படவில்லை. கிடைக்கும்போது நிறுவன அமைப்பு செயல்படும்.',
    enabled: 'இயக்கப்பட்டது',
    disabled: 'முடக்கப்பட்டது',
    state: 'நிறுவன அமைப்பு',
    reason: 'மாற்றத்திற்கான காரணம்',
    save: 'அமைப்பைச் சேமி',
    loading: 'அமைப்பு ஏற்றப்படுகிறது…',
    loadError: 'அமைப்பை ஏற்ற முடியவில்லை.',
    retry: 'மீண்டும் முயற்சி',
    unknown:
      'சேமிப்பு முடிவு தெரியவில்லை. வேறு மாற்றத்திற்கு முன் அதே கோரிக்கையை மீண்டும் அனுப்பவும்.',
    error:
      'அமைப்பு சேமிக்கப்படவில்லை. புதுப்பித்து அணுகலைச் சரிபார்க்கவும் அல்லது மீண்டும் முயற்சிக்கவும்.',
    changed:
      'திருத்தும்போது அமைப்பு மாறியுள்ளது. சேமிப்பதற்கு முன் புதுப்பிக்கவும்.',
  },
};

type Setting = { enabled: boolean; version: number; platformEnabled: boolean };
export const payrollClaimLabels = (locale: AppLocale) => labels[locale];
type Draft = { enabled: boolean; version: number };
type Pending = ClaimSettingRequest & { uncertain: boolean };
export function PayrollClaimSetting({
  userId,
  sessionId,
  companyId,
}: {
  userId: string;
  sessionId: string;
  companyId: string;
}) {
  const locale = getLocale(),
    t = labels[isAppLocale(locale) ? locale : 'en'];
  const query = useQuery({
    queryKey: ['payroll-claim-setting', userId, sessionId, companyId],
    queryFn: ({ signal }) =>
      apiGet<Setting>(
        `/api/hr/payroll-settlement?view=claimSetting&companyId=${encodeURIComponent(companyId)}`,
        { signal }
      ),
    retry: false,
    gcTime: 0,
  });
  const [draft, setDraft] = useState<Draft | null>(null),
    [reason, setReason] = useState(''),
    [pending, setPending] = useState<Pending | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [storageReady, setStorageReady] = useState(false),
    [storageError, setStorageError] = useState(false);
  const identity = () => ({
    origin: window.location.origin,
    userId,
    companyId,
  });
  useEffect(() => {
    try {
      const record = readClaimSettingJournal(window.sessionStorage, identity());
      if (record) setPending({ ...record, uncertain: true });
      setStorageError(false);
    } catch {
      setStorageError(true);
    } finally {
      setStorageReady(true);
    }
  }, [userId, companyId]);
  const setting = query.data;
  const changed = !!draft && !!setting && draft.version !== setting.version;
  async function send(task: Pending) {
    if (busy || !storageReady || storageError) return;
    const { uncertain: _uncertain, ...data } = task;
    try {
      const old = readClaimSettingJournal(window.sessionStorage, identity());
      if (old && JSON.stringify(old) !== JSON.stringify(data))
        throw new Error('Different unresolved request');
      if (!old)
        writeClaimSettingJournal(window.sessionStorage, identity(), data);
    } catch {
      setStorageError(true);
      return;
    }
    setBusy(true);
    setPending(task);
    setError(false);
    try {
      const response = await apiPost<unknown>('/api/hr/payroll-settlement', {
        companyId,
        action: 'claimSetting.save',
        data,
      });
      if (
        !response ||
        typeof response !== 'object' ||
        (response as { id?: unknown }).id !== companyId
      )
        throw new Error('Unconfirmed setting response');
      clearClaimSettingJournal(window.sessionStorage, identity(), data);
      setPending(null);
      setDraft(null);
      setReason('');
      await query.refetch();
    } catch (e) {
      const definite =
        e instanceof ApiError &&
        e.responseValidated &&
        !!e.httpStatus &&
        e.httpStatus >= 400 &&
        e.httpStatus < 500;
      if (definite && !task.uncertain) {
        try {
          clearClaimSettingJournal(window.sessionStorage, identity(), data);
          setPending(null);
          setError(true);
        } catch {
          setPending({ ...task, uncertain: true });
          setStorageError(true);
        }
      } else setPending({ ...task, uncertain: true });
    } finally {
      setBusy(false);
    }
  }
  const locked =
    busy ||
    !storageReady ||
    storageError ||
    !!pending ||
    query.isFetching ||
    !!query.error ||
    changed ||
    error;
  return (
    <Section title={t.title} description={t.description}>
      {query.isPending && <p role="status">{t.loading}</p>}
      {storageError && (
        <p role="alert">
          {storageMessages[isAppLocale(locale) ? locale : 'en']}
        </p>
      )}
      {query.error && (
        <div role="alert">
          <p>{t.loadError}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void query.refetch()}
            disabled={busy || !!pending}
          >
            {t.retry}
          </Button>
        </div>
      )}
      {pending?.uncertain && !storageError && (
        <div role="alert">
          <p>{t.unknown}</p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void send(pending)}
          >
            {t.retry}
          </Button>
        </div>
      )}
      {setting && !query.error && (
        <>
          {!setting.platformEnabled && (
            <p className="rounded-lg border p-3 text-sm" role="status">
              {t.platformOff}
            </p>
          )}
          <label className="block space-y-2">
            <span className="text-sm font-medium">{t.state}</span>
            <select
              className={selectClass}
              value={String(draft?.enabled ?? setting.enabled)}
              disabled={locked}
              onChange={(e) =>
                setDraft({
                  enabled: e.target.value === 'true',
                  version: setting.version,
                })
              }
            >
              <option value="false">{t.disabled}</option>
              <option value="true">{t.enabled}</option>
            </select>
          </label>
          <label className="block space-y-2">
            <span className="text-sm font-medium">{t.reason}</span>
            <textarea
              className={selectClass}
              value={reason}
              maxLength={500}
              disabled={locked}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {changed && <p role="alert">{t.changed}</p>}
          {error && <p role="alert">{t.error}</p>}
          {!pending && (
            <Button
              type="button"
              disabled={
                locked ||
                !draft ||
                draft.enabled === setting.enabled ||
                !reason.trim()
              }
              onClick={() => {
                if (draft)
                  void send({
                    ...draft,
                    reason: reason.trim(),
                    idempotencyKey: crypto.randomUUID(),
                    uncertain: false,
                  });
              }}
            >
              {t.save}
            </Button>
          )}
          {(changed || error) && !pending && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDraft(null);
                setReason('');
                setError(false);
                void query.refetch();
              }}
            >
              {t.retry}
            </Button>
          )}
        </>
      )}
    </Section>
  );
}
