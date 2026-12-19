import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';

import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { Busy, ErrorNotice, Section, selectClass } from './common';

type Kind = 'project' | 'group' | 'link' | 'job';
export type ProjectCatalogRow = {
  id: string;
  version: number;
  status: 'active' | 'archived';
  code?: string;
  name?: string;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  projectId?: string;
  groupId?: string;
  projectGroupId?: string;
};
type Row = ProjectCatalogRow;
export type ProjectCatalog = Record<Kind, Row[]>;
type Catalog = ProjectCatalog;
const kinds: Kind[] = ['project', 'group', 'link', 'job'];
const copy: Record<AppLocale, string[]> = {
  en: [
    'Project cost catalog',
    'Configure projects, reusable work groups and work categories. This does not calculate or allocate payroll costs.',
    'Projects',
    'Work groups',
    'Project groups',
    'Work categories',
    'New record',
    'Edit',
    'Code',
    'Name',
    'Translations',
    'Project',
    'Work group',
    'Project group',
    'Status',
    'Active',
    'Archived',
    'Save',
    'Cancel',
    'Choose',
    'Retry the same save',
    'The save result is unknown; retry it before continuing.',
    'Could not load the complete catalog. Refresh or contact an administrator.',
    'No records',
    'Refresh',
  ],
  zh: [
    '项目成本目录',
    '配置项目、可复用工作组及工作类别；此处不计算或分摊工资成本。',
    '项目',
    '工作组',
    '项目工作组',
    '工作类别',
    '新建记录',
    '编辑',
    '编码',
    '名称',
    '多语言名称',
    '项目',
    '工作组',
    '项目工作组',
    '状态',
    '启用',
    '归档',
    '保存',
    '取消',
    '请选择',
    '重试同一次保存',
    '保存结果尚未确认，请先重试。',
    '无法完整读取目录，请刷新或联系管理员。',
    '暂无记录',
    '刷新',
  ],
  bn: [
    'প্রকল্প ব্যয়ের তালিকা',
    'প্রকল্প, পুনর্ব্যবহারযোগ্য কর্মদল ও কাজের ধরন নির্ধারণ করুন। এখানে বেতন ব্যয় গণনা বা বণ্টন করা হয় না।',
    'প্রকল্প',
    'কর্মদল',
    'প্রকল্পের কর্মদল',
    'কাজের ধরন',
    'নতুন রেকর্ড',
    'সম্পাদনা',
    'কোড',
    'নাম',
    'অনুবাদ',
    'প্রকল্প',
    'কর্মদল',
    'প্রকল্পের কর্মদল',
    'অবস্থা',
    'সক্রিয়',
    'সংরক্ষিত',
    'সংরক্ষণ',
    'বাতিল',
    'বেছে নিন',
    'একই সংরক্ষণ আবার চেষ্টা করুন',
    'সংরক্ষণের ফল অজানা; আগে আবার চেষ্টা করুন।',
    'সম্পূর্ণ তালিকা পড়া যায়নি। রিফ্রেশ করুন বা প্রশাসকের সাথে যোগাযোগ করুন।',
    'কোনো রেকর্ড নেই',
    'রিফ্রেশ',
  ],
  ms: [
    'Katalog kos projek',
    'Tetapkan projek, kumpulan kerja dan kategori kerja. Kos gaji tidak dikira atau diagihkan di sini.',
    'Projek',
    'Kumpulan kerja',
    'Kumpulan projek',
    'Kategori kerja',
    'Rekod baharu',
    'Edit',
    'Kod',
    'Nama',
    'Terjemahan',
    'Projek',
    'Kumpulan kerja',
    'Kumpulan projek',
    'Status',
    'Aktif',
    'Diarkibkan',
    'Simpan',
    'Batal',
    'Pilih',
    'Cuba semula simpanan yang sama',
    'Hasil simpanan tidak diketahui; cuba semula dahulu.',
    'Katalog lengkap tidak dapat dimuatkan. Muat semula atau hubungi pentadbir.',
    'Tiada rekod',
    'Muat semula',
  ],
  th: [
    'รายการต้นทุนโครงการ',
    'กำหนดโครงการ กลุ่มงานที่ใช้ร่วมกัน และประเภทงาน หน้านี้ไม่คำนวณหรือจัดสรรค่าจ้าง',
    'โครงการ',
    'กลุ่มงาน',
    'กลุ่มงานในโครงการ',
    'ประเภทงาน',
    'รายการใหม่',
    'แก้ไข',
    'รหัส',
    'ชื่อ',
    'คำแปล',
    'โครงการ',
    'กลุ่มงาน',
    'กลุ่มงานในโครงการ',
    'สถานะ',
    'ใช้งาน',
    'เก็บถาวร',
    'บันทึก',
    'ยกเลิก',
    'เลือก',
    'ลองบันทึกรายการเดิมอีกครั้ง',
    'ยังไม่ทราบผลการบันทึก โปรดลองอีกครั้งก่อน',
    'โหลดรายการทั้งหมดไม่ได้ โปรดรีเฟรชหรือติดต่อผู้ดูแล',
    'ไม่มีรายการ',
    'รีเฟรช',
  ],
  hi: [
    'परियोजना लागत सूची',
    'परियोजनाएँ, पुनः उपयोग योग्य कार्य समूह और कार्य श्रेणियाँ तय करें। यहाँ वेतन लागत की गणना या आवंटन नहीं होता।',
    'परियोजनाएँ',
    'कार्य समूह',
    'परियोजना समूह',
    'कार्य श्रेणियाँ',
    'नया रिकॉर्ड',
    'संपादित करें',
    'कोड',
    'नाम',
    'अनुवाद',
    'परियोजना',
    'कार्य समूह',
    'परियोजना समूह',
    'स्थिति',
    'सक्रिय',
    'संग्रहीत',
    'सहेजें',
    'रद्द करें',
    'चुनें',
    'उसी सहेजने का फिर प्रयास करें',
    'सहेजने का परिणाम अज्ञात है; पहले फिर प्रयास करें।',
    'पूरी सूची नहीं मिली। ताज़ा करें या प्रशासक से संपर्क करें।',
    'कोई रिकॉर्ड नहीं',
    'ताज़ा करें',
  ],
  my: [
    'စီမံကိန်းကုန်ကျစရိတ်စာရင်း',
    'စီမံကိန်း၊ ပြန်သုံးနိုင်သော အလုပ်အဖွဲ့နှင့် အလုပ်အမျိုးအစားများကို သတ်မှတ်ပါ။ ဤနေရာတွင် လုပ်ခကုန်ကျစရိတ်ကို တွက်ချက်ခြင်း သို့မဟုတ် ခွဲဝေခြင်း မပြုပါ။',
    'စီမံကိန်းများ',
    'အလုပ်အဖွဲ့များ',
    'စီမံကိန်းအဖွဲ့များ',
    'အလုပ်အမျိုးအစားများ',
    'မှတ်တမ်းအသစ်',
    'ပြင်ဆင်ရန်',
    'ကုဒ်',
    'အမည်',
    'ဘာသာပြန်များ',
    'စီမံကိန်း',
    'အလုပ်အဖွဲ့',
    'စီမံကိန်းအဖွဲ့',
    'အခြေအနေ',
    'အသုံးပြုနေ',
    'သိမ်းဆည်းထား',
    'သိမ်းရန်',
    'ပယ်ဖျက်ရန်',
    'ရွေးပါ',
    'ယခင်သိမ်းဆည်းမှုကို ပြန်ကြိုးစားရန်',
    'သိမ်းဆည်းမှုရလဒ် မသိရသေးပါ။ အရင်ပြန်ကြိုးစားပါ။',
    'စာရင်းအပြည့်အစုံ မရနိုင်ပါ။ ပြန်ဖွင့်ပါ သို့မဟုတ် စီမံခန့်ခွဲသူကို ဆက်သွယ်ပါ။',
    'မှတ်တမ်းမရှိပါ',
    'ပြန်ဖွင့်ရန်',
  ],
  ta: [
    'திட்டச் செலவு பட்டியல்',
    'திட்டங்கள், மீண்டும் பயன்படுத்தும் பணிக்குழுக்கள் மற்றும் பணிவகைகளை அமைக்கவும். இங்கு ஊதியச் செலவு கணக்கிடவோ ஒதுக்கவோ செய்யப்படாது.',
    'திட்டங்கள்',
    'பணிக்குழுக்கள்',
    'திட்டக் குழுக்கள்',
    'பணிவகைகள்',
    'புதிய பதிவு',
    'திருத்து',
    'குறியீடு',
    'பெயர்',
    'மொழிபெயர்ப்புகள்',
    'திட்டம்',
    'பணிக்குழு',
    'திட்டக் குழு',
    'நிலை',
    'செயலில்',
    'காப்பகத்தில்',
    'சேமி',
    'ரத்து செய்',
    'தேர்ந்தெடு',
    'அதே சேமிப்பை மீண்டும் முயற்சி செய்',
    'சேமிப்பு முடிவு தெரியவில்லை; முதலில் மீண்டும் முயற்சிக்கவும்.',
    'முழுப் பட்டியலைப் பெற முடியவில்லை. புதுப்பிக்கவும் அல்லது நிர்வாகியைத் தொடர்பு கொள்ளவும்.',
    'பதிவுகள் இல்லை',
    'புதுப்பி',
  ],
};
export const projectCatalogText = (locale: string, i: number) =>
  copy[locale as AppLocale]?.[i] ?? copy.en[i];
const ct = (i: number) => projectCatalogText(getLocale(), i);
const sharedGroupNotice: Record<AppLocale, string> = {
  en: 'This work group can be shared. Changes to its name, translations or status affect every linked project:',
  zh: '此工作组可由多个项目共用。修改名称、翻译或状态会影响所有关联项目：',
  bn: 'এই কর্মদল একাধিক প্রকল্পে ব্যবহার করা যায়। নাম, অনুবাদ বা অবস্থা পরিবর্তন করলে সব সংশ্লিষ্ট প্রকল্পে প্রভাব পড়বে:',
  ms: 'Kumpulan kerja ini boleh dikongsi. Perubahan nama, terjemahan atau status akan mempengaruhi semua projek berkaitan:',
  th: 'กลุ่มงานนี้ใช้ร่วมกันได้ การเปลี่ยนชื่อ คำแปล หรือสถานะจะมีผลต่อทุกโครงการที่เชื่อมโยง:',
  hi: 'यह कार्य समूह साझा किया जा सकता है। नाम, अनुवाद या स्थिति बदलने से सभी संबंधित परियोजनाएँ प्रभावित होंगी:',
  my: 'ဤအလုပ်အဖွဲ့ကို မျှဝေသုံးစွဲနိုင်သည်။ အမည်၊ ဘာသာပြန် သို့မဟုတ် အခြေအနေ ပြောင်းလဲမှုသည် ချိတ်ဆက်ထားသော စီမံကိန်းအားလုံးကို သက်ရောက်မည်:',
  ta: 'இந்தப் பணிக்குழுவைப் பகிரலாம். பெயர், மொழிபெயர்ப்பு அல்லது நிலையை மாற்றினால் இணைக்கப்பட்ட அனைத்து திட்டங்களும் பாதிக்கப்படும்:',
};
const noLoadedProjects: Record<AppLocale, string> = {
  en: 'No linked projects were found in the loaded list.',
  zh: '当前加载的清单中没有关联项目。',
  bn: 'লোড করা তালিকায় কোনো সংশ্লিষ্ট প্রকল্প পাওয়া যায়নি।',
  ms: 'Tiada projek berkaitan dalam senarai yang dimuatkan.',
  th: 'ไม่พบโครงการที่เชื่อมโยงในรายการที่โหลด',
  hi: 'लोड की गई सूची में कोई संबंधित परियोजना नहीं मिली।',
  my: 'ဖွင့်ယူထားသော စာရင်းတွင် ချိတ်ဆက်ထားသည့် စီမံကိန်း မတွေ့ပါ။',
  ta: 'ஏற்றப்பட்ட பட்டியலில் இணைக்கப்பட்ட திட்டங்கள் இல்லை.',
};
const sharedGroupSnapshotNotice: Record<AppLocale, string> = {
  en: 'This list reflects the last load and may miss recent changes by others. Refresh and check before saving.',
  zh: '项目清单以最近一次加载为准，可能不包含其他人刚做的变更。保存前请刷新核对。',
  bn: 'এই তালিকা সর্বশেষ লোডের তথ্য দেখায় এবং অন্যদের সাম্প্রতিক পরিবর্তন নাও থাকতে পারে। সংরক্ষণের আগে রিফ্রেশ করে যাচাই করুন।',
  ms: 'Senarai ini berdasarkan muatan terakhir dan mungkin tidak merangkumi perubahan terkini orang lain. Muat semula dan semak sebelum menyimpan.',
  th: 'รายการนี้อ้างอิงการโหลดล่าสุดและอาจไม่รวมการเปลี่ยนแปลงล่าสุดจากผู้อื่น โปรดโหลดใหม่และตรวจสอบก่อนบันทึก',
  hi: 'यह सूची पिछली बार लोड किए गए डेटा पर आधारित है और दूसरों के हाल के बदलाव छूट सकते हैं। सहेजने से पहले रीफ़्रेश करके जाँचें।',
  my: 'ဤစာရင်းသည် နောက်ဆုံးဖွင့်ယူထားသော အချက်အလက်ဖြစ်ပြီး အခြားသူများ၏ မကြာသေးမီ ပြောင်းလဲမှုများ မပါနိုင်ပါ။ မသိမ်းမီ ပြန်လည်ဖွင့်ယူ၍ စစ်ဆေးပါ။',
  ta: 'இந்தப் பட்டியல் கடைசியாக ஏற்றிய தகவலைக் காட்டுகிறது; பிறரின் அண்மைய மாற்றங்கள் விடுபட்டிருக்கலாம். சேமிப்பதற்கு முன் புதுப்பித்துச் சரிபார்க்கவும்.',
};
const staleEditNotice: Record<AppLocale, string> = {
  en: 'This record changed or is no longer in the loaded list. Your draft is kept. Cancel editing and reopen the latest record before saving.',
  zh: '此记录已变更或不在最新清单中。当前输入已保留；请取消编辑并重新打开最新记录后再保存。',
  bn: 'রেকর্ডটি পরিবর্তিত হয়েছে বা সর্বশেষ তালিকায় নেই। আপনার খসড়া রাখা হয়েছে। সংরক্ষণের আগে সম্পাদনা বাতিল করে সর্বশেষ রেকর্ড খুলুন।',
  ms: 'Rekod ini telah berubah atau tiada dalam senarai terkini. Draf anda dikekalkan. Batalkan suntingan dan buka rekod terkini sebelum menyimpan.',
  th: 'รายการนี้เปลี่ยนแปลงหรือไม่อยู่ในรายการล่าสุด ระบบเก็บฉบับร่างไว้ โปรดยกเลิกการแก้ไขและเปิดรายการล่าสุดก่อนบันทึก',
  hi: 'यह रिकॉर्ड बदल गया है या नवीनतम सूची में नहीं है। आपका ड्राफ़्ट सुरक्षित है। सहेजने से पहले संपादन रद्द करें और नवीनतम रिकॉर्ड खोलें।',
  my: 'ဤမှတ်တမ်း ပြောင်းလဲသွားသည် သို့မဟုတ် နောက်ဆုံးစာရင်းတွင် မရှိပါ။ သင့်မူကြမ်းကို ထိန်းထားပါသည်။ မသိမ်းမီ တည်းဖြတ်ခြင်းကို ပယ်ဖျက်ပြီး နောက်ဆုံးမှတ်တမ်းကို ပြန်ဖွင့်ပါ။',
  ta: 'இந்தப் பதிவு மாற்றப்பட்டுள்ளது அல்லது சமீபத்திய பட்டியலில் இல்லை. உங்கள் வரைவு தக்கவைக்கப்பட்டுள்ளது. சேமிப்பதற்கு முன் திருத்தலை ரத்து செய்து சமீபத்திய பதிவைத் திறக்கவும்.',
};
const discardDraftPrompt: Record<AppLocale, string> = {
  en: 'Discard the unsaved catalog changes?',
  zh: '放弃尚未保存的目录修改吗？',
  bn: 'সংরক্ষণ না করা ডিরেক্টরির পরিবর্তন বাতিল করবেন?',
  ms: 'Buang perubahan katalog yang belum disimpan?',
  th: 'ละทิ้งการเปลี่ยนแปลงในรายการที่ยังไม่ได้บันทึกหรือไม่?',
  hi: 'क्या कैटलॉग के बिना सहेजे बदलाव हटाएँ?',
  my: 'မသိမ်းရသေးသော စာရင်းပြောင်းလဲမှုများကို ပယ်ဖျက်မလား။',
  ta: 'சேமிக்கப்படாத பட்டியல் மாற்றங்களைக் கைவிடவா?',
};
/** Guard user-initiated navigation; an unresolved save cannot be safely abandoned. */
export function useProjectCatalogNavigationGuard(
  dirty: boolean,
  locked: boolean
) {
  const shouldBlockFn = useCallback(() => {
    if (locked) return true;
    return !window.confirm(
      discardDraftPrompt[getLocale() as AppLocale] ?? discardDraftPrompt.en
    );
  }, [locked]);
  useBlocker({
    shouldBlockFn,
    disabled: !dirty && !locked,
    enableBeforeUnload: false,
  });
  useEffect(() => {
    if ((!dirty && !locked) || typeof window === 'undefined') return;
    const onNavigation = (event: Event) => {
      if (shouldBlockFn()) event.preventDefault();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('hr:workspace-draft-navigation', onNavigation);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('hr:workspace-draft-navigation', onNavigation);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty, locked, shouldBlockFn]);
}
const kindLabel: Record<AppLocale, string> = {
  en: 'Record type',
  zh: '记录类型',
  bn: 'রেকর্ডের ধরন',
  ms: 'Jenis rekod',
  th: 'ประเภทรายการ',
  hi: 'रिकॉर्ड प्रकार',
  my: 'မှတ်တမ်းအမျိုးအစား',
  ta: 'பதிவு வகை',
};
const parentInactive: Record<AppLocale, string> = {
  en: 'Parent archived',
  zh: '上级已归档',
  bn: 'উপরের রেকর্ড সংরক্ষিত',
  ms: 'Rekod induk diarkibkan',
  th: 'รายการหลักถูกเก็บถาวร',
  hi: 'मूल रिकॉर्ड संग्रहीत है',
  my: 'အထက်မှတ်တမ်းကို သိမ်းထားသည်',
  ta: 'மேல்நிலை பதிவு காப்பகத்தில் உள்ளது',
};
const empty: Catalog = { project: [], group: [], link: [], job: [] };
const inputClass =
  'border-input bg-background text-foreground w-full rounded-lg border px-3 py-2';
export async function loadCatalog(
  companyId: string,
  signal: AbortSignal
): Promise<Catalog> {
  const result = {} as Catalog;
  await Promise.all(
    kinds.map(async (kind) => {
      const rows: Row[] = [];
      let after: string | undefined;
      do {
        const q = new URLSearchParams({ companyId, kind, limit: '100' });
        if (after) q.set('after', after);
        const page = await apiGet<{ items: Row[]; nextCursor: string | null }>(
          '/api/hr/project-cost-catalog?' + q,
          { signal }
        );
        if (
          !Array.isArray(page.items) ||
          page.items.some(
            (v) =>
              !v ||
              typeof v.id !== 'string' ||
              !Number.isInteger(v.version) ||
              !['active', 'archived'].includes(v.status)
          ) ||
          (page.nextCursor !== null && typeof page.nextCursor !== 'string')
        )
          throw Error('invalid catalog');
        rows.push(...page.items);
        if (rows.length > 1000 || page.nextCursor === after)
          throw Error('catalog too large');
        after = page.nextCursor ?? undefined;
      } while (after);
      result[kind] = rows;
    })
  );
  return result;
}
export function ProjectCostCatalog({
  userId,
  sessionId,
  companyId,
}: {
  userId: string;
  sessionId: string;
  companyId: string;
}) {
  const query = useQuery({
    queryKey: ['project-cost-catalog', userId, sessionId, companyId],
    queryFn: ({ signal }) => loadCatalog(companyId, signal),
    retry: false,
    gcTime: 0,
  });
  const [kind, setKind] = useState<Kind>('project'),
    [editing, setEditing] = useState<Row | null>(null),
    [code, setCode] = useState(''),
    [name, setName] = useState(''),
    [translations, setTranslations] = useState<
      Partial<Record<AppLocale, string>>
    >({}),
    [projectId, setProjectId] = useState(''),
    [groupId, setGroupId] = useState(''),
    [linkId, setLinkId] = useState(''),
    [status, setStatus] = useState<'active' | 'archived'>('active'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [pending, setPending] = useState<{
      data: Record<string, unknown>;
      uncertain: boolean;
    } | null>(null);
  const sendingRef = useRef(false);
  const data = query.data ?? empty;
  const staleEdit =
    !!editing &&
    !data[kind].some(
      (row) => row.id === editing.id && row.version === editing.version
    );
  const dirty =
    code !== (editing?.code ?? '') ||
    name !== (editing?.name ?? '') ||
    projectId !== (editing?.projectId ?? '') ||
    groupId !== (editing?.groupId ?? '') ||
    linkId !== (editing?.projectGroupId ?? '') ||
    status !== (editing?.status ?? 'active') ||
    supportedLocales.some(
      (locale) =>
        (translations[locale] ?? '') !==
        (editing?.nameTranslations?.[locale] ?? '')
    );
  useProjectCatalogNavigationGuard(dirty, busy || !!pending);
  const canDiscard = () =>
    !dirty ||
    window.confirm(
      discardDraftPrompt[getLocale() as AppLocale] ?? discardDraftPrompt.en
    );
  const label = (row: Row) =>
    row.name
      ? configuredText(row.name, row.nameTranslations, getLocale())
      : row.id;
  const project = (id?: string) => data.project.find((x) => x.id === id),
    group = (id?: string) => data.group.find((x) => x.id === id);
  const activeLink = (row: Row) =>
    row.status === 'active' &&
    project(row.projectId)?.status === 'active' &&
    group(row.groupId)?.status === 'active';
  const link = (id?: string) => data.link.find((x) => x.id === id);
  const linkLabel = (row: Row) =>
    `${project(row.projectId) ? label(project(row.projectId)!) : '—'} / ${group(row.groupId) ? label(group(row.groupId)!) : '—'}`;
  const reset = () => {
    setEditing(null);
    setCode('');
    setName('');
    setTranslations({});
    setProjectId('');
    setGroupId('');
    setLinkId('');
    setStatus('active');
  };
  const edit = (row: Row) => {
    setEditing(row);
    setCode(row.code ?? '');
    setName(row.name ?? '');
    setTranslations(row.nameTranslations ?? {});
    setProjectId(row.projectId ?? '');
    setGroupId(row.groupId ?? '');
    setLinkId(row.projectGroupId ?? '');
    setStatus(row.status);
  };
  const send = async (task: {
    data: Record<string, unknown>;
    uncertain: boolean;
  }) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setBusy(true);
    setError(null);
    setPending(task);
    try {
      await apiPost('/api/hr/project-cost-catalog', {
        companyId,
        data: task.data,
      });
      setPending(null);
      reset();
      await query.refetch();
    } catch (e) {
      const definite =
        e instanceof ApiError &&
        e.responseValidated &&
        !!e.httpStatus &&
        e.httpStatus >= 400 &&
        e.httpStatus < 500;
      if (definite && !task.uncertain) {
        setPending(null);
        setError(e);
      } else setPending({ ...task, uncertain: true });
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (
      pending ||
      busy ||
      query.isFetching ||
      query.isError ||
      !query.data ||
      staleEdit
    )
      return;
    const clean = Object.fromEntries(
      Object.entries(translations)
        .map(([k, v]) => [k, v?.trim()])
        .filter(([, v]) => v)
    );
    void send({
      uncertain: false,
      data: {
        kind,
        ...(editing ? { id: editing.id } : {}),
        version: editing?.version ?? 0,
        status,
        idempotencyKey: crypto.randomUUID(),
        ...(kind === 'link'
          ? { projectId, groupId }
          : { code, name, nameTranslations: clean }),
        ...(kind === 'job' ? { projectGroupId: linkId } : {}),
      },
    });
  };
  const options = (
    rows: Row[],
    value: string,
    onChange: (s: string) => void,
    display: (r: Row) => string
  ) => (
    <select
      className={selectClass}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required
      disabled={!!editing}
    >
      <option value="">{ct(19)}</option>
      {rows.map((r) => (
        <option
          key={r.id}
          value={r.id}
          disabled={
            r.status === 'archived' || (kind === 'job' && !activeLink(r))
          }
        >
          {display(r)}
          {r.status === 'archived' ? ' · ' + ct(16) : ''}
        </option>
      ))}
    </select>
  );
  return (
    <Section title={ct(0)} description={ct(1)}>
      {query.isPending && <Busy />}
      {query.isError && <p role="alert">{ct(22)}</p>}
      <Button
        type="button"
        variant="outline"
        disabled={busy || !!pending || query.isFetching}
        onClick={() => void query.refetch()}
      >
        {ct(24)}
      </Button>
      {query.data && !query.isError && (
        <>
          <label className="block space-y-1">
            <span>{kindLabel[getLocale() as AppLocale] ?? kindLabel.en}</span>
            <select
              className={selectClass}
              value={kind}
              disabled={busy || !!pending}
              onChange={(e) => {
                if (e.target.value === kind || !canDiscard()) return;
                setKind(e.target.value as Kind);
                reset();
                setError(null);
              }}
            >
              {kinds.map((k, i) => (
                <option key={k} value={k}>
                  {ct(i + 2)}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-2">
            {data[kind].length === 0 ? (
              <p>{ct(23)}</p>
            ) : (
              data[kind].map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <span>
                    {kind === 'link'
                      ? linkLabel(row)
                      : kind === 'job'
                        ? `${row.code} · ${label(row)} · ${link(row.projectGroupId) ? linkLabel(link(row.projectGroupId)!) : '—'}`
                        : `${row.code} · ${label(row)}`}{' '}
                    · {ct(row.status === 'active' ? 15 : 16)}
                    {row.status === 'active' &&
                      ((kind === 'link' && !activeLink(row)) ||
                        (kind === 'job' &&
                          (!link(row.projectGroupId) ||
                            !activeLink(link(row.projectGroupId)!)))) &&
                      ` · ${parentInactive[getLocale() as AppLocale] ?? parentInactive.en}`}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || !!pending}
                    onClick={() => {
                      if (canDiscard()) edit(row);
                    }}
                  >
                    {ct(7)}
                  </Button>
                </div>
              ))
            )}
          </div>
          <form onSubmit={submit} className="space-y-3 rounded-xl border p-4">
            <h3 className="font-medium">{ct(editing ? 7 : 6)}</h3>
            {kind === 'group' && editing && (
              <div className="rounded-lg border p-3 text-sm" role="note">
                <p>
                  {sharedGroupNotice[getLocale() as AppLocale] ??
                    sharedGroupNotice.en}
                </p>
                <ul className="list-inside list-disc">
                  {data.link
                    .filter((item) => item.groupId === editing.id)
                    .map((item) => (
                      <li key={item.id}>
                        {project(item.projectId)
                          ? label(project(item.projectId)!)
                          : '—'}
                      </li>
                    ))}
                </ul>
                {!data.link.some((item) => item.groupId === editing.id) && (
                  <p>
                    {noLoadedProjects[getLocale() as AppLocale] ??
                      noLoadedProjects.en}
                  </p>
                )}
                <p className="text-muted-foreground mt-2">
                  {sharedGroupSnapshotNotice[getLocale() as AppLocale] ??
                    sharedGroupSnapshotNotice.en}
                </p>
              </div>
            )}
            <ErrorNotice error={error} />
            {staleEdit && (
              <p role="alert" className="text-destructive text-sm">
                {staleEditNotice[getLocale() as AppLocale] ??
                  staleEditNotice.en}
              </p>
            )}
            {pending && (
              <div role="alert" className="space-y-2">
                <p>{ct(21)}</p>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void send(pending)}
                >
                  {ct(20)}
                </Button>
              </div>
            )}
            <fieldset
              disabled={busy || !!pending || query.isFetching}
              className="space-y-3"
            >
              {kind === 'link' && (
                <>
                  <label className="block space-y-1">
                    <span>{ct(11)}</span>
                    {options(data.project, projectId, setProjectId, label)}
                  </label>
                  <label className="block space-y-1">
                    <span>{ct(12)}</span>
                    {options(data.group, groupId, setGroupId, label)}
                  </label>
                </>
              )}
              {kind === 'job' && (
                <label className="block space-y-1">
                  <span>{ct(13)}</span>
                  {options(data.link, linkId, setLinkId, linkLabel)}
                </label>
              )}
              {kind !== 'link' && (
                <>
                  <label className="block space-y-1">
                    <span>{ct(8)}</span>
                    <input
                      className={inputClass}
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                      required
                      pattern="[A-Z0-9_-]{1,64}"
                      disabled={!!editing}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span>{ct(9)}</span>
                    <input
                      className={inputClass}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={120}
                      required
                    />
                  </label>
                  <details>
                    <summary>{ct(10)}</summary>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {supportedLocales.map((locale) => (
                        <label key={locale} className="block space-y-1">
                          <span>{localeNames[locale]}</span>
                          <input
                            className={inputClass}
                            value={translations[locale] ?? ''}
                            maxLength={120}
                            onChange={(e) =>
                              setTranslations((v) => ({
                                ...v,
                                [locale]: e.target.value,
                              }))
                            }
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                </>
              )}
              <label className="block space-y-1">
                <span>{ct(14)}</span>
                <select
                  className={selectClass}
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as 'active' | 'archived')
                  }
                >
                  <option value="active">{ct(15)}</option>
                  <option value="archived">{ct(16)}</option>
                </select>
              </label>
              <div className="flex gap-2">
                <Button type="submit" disabled={staleEdit}>
                  {ct(17)}
                </Button>
                {editing && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (canDiscard()) reset();
                    }}
                  >
                    {ct(18)}
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
        </>
      )}
    </Section>
  );
}
