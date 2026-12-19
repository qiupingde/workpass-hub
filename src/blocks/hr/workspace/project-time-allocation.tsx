import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { type AppLocale } from '@/config/locale';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import {
  loadCatalog,
  type ProjectCatalog,
} from '../tenant-templates/project-cost-catalog';
import { useProjectTimeRecovery } from './project-time-recovery';
import { projectTimeRecoveryText } from './project-time-recovery-panel';
import {
  beginProjectTimeReportWrite,
  finishProjectTimeReportWrite,
} from './project-time-report-cache';

type SnapshotName = {
  name: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
};
type Part = {
  jobId: string;
  normalMinutes: number;
  overtimeMinutes: number;
  job?: SnapshotName;
  group?: SnapshotName;
  project?: SnapshotName;
};

export function useProjectTimeBeforeUnload(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [active]);
}
type Read = {
  timesheet: {
    id: string;
    version: number;
    date: string;
    normalMinutes: number;
    overtimeMinutes: number;
  };
  status: string;
  current: null | {
    revision: number;
    stale: boolean;
    allocations: Part[];
    unallocated: { normalMinutes: number; overtimeMinutes: number };
  };
};
type Draft = { jobId: string; normal: string; overtime: string };
export function projectTimeHasChanges(rows: Draft[], allocations: Part[]) {
  const original = allocations.map((x) => ({
    jobId: x.jobId,
    normal: String(x.normalMinutes),
    overtime: String(x.overtimeMinutes),
  }));
  return JSON.stringify(rows) !== JSON.stringify(original);
}

/** Reject overlapping sends synchronously, before React can render busy state. */
export function useProjectTimeSingleFlight() {
  const active = useRef(false);
  return useCallback(async (send: () => Promise<void>) => {
    if (active.current) return;
    active.current = true;
    try {
      await send();
    } finally {
      active.current = false;
    }
  }, []);
}
const savedMessage: Record<AppLocale, string> = {
  en: 'Allocation saved.',
  zh: '项目分配已保存。',
  bn: 'বরাদ্দ সংরক্ষিত হয়েছে।',
  ms: 'Agihan telah disimpan.',
  th: 'บันทึกการจัดสรรแล้ว',
  hi: 'आवंटन सहेज लिया गया है।',
  my: 'ခွဲဝေမှုကို သိမ်းဆည်းပြီးပါပြီ။',
  ta: 'ஒதுக்கீடு சேமிக்கப்பட்டது.',
};
const words: Record<AppLocale, string[]> = {
  en: [
    'Allocate projects',
    'Classify approved normal and overtime minutes. This does not calculate pay or assign exact time intervals.',
    'Normal minutes',
    'Overtime minutes',
    'Unassigned',
    'Project work',
    'Add work',
    'Remove',
    'Save',
    'The timesheet changed since the previous allocation. Review it against the current values.',
    'I reviewed the allocation against the current timesheet.',
    'Unable to load this allocation.',
    'Retry the same save',
    'The result is unknown; retry the same save before continuing.',
    'No active project work is available. Configure the project catalog first.',
    'minutes',
    'Close',
    'This timesheet is not approved.',
    'Check project selection and minute totals.',
    'Date',
    'Any minutes left unassigned remain explicitly unassigned.',
    'Refresh',
  ],
  zh: [
    '分配项目',
    '为已批准工时明确分配正常和加班分钟；此处不计算工资，也不标记具体时间段。',
    '正常分钟',
    '加班分钟',
    '未分配',
    '项目工作',
    '添加工作',
    '移除',
    '保存',
    '工时自上次分配后已变化，请对照当前数据重新核对。',
    '我已根据当前工时重新核对分配。',
    '无法读取工时分配。',
    '重试同一次保存',
    '保存结果尚未确认，请先重试。',
    '没有可用的项目工作，请先配置项目目录。',
    '分钟',
    '关闭',
    '该工时尚未批准。',
    '请检查项目选择和分钟合计。',
    '日期',
    '未分配的分钟会明确保留为未分配。',
    '刷新',
  ],
  bn: [
    'প্রকল্প বণ্টন',
    'অনুমোদিত স্বাভাবিক ও অতিরিক্ত মিনিট ভাগ করুন। এখানে বেতন বা নির্দিষ্ট সময়সীমা গণনা হয় না।',
    'স্বাভাবিক মিনিট',
    'অতিরিক্ত মিনিট',
    'অবণ্টিত',
    'প্রকল্পের কাজ',
    'কাজ যোগ করুন',
    'সরান',
    'সংরক্ষণ',
    'আগের বণ্টনের পর কর্মঘণ্টা পরিবর্তিত হয়েছে। বর্তমান তথ্যের সাথে মিলিয়ে দেখুন।',
    'আমি বর্তমান কর্মঘণ্টার সাথে বণ্টন যাচাই করেছি।',
    'বণ্টন পড়া যায়নি।',
    'একই সংরক্ষণ আবার চেষ্টা করুন',
    'ফল অজানা; এগোনোর আগে একই সংরক্ষণ আবার চেষ্টা করুন।',
    'সক্রিয় প্রকল্পের কাজ নেই। আগে প্রকল্প তালিকা নির্ধারণ করুন।',
    'মিনিট',
    'বন্ধ করুন',
    'এই কর্মঘণ্টা অনুমোদিত নয়।',
    'প্রকল্প নির্বাচন ও মিনিটের মোট পরীক্ষা করুন।',
    'তারিখ',
    'অবশিষ্ট মিনিট অবণ্টিত হিসেবেই থাকবে।',
    'রিফ্রেশ',
  ],
  ms: [
    'Agih projek',
    'Agihkan minit biasa dan lebih masa yang diluluskan. Gaji dan selang masa tepat tidak dikira di sini.',
    'Minit biasa',
    'Minit lebih masa',
    'Belum diagih',
    'Kerja projek',
    'Tambah kerja',
    'Buang',
    'Simpan',
    'Lembaran masa telah berubah sejak agihan terdahulu. Semak nilai semasa.',
    'Saya telah menyemak agihan dengan lembaran masa semasa.',
    'Agihan tidak dapat dimuatkan.',
    'Cuba semula simpanan yang sama',
    'Hasil tidak diketahui; cuba semula simpanan yang sama dahulu.',
    'Tiada kerja projek aktif. Tetapkan katalog projek dahulu.',
    'minit',
    'Tutup',
    'Lembaran masa ini belum diluluskan.',
    'Semak pilihan projek dan jumlah minit.',
    'Tarikh',
    'Minit yang tinggal akan kekal belum diagih.',
    'Muat semula',
  ],
  th: [
    'จัดสรรโครงการ',
    'จัดสรรนาทีปกติและล่วงเวลาที่อนุมัติแล้ว โดยไม่คำนวณค่าจ้างหรือกำหนดช่วงเวลาที่แน่นอน',
    'นาทีปกติ',
    'นาทีล่วงเวลา',
    'ยังไม่จัดสรร',
    'งานโครงการ',
    'เพิ่มงาน',
    'นำออก',
    'บันทึก',
    'ใบบันทึกเวลาเปลี่ยนหลังการจัดสรรครั้งก่อน โปรดตรวจสอบค่าปัจจุบัน',
    'ฉันตรวจสอบการจัดสรรกับใบบันทึกเวลาปัจจุบันแล้ว',
    'โหลดการจัดสรรไม่ได้',
    'ลองบันทึกรายการเดิมอีกครั้ง',
    'ยังไม่ทราบผล โปรดลองบันทึกรายการเดิมก่อน',
    'ไม่มีงานโครงการที่ใช้งาน โปรดตั้งค่ารายการโครงการก่อน',
    'นาที',
    'ปิด',
    'ใบบันทึกเวลานี้ยังไม่ได้รับอนุมัติ',
    'โปรดตรวจสอบโครงการและจำนวนนาทีรวม',
    'วันที่',
    'นาทีที่เหลือจะยังคงเป็นรายการที่ไม่ได้จัดสรร',
    'รีเฟรช',
  ],
  hi: [
    'परियोजना आवंटन',
    'स्वीकृत सामान्य और अतिरिक्त मिनट आवंटित करें। यहाँ वेतन या सटीक समय अवधि की गणना नहीं होती।',
    'सामान्य मिनट',
    'अतिरिक्त मिनट',
    'अनावंटित',
    'परियोजना कार्य',
    'कार्य जोड़ें',
    'हटाएँ',
    'सहेजें',
    'पिछले आवंटन के बाद टाइमशीट बदल गई है। वर्तमान मान जाँचें।',
    'मैंने वर्तमान टाइमशीट से आवंटन की जाँच की है।',
    'आवंटन लोड नहीं हुआ।',
    'उसी सहेजने का फिर प्रयास करें',
    'परिणाम अज्ञात है; आगे बढ़ने से पहले उसी सहेजने का फिर प्रयास करें।',
    'कोई सक्रिय परियोजना कार्य नहीं है। पहले परियोजना सूची बनाएँ।',
    'मिनट',
    'बंद करें',
    'यह टाइमशीट स्वीकृत नहीं है।',
    'परियोजना चयन और कुल मिनट जाँचें।',
    'तारीख',
    'शेष मिनट अनावंटित ही रहेंगे।',
    'ताज़ा करें',
  ],
  my: [
    'စီမံကိန်းခွဲဝေမှု',
    'အတည်ပြုပြီး ပုံမှန်နှင့် အချိန်ပိုမိနစ်များကို ခွဲဝေပါ။ ဤနေရာတွင် လုပ်ခ သို့မဟုတ် အချိန်အပိုင်းအခြားကို မတွက်ချက်ပါ။',
    'ပုံမှန်မိနစ်',
    'အချိန်ပိုမိနစ်',
    'မခွဲဝေရသေး',
    'စီမံကိန်းအလုပ်',
    'အလုပ်ထည့်ရန်',
    'ဖယ်ရှားရန်',
    'သိမ်းရန်',
    'ယခင်ခွဲဝေမှုနောက် အလုပ်ချိန်ပြောင်းလဲသွားသည်။ လက်ရှိတန်ဖိုးနှင့် ပြန်စစ်ပါ။',
    'လက်ရှိအလုပ်ချိန်နှင့် ခွဲဝေမှုကို စစ်ဆေးပြီးပါပြီ။',
    'ခွဲဝေမှုကို မဖတ်နိုင်ပါ။',
    'ယခင်သိမ်းဆည်းမှုကို ပြန်ကြိုးစားရန်',
    'ရလဒ် မသိရသေးပါ။ ဆက်မလုပ်မီ ပြန်ကြိုးစားပါ။',
    'အသုံးပြုနိုင်သော စီမံကိန်းအလုပ် မရှိပါ။ စာရင်းကို အရင်သတ်မှတ်ပါ။',
    'မိနစ်',
    'ပိတ်ရန်',
    'ဤအလုပ်ချိန်ကို အတည်မပြုရသေးပါ။',
    'စီမံကိန်းရွေးချယ်မှုနှင့် စုစုပေါင်းမိနစ်ကို စစ်ပါ။',
    'ရက်စွဲ',
    'ကျန်မိနစ်များကို မခွဲဝေရသေးဟု ထားရှိပါမည်။',
    'ပြန်ဖွင့်ရန်',
  ],
  ta: [
    'திட்ட ஒதுக்கீடு',
    'ஒப்புதல் பெற்ற சாதாரண மற்றும் கூடுதல் நேர நிமிடங்களை ஒதுக்கவும். இங்கு ஊதியமோ துல்லியமான நேர இடைவெளியோ கணக்கிடப்படாது.',
    'சாதாரண நிமிடங்கள்',
    'கூடுதல் நேர நிமிடங்கள்',
    'ஒதுக்கப்படாதவை',
    'திட்டப் பணி',
    'பணியைச் சேர்',
    'நீக்கு',
    'சேமி',
    'முந்தைய ஒதுக்கீட்டுக்குப் பிறகு நேரப்பதிவு மாறிவிட்டது. தற்போதைய மதிப்புகளைச் சரிபார்க்கவும்.',
    'தற்போதைய நேரப்பதிவுடன் ஒதுக்கீட்டைச் சரிபார்த்தேன்.',
    'ஒதுக்கீட்டை ஏற்ற முடியவில்லை.',
    'அதே சேமிப்பை மீண்டும் முயற்சி செய்',
    'முடிவு தெரியவில்லை; தொடரும் முன் அதே சேமிப்பை மீண்டும் முயற்சிக்கவும்.',
    'செயலில் உள்ள திட்டப் பணி இல்லை. முதலில் திட்டப் பட்டியலை அமைக்கவும்.',
    'நிமிடங்கள்',
    'மூடு',
    'இந்த நேரப்பதிவு ஒப்புதல் பெறவில்லை.',
    'திட்டத் தேர்வையும் மொத்த நிமிடங்களையும் சரிபார்க்கவும்.',
    'தேதி',
    'மீதமுள்ள நிமிடங்கள் ஒதுக்கப்படாதவையாக இருக்கும்.',
    'புதுப்பி',
  ],
};
export const projectTimeText = (locale: string, index: number) =>
  words[locale as AppLocale]?.[index] ?? words.en[index];
const tr = (index: number) => projectTimeText(getLocale(), index);
const reloadConfirm: Record<AppLocale, string> = {
  en: 'Reload and replace unsaved edits?',
  zh: '刷新会覆盖尚未保存的修改，继续吗？',
  bn: 'রিফ্রেশ করলে অসংরক্ষিত পরিবর্তন হারাবে। চালিয়ে যাবেন?',
  ms: 'Muat semula akan menggantikan perubahan yang belum disimpan. Teruskan?',
  th: 'การรีเฟรชจะแทนที่การแก้ไขที่ยังไม่บันทึก ดำเนินการต่อหรือไม่',
  hi: 'ताज़ा करने से असहेजे बदलाव हटेंगे। जारी रखें?',
  my: 'ပြန်ဖွင့်လျှင် မသိမ်းရသေးသော ပြင်ဆင်မှုများ ပျောက်သွားမည်။ ဆက်လုပ်မလား။',
  ta: 'புதுப்பித்தால் சேமிக்காத மாற்றங்கள் நீங்கும். தொடரவா?',
};
const closeConfirm: Record<AppLocale, string> = {
  en: 'Discard unsaved project allocations and close?',
  zh: '放弃尚未保存的项目分配并关闭吗？',
  bn: 'সংরক্ষণ না করা প্রকল্প বরাদ্দ বাদ দিয়ে বন্ধ করবেন?',
  ms: 'Buang agihan projek yang belum disimpan dan tutup?',
  th: 'ละทิ้งการจัดสรรโครงการที่ยังไม่บันทึกและปิดหรือไม่',
  hi: 'बिना सहेजे परियोजना आवंटन छोड़कर बंद करें?',
  my: 'မသိမ်းရသေးသော စီမံကိန်းခွဲဝေမှုကို ပယ်ဖျက်ပြီး ပိတ်မလား။',
  ta: 'சேமிக்காத திட்ட ஒதுக்கீட்டை விட்டுவிட்டு மூடவா?',
};
const field =
  'border-input bg-background text-foreground w-full rounded-lg border px-3 py-2';
const unavailableWork: Record<AppLocale, string> = {
  en: 'This saved project work is no longer active. Remove or replace it before saving.',
  zh: '此已保存的项目工作已不可用，请移除或替换后再保存。',
  bn: 'সংরক্ষিত প্রকল্পের কাজটি আর সক্রিয় নেই। সংরক্ষণের আগে এটি সরান বা বদলান।',
  ms: 'Kerja projek yang disimpan tidak lagi aktif. Buang atau gantikannya sebelum menyimpan.',
  th: 'งานโครงการที่บันทึกไว้ไม่พร้อมใช้งานแล้ว โปรดลบหรือแทนที่ก่อนบันทึก',
  hi: 'सहेजा गया परियोजना कार्य अब सक्रिय नहीं है। सहेजने से पहले इसे हटाएं या बदलें।',
  my: 'သိမ်းဆည်းထားသော စီမံကိန်းအလုပ်ကို အသုံးမပြုနိုင်တော့ပါ။ မသိမ်းမီ ဖယ်ရှားပါ သို့မဟုတ် အစားထိုးပါ။',
  ta: 'சேமித்த திட்டப் பணி இனி செயலிலில்லை. சேமிக்கும் முன் அதை நீக்கவும் அல்லது மாற்றவும்.',
};
export function savedProjectWorkLabel(
  part: Part | undefined,
  locale: AppLocale
) {
  const names = [part?.project, part?.group, part?.job]
    .filter((name): name is SnapshotName => !!name)
    .map((name) => configuredText(name.name, name.nameTranslations, locale));
  return names.length ? names.join(' / ') : '—';
}
const n = (value: string) => (/^\d{1,4}$/.test(value) ? Number(value) : NaN);
function jobOptions(catalog: ProjectCatalog) {
  return catalog.job
    .filter((job) => {
      const link = catalog.link.find((x) => x.id === job.projectGroupId);
      return (
        job.status === 'active' &&
        link?.status === 'active' &&
        catalog.project.some(
          (x) => x.id === link.projectId && x.status === 'active'
        ) &&
        catalog.group.some(
          (x) => x.id === link.groupId && x.status === 'active'
        )
      );
    })
    .map((job) => {
      const link = catalog.link.find((x) => x.id === job.projectGroupId)!,
        project = catalog.project.find((x) => x.id === link.projectId)!,
        group = catalog.group.find((x) => x.id === link.groupId)!;
      const text = (x: typeof job) =>
        configuredText(x.name ?? '', x.nameTranslations, getLocale());
      return {
        id: job.id,
        label: `${text(project)} / ${text(group)} / ${text(job)} · ${job.code}`,
      };
    });
}
/** Prevent client-side navigation from silently discarding an open edit. */
export function useProjectTimeNavigationGuard(dirty: boolean, locked: boolean) {
  const shouldBlockFn = useCallback(() => {
    if (locked) return true;
    return !window.confirm(
      closeConfirm[getLocale() as AppLocale] ?? closeConfirm.en
    );
  }, [locked]);
  useBlocker({
    shouldBlockFn,
    disabled: !dirty && !locked,
    enableBeforeUnload: false,
  });
  useEffect(() => {
    if (!dirty && !locked) return;
    const onNavigation = (event: Event) => {
      if (shouldBlockFn()) event.preventDefault();
    };
    window.addEventListener('hr:workspace-draft-navigation', onNavigation);
    return () =>
      window.removeEventListener('hr:workspace-draft-navigation', onNavigation);
  }, [dirty, locked, shouldBlockFn]);
}

export function ProjectTimeAllocationButton({
  companyId,
  timesheetId,
}: {
  companyId: string;
  timesheetId: string;
}) {
  const session = useSession(),
    userId = session.error ? '' : (session.data?.user.id ?? ''),
    sessionId = userId ? (session.data?.session.id ?? '') : '';
  const identity = JSON.stringify([userId, sessionId, companyId, timesheetId]);
  const currentIdentity = useRef(identity);
  const singleFlight = useProjectTimeSingleFlight();
  const queryClient = useQueryClient();
  const recovery = useProjectTimeRecovery(companyId, userId);
  currentIdentity.current = identity;
  const [open, setOpen] = useState(false),
    [rows, setRows] = useState<Draft[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [error, setError] = useState(''),
    [pending, setPending] = useState<{
      data: Record<string, unknown>;
      uncertain: boolean;
    } | null>(null);
  const query = useQuery({
    queryKey: ['project-time', userId, sessionId, companyId, timesheetId],
    enabled: open && !!userId && !!sessionId && !session.isPending,
    queryFn: async ({ signal }) => {
      const q = new URLSearchParams({ companyId, timesheetId });
      const [allocation, catalog] = await Promise.all([
        apiGet<Read>('/api/hr/project-time-allocation?' + q, { signal }),
        loadCatalog(companyId, signal),
      ]);
      return { allocation, catalog };
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!open || !query.data) return;
    setRows(
      query.data.allocation.current?.allocations.map((x) => ({
        jobId: x.jobId,
        normal: String(x.normalMinutes),
        overtime: String(x.overtimeMinutes),
      })) ?? []
    );
    setConfirmed(false);
    setError('');
  }, [open, query.data]);
  useEffect(() => {
    setOpen(false);
    setRows([]);
    setPending(null);
    setError('');
    setBusy(false);
    setSaved(false);
  }, [identity]);
  useEffect(() => {
    if (open) setSaved(false);
  }, [open]);
  const value = query.data?.allocation,
    options = query.data ? jobOptions(query.data.catalog) : [],
    normal = rows.reduce((s, r) => s + n(r.normal), 0),
    overtime = rows.reduce((s, r) => s + n(r.overtime), 0);
  const dirty =
    !!value && projectTimeHasChanges(rows, value.current?.allocations ?? []);
  const hasUnavailableWork = rows.some(
    (row) => row.jobId && !options.some((option) => option.id === row.jobId)
  );
  useProjectTimeBeforeUnload(open && (dirty || busy || !!pending));
  useProjectTimeNavigationGuard(open && dirty, open && (busy || !!pending));
  const close = () => {
    if (busy || pending) return;
    if (
      dirty &&
      !window.confirm(closeConfirm[getLocale() as AppLocale] ?? closeConfirm.en)
    )
      return;
    setOpen(false);
  };
  const valid =
    !!value &&
    recovery.ready &&
    recovery.tokens.length === 0 &&
    value.status === 'approved' &&
    Number.isSafeInteger(normal) &&
    Number.isSafeInteger(overtime) &&
    normal <= value.timesheet.normalMinutes &&
    overtime <= value.timesheet.overtimeMinutes &&
    rows.length <= 50 &&
    new Set(rows.map((x) => x.jobId)).size === rows.length &&
    rows.every(
      (r) =>
        options.some((x) => x.id === r.jobId) &&
        Number.isSafeInteger(n(r.normal)) &&
        Number.isSafeInteger(n(r.overtime)) &&
        n(r.normal) + n(r.overtime) > 0
    ) &&
    (!value.current?.stale || confirmed);
  const send = (task: { data: Record<string, unknown>; uncertain: boolean }) =>
    singleFlight(async () => {
      const capturedIdentity = identity;
      const scope = { userId, sessionId, companyId };
      const operation = String(task.data.idempotencyKey);
      let knownResult = false;
      try {
        recovery.remember(operation);
      } catch {
        setError(tr(11));
        return;
      }
      beginProjectTimeReportWrite(queryClient, scope, operation);
      setBusy(true);
      setSaved(false);
      setError('');
      setPending(task);
      try {
        z.object({
          id: z.string().min(1).max(100),
          revision: z.number().int().positive(),
        })
          .strict()
          .parse(
            await apiPost('/api/hr/project-time-allocation', {
              companyId,
              data: task.data,
            })
          );
        recovery.forget(operation);
        if (currentIdentity.current !== capturedIdentity) {
          knownResult = true;
          return;
        }
        setPending(null);
        const refreshed = await query.refetch();
        if (currentIdentity.current === capturedIdentity && !refreshed.isError)
          setSaved(true);
        knownResult = true;
      } catch (e) {
        if (currentIdentity.current !== capturedIdentity) return;
        const definite =
          e instanceof ApiError &&
          e.responseValidated &&
          !!e.httpStatus &&
          e.httpStatus >= 400 &&
          e.httpStatus < 500;
        if (definite && !task.uncertain) {
          try {
            recovery.forget(operation);
            knownResult = true;
            setPending(null);
            setError(e.message || tr(11));
          } catch {
            setPending({ ...task, uncertain: true });
            setError(tr(11));
          }
        } else setPending({ ...task, uncertain: true });
      } finally {
        if (knownResult)
          finishProjectTimeReportWrite(queryClient, scope, operation);
        if (currentIdentity.current === capturedIdentity) setBusy(false);
      }
    });
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || !value || busy || pending) {
      setError(tr(18));
      return;
    }
    void send({
      uncertain: false,
      data: {
        timesheetId,
        timesheetVersion: value.timesheet.version,
        expectedRevision: value.current?.revision ?? 0,
        allocations: rows.map((r) => ({
          jobId: r.jobId,
          normalMinutes: n(r.normal),
          overtimeMinutes: n(r.overtime),
        })),
        idempotencyKey: crypto.randomUUID(),
      },
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else if (!busy && !pending) setOpen(true);
      }}
    >
      <button type="button" className="hr-action" onClick={() => setOpen(true)}>
        {tr(0)}
      </button>
      <DialogContent
        showCloseButton={false}
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{tr(0)}</DialogTitle>
          <DialogDescription>{tr(1)}</DialogDescription>
        </DialogHeader>
        {query.isPending && <p role="status">…</p>}
        {query.isError && (
          <div role="alert">
            <p>{tr(11)}</p>
            <Button type="button" onClick={() => void query.refetch()}>
              {tr(21)}
            </Button>
          </div>
        )}
        {value && !query.isError && (
          <form
            onSubmit={save}
            onChange={() => setSaved(false)}
            className="space-y-3"
          >
            {(!recovery.ready || (recovery.tokens.length > 0 && !pending)) && (
              <p role="alert">
                {projectTimeRecoveryText(
                  getLocale(),
                  !recovery.ready ? (recovery.error ? 6 : 7) : 8
                )}
              </p>
            )}
            <div className="rounded-lg border p-3">
              <p>
                {tr(19)}:{' '}
                {displayDateTimeFormat(getLocale(), {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                  timeZone: 'UTC',
                }).format(new Date(`${value.timesheet.date}T00:00:00Z`))}
              </p>
              <p>
                {tr(2)}: {value.timesheet.normalMinutes} · {tr(3)}:{' '}
                {value.timesheet.overtimeMinutes}
              </p>
              <p>
                {tr(4)}:{' '}
                {Number.isFinite(normal)
                  ? value.timesheet.normalMinutes - normal
                  : '—'}{' '}
                /{' '}
                {Number.isFinite(overtime)
                  ? value.timesheet.overtimeMinutes - overtime
                  : '—'}{' '}
                {tr(15)}
              </p>
              <p className="text-muted-foreground text-sm">{tr(20)}</p>
            </div>
            {value.status !== 'approved' && <p role="alert">{tr(17)}</p>}
            {(normal > value.timesheet.normalMinutes ||
              overtime > value.timesheet.overtimeMinutes) && (
              <p role="alert">{tr(18)}</p>
            )}
            {hasUnavailableWork && (
              <p role="alert">
                {unavailableWork[getLocale() as AppLocale] ??
                  unavailableWork.en}
              </p>
            )}
            {saved && (
              <p role="status">
                {savedMessage[getLocale() as AppLocale] ?? savedMessage.en}
              </p>
            )}
            {value.current?.stale && (
              <label className="block rounded-lg border p-3">
                <span>{tr(9)}</span>
                <span className="mt-2 flex gap-2">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    disabled={busy || !!pending}
                  />
                  {tr(10)}
                </span>
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            {pending && (
              <div role="alert">
                <p>{tr(13)}</p>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void send(pending)}
                >
                  {tr(12)}
                </Button>
              </div>
            )}
            <fieldset
              disabled={
                busy ||
                !!pending ||
                query.isFetching ||
                value.status !== 'approved'
              }
              className="space-y-3"
            >
              {rows.map((row, i) => (
                <div
                  key={i}
                  className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2"
                >
                  <label className="block space-y-1 sm:col-span-2">
                    <span>{tr(5)}</span>
                    <select
                      className={field}
                      value={row.jobId}
                      onChange={(e) =>
                        setRows((v) =>
                          v.map((r, j) =>
                            j === i ? { ...r, jobId: e.target.value } : r
                          )
                        )
                      }
                      required
                    >
                      <option value="">—</option>
                      {row.jobId &&
                        !options.some((x) => x.id === row.jobId) && (
                          <option value={row.jobId} disabled>
                            {savedProjectWorkLabel(
                              value.current?.allocations.find(
                                (x) => x.jobId === row.jobId
                              ),
                              getLocale() as AppLocale
                            )}
                          </option>
                        )}
                      {options.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span>{tr(2)}</span>
                    <input
                      className={field}
                      type="number"
                      min="0"
                      max="1440"
                      step="1"
                      value={row.normal}
                      onChange={(e) =>
                        setRows((v) =>
                          v.map((r, j) =>
                            j === i ? { ...r, normal: e.target.value } : r
                          )
                        )
                      }
                      required
                    />
                  </label>
                  <label className="block space-y-1">
                    <span>{tr(3)}</span>
                    <input
                      className={field}
                      type="number"
                      min="0"
                      max="1440"
                      step="1"
                      value={row.overtime}
                      onChange={(e) =>
                        setRows((v) =>
                          v.map((r, j) =>
                            j === i ? { ...r, overtime: e.target.value } : r
                          )
                        )
                      }
                      required
                    />
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSaved(false);
                      setRows((v) => v.filter((_, j) => j !== i));
                    }}
                  >
                    {tr(7)}
                  </Button>
                </div>
              ))}
              {!options.length && <p>{tr(14)}</p>}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!options.length || rows.length >= 50}
                  onClick={() => {
                    setSaved(false);
                    setRows((v) => [
                      ...v,
                      { jobId: '', normal: '0', overtime: '0' },
                    ]);
                  }}
                >
                  {tr(6)}
                </Button>
                <Button type="submit" disabled={!valid}>
                  {tr(8)}
                </Button>
              </div>
            </fieldset>
          </form>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy || !!pending || query.isFetching}
          onClick={() => {
            if (
              window.confirm(
                reloadConfirm[getLocale() as AppLocale] ?? reloadConfirm.en
              )
            )
              void query.refetch();
          }}
        >
          {tr(21)}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || !!pending}
          onClick={close}
        >
          {tr(16)}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
