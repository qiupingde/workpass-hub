import { useRef, useState } from 'react';

import { apiPost } from '@/lib/api-client';
import { payrollAdjustmentsPath } from '@/lib/hr-payroll-adjustments-client';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import type { AdjustmentContext } from './use-adjustments';

type Assignment = {
  id: string;
  version: number;
  status: string;
  postingMonth: string;
  createdBy: string;
};
const copy: Record<string, string[]> = {
  en: [
    'Correction accounting month',
    'Month',
    'Reason',
    'Confirm the company has checked the accounting period outside this system. This system does not check whether the period is closed.',
    'Propose',
    'Approve independently',
    'Cancel proposal',
    'Pending independent review',
    'Approved and immutable',
    'The operation failed; refresh and try again.',
    'Approval assigns the reporting month only; it does not change wages, published history or transfer money.',
  ],
  zh: [
    '补假更正记账月份',
    '记账月',
    '原因',
    '我确认公司已在线下核对会计期间；本系统不检查期间是否封账。',
    '提出归属',
    '独立审批',
    '取消提议',
    '等待独立审核',
    '已批准，不可修改',
    '操作失败，请刷新后重试。',
    '审批只确定报表归属月份，不改变原工资、已发布历史，也不会转账。',
  ],
  bn: [
    'ছুটি সংশোধনের হিসাব মাস',
    'মাস',
    'কারণ',
    'আমি নিশ্চিত করছি প্রতিষ্ঠান সিস্টেমের বাইরে হিসাবকাল যাচাই করেছে; এই সিস্টেম বন্ধ হিসাবকাল পরীক্ষা করে না।',
    'প্রস্তাব',
    'স্বতন্ত্র অনুমোদন',
    'প্রস্তাব বাতিল',
    'স্বতন্ত্র পর্যালোচনার অপেক্ষায়',
    'অনুমোদিত, পরিবর্তনযোগ্য নয়',
    'ব্যর্থ হয়েছে; রিফ্রেশ করে আবার চেষ্টা করুন।',
    'শুধু রিপোর্টের মাস নির্ধারিত হয়; বেতন বা ইতিহাস বদলায় না এবং টাকা স্থানান্তর হয় না।',
  ],
  ms: [
    'Bulan perakaunan pembetulan cuti',
    'Bulan',
    'Sebab',
    'Saya sahkan syarikat telah menyemak tempoh di luar sistem; sistem ini tidak menyemak penutupan tempoh.',
    'Cadangkan',
    'Luluskan secara bebas',
    'Batalkan cadangan',
    'Menunggu semakan bebas',
    'Diluluskan dan tidak boleh diubah',
    'Gagal; muat semula dan cuba lagi.',
    'Kelulusan hanya menetapkan bulan laporan; tidak mengubah gaji atau sejarah dan tidak memindahkan wang.',
  ],
  th: [
    'เดือนบัญชีของการแก้ไขการลา',
    'เดือน',
    'เหตุผล',
    'ข้าพเจ้ายืนยันว่าบริษัทตรวจสอบรอบบัญชีนอกระบบแล้ว ระบบนี้ไม่ตรวจสอบการปิดรอบบัญชี',
    'เสนอ',
    'อนุมัติโดยผู้ตรวจอิสระ',
    'ยกเลิกข้อเสนอ',
    'รอการตรวจสอบอิสระ',
    'อนุมัติแล้วและเปลี่ยนไม่ได้',
    'ดำเนินการไม่สำเร็จ โปรดโหลดใหม่',
    'การอนุมัติระบุเดือนรายงานเท่านั้น ไม่เปลี่ยนเงินเดือนหรือประวัติและไม่โอนเงิน',
  ],
  hi: [
    'छुट्टी सुधार का लेखांकन माह',
    'माह',
    'कारण',
    'मैं पुष्टि करता हूँ कि कंपनी ने प्रणाली के बाहर लेखांकन अवधि जाँची है; यह प्रणाली अवधि बंद होने की जाँच नहीं करती।',
    'प्रस्ताव दें',
    'स्वतंत्र स्वीकृति',
    'प्रस्ताव रद्द करें',
    'स्वतंत्र समीक्षा लंबित',
    'स्वीकृत और अपरिवर्तनीय',
    'कार्रवाई विफल; पुनः लोड करें।',
    'स्वीकृति केवल रिपोर्टिंग माह तय करती है; वेतन या इतिहास नहीं बदलती और धन हस्तांतरण नहीं करती।',
  ],
  my: [
    'ခွင့်ပြင်ဆင်ချက် စာရင်းသွင်းလ',
    'လ',
    'အကြောင်းရင်း',
    'ကုမ္ပဏီက စာရင်းကာလကို စနစ်ပြင်ပတွင် စစ်ဆေးထားကြောင်း အတည်ပြုပါသည်။ ဤစနစ်သည် စာရင်းပိတ်ခြင်းကို မစစ်ပါ။',
    'အဆိုပြုရန်',
    'သီးခြားအတည်ပြုရန်',
    'အဆိုပြုချက်ဖျက်ရန်',
    'သီးခြားစစ်ဆေးမှု စောင့်နေသည်',
    'အတည်ပြုပြီး ပြင်ဆင်၍မရပါ',
    'မအောင်မြင်ပါ။ ပြန်လည်ဖွင့်ပါ။',
    'အစီရင်ခံသည့်လကိုသာ သတ်မှတ်ပြီး လစာ၊ မှတ်တမ်း သို့မဟုတ် ငွေလွှဲမှုကို မပြောင်းပါ။',
  ],
  ta: [
    'விடுப்புத் திருத்தத்தின் கணக்கு மாதம்',
    'மாதம்',
    'காரணம்',
    'நிறுவனம் கணக்கு காலத்தை அமைப்பிற்கு வெளியே சரிபார்த்ததை உறுதிப்படுத்துகிறேன்; காலம் முடக்கப்பட்டதா என்பதை இவ்வமைப்பு சரிபார்க்காது.',
    'முன்மொழி',
    'சுயமாக அங்கீகரி',
    'முன்மொழிவை ரத்து செய்',
    'சுய பரிசீலனை நிலுவையில்',
    'அங்கீகரிக்கப்பட்டது; மாற்ற முடியாது',
    'செயல் தோல்வி; மீண்டும் ஏற்றவும்.',
    'அங்கீகாரம் அறிக்கை மாதத்தை மட்டும் நிர்ணயிக்கும்; ஊதியம், வரலாறு அல்லது பணப் பரிமாற்றத்தை மாற்றாது.',
  ],
};
const revocationCopy: Record<string, string[]> = {
  en: [
    'Propose revocation',
    'Approve revocation independently',
    'Cancel revocation request',
    'Revocation awaiting review',
    'Recent approved assignments',
    'Revoked',
    'Current',
    'Status unavailable',
    'After review the reporting month becomes unassigned until a new assignment is independently approved.',
  ],
  zh: [
    '申请撤销归属',
    '独立审批撤销',
    '取消撤销申请',
    '撤销申请等待审核',
    '最近的已批准归属',
    '已撤销',
    '当前有效',
    '状态未知',
    '审核通过后将恢复未归属；新月份需另行提出并独立审批。',
  ],
  bn: [
    'প্রত্যাহারের প্রস্তাব',
    'স্বতন্ত্রভাবে প্রত্যাহার অনুমোদন',
    'প্রত্যাহারের অনুরোধ বাতিল',
    'প্রত্যাহার পর্যালোচনার অপেক্ষায়',
    'সাম্প্রতিক অনুমোদিত নির্ধারণ',
    'প্রত্যাহৃত',
    'বর্তমান',
    'অবস্থা অনুপলব্ধ',
    'পর্যালোচনার পর নতুন মাস স্বাধীনভাবে অনুমোদিত না হওয়া পর্যন্ত নির্ধারণ থাকবে না।',
  ],
  ms: [
    'Cadangkan pembatalan',
    'Luluskan pembatalan secara bebas',
    'Batalkan permintaan pembatalan',
    'Pembatalan menunggu semakan',
    'Penetapan diluluskan terkini',
    'Dibatalkan',
    'Semasa',
    'Status tidak tersedia',
    'Selepas semakan, bulan tidak ditetapkan sehingga penetapan baharu diluluskan secara bebas.',
  ],
  th: [
    'เสนอถอนการกำหนด',
    'อนุมัติการถอนโดยผู้ตรวจอิสระ',
    'ยกเลิกคำขอถอน',
    'คำขอถอนรอการตรวจสอบ',
    'การกำหนดที่อนุมัติล่าสุด',
    'ถอนแล้ว',
    'ปัจจุบัน',
    'ไม่ทราบสถานะ',
    'หลังอนุมัติ เดือนจะยังไม่ถูกกำหนดจนกว่าการกำหนดใหม่ได้รับอนุมัติอิสระ',
  ],
  hi: [
    'निरस्तीकरण प्रस्तावित करें',
    'स्वतंत्र रूप से निरस्तीकरण स्वीकृत करें',
    'निरस्तीकरण अनुरोध रद्द करें',
    'निरस्तीकरण समीक्षा लंबित',
    'हाल के स्वीकृत आवंटन',
    'निरस्त',
    'वर्तमान',
    'स्थिति उपलब्ध नहीं',
    'समीक्षा के बाद नया माह स्वतंत्र रूप से स्वीकृत होने तक आवंटन नहीं रहेगा।',
  ],
  my: [
    'ပယ်ဖျက်ရန် အဆိုပြု',
    'သီးခြား ပယ်ဖျက်အတည်ပြု',
    'ပယ်ဖျက်တောင်းဆိုမှု ဖျက်ရန်',
    'ပယ်ဖျက်မှု စစ်ဆေးနေသည်',
    'နောက်ဆုံး အတည်ပြုထားသော သတ်မှတ်ချက်များ',
    'ပယ်ဖျက်ပြီး',
    'လက်ရှိ',
    'အခြေအနေ မရရှိပါ',
    'အတည်ပြုပြီးနောက် အသစ်ကို သီးခြားအတည်ပြုသည်အထိ သတ်မှတ်ထားမည် မဟုတ်ပါ။',
  ],
  ta: [
    'திரும்பப் பெற முன்மொழி',
    'திரும்பப் பெறுதலைச் சுயமாக அங்கீகரி',
    'திரும்பப் பெறும் கோரிக்கையை ரத்து செய்',
    'திரும்பப் பெறுதல் பரிசீலனையில் உள்ளது',
    'சமீபத்திய அங்கீகரிக்கப்பட்ட ஒதுக்கீடுகள்',
    'திரும்பப் பெறப்பட்டது',
    'தற்போதையது',
    'நிலை கிடைக்கவில்லை',
    'பரிசீலனைக்குப் பிறகு புதிய ஒதுக்கீடு சுயமாக அங்கீகரிக்கப்படும் வரை மாதம் ஒதுக்கப்படாது.',
  ],
};
export function LeaveSourceMonth({
  ctx,
  postingId,
  fingerprint,
  assignment,
  canPropose,
  canApprove,
  canCancel,
  revocation,
  history,
  canProposeRevocation,
  canApproveRevocation,
  canCancelRevocation,
  onRefresh,
}: {
  ctx: AdjustmentContext;
  postingId: string;
  fingerprint: string;
  assignment: Assignment | null;
  canPropose: boolean;
  canApprove: boolean;
  canCancel: boolean;
  revocation: {
    id: string;
    version: number;
    status: string;
    createdBy: string;
  } | null;
  history: Array<{
    id: string;
    postingMonth: string;
    revoked: number;
    reason: string;
    reviewReason: string | null;
    revocationReason: string | null;
    revocationReviewReason: string | null;
  }>;
  canProposeRevocation: boolean;
  canApproveRevocation: boolean;
  canCancelRevocation: boolean;
  onRefresh: () => void;
}) {
  const l = copy[getLocale()] ?? copy.en,
    r = revocationCopy[getLocale()] ?? revocationCopy.en,
    [value, setValue] = useState(''),
    [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    key = useRef<{ fingerprint: string; id: string } | null>(null);
  const run = async (
    action:
      | 'propose'
      | 'approve'
      | 'cancel'
      | 'revocation.propose'
      | 'revocation.approve'
      | 'revocation.cancel'
  ) => {
    if (
      !confirmed ||
      !reason.trim() ||
      busy ||
      (action === 'propose' && !value)
    )
      return;
    const common = {
      reason: reason.trim(),
      confirmedPeriodOutsideSystem: true,
    };
    const data =
      action === 'propose'
        ? {
            ...common,
            postingId,
            postingMonth: value,
            expectedSourceFingerprint: fingerprint,
          }
        : action === 'revocation.propose'
          ? {
              ...common,
              assignmentId: assignment!.id,
              version: assignment!.version,
            }
          : action.startsWith('revocation.')
            ? { ...common, id: revocation!.id, version: revocation!.version }
            : { ...common, id: assignment!.id, version: assignment!.version };
    const endpoint = action.startsWith('revocation.')
      ? 'leaveSource.monthRevocation.' + action.slice('revocation.'.length)
      : 'leaveSource.month.' + action;
    const fingerprintKey = JSON.stringify([ctx.companyId, endpoint, data]);
    if (key.current?.fingerprint !== fingerprintKey)
      key.current = { fingerprint: fingerprintKey, id: crypto.randomUUID() };
    setBusy(true);
    setError(false);
    try {
      await apiPost(payrollAdjustmentsPath, {
        companyId: ctx.companyId,
        action: endpoint,
        data: { ...data, idempotencyKey: key.current.id },
      });
      key.current = null;
      setReason('');
      setConfirmed(false);
      setValue('');
      onRefresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-2 rounded border p-3">
      <h4 className="font-medium">{l[0]}</h4>
      <p className="text-muted-foreground text-sm">{l[10]}</p>
      {assignment && (
        <p>
          {assignment.postingMonth} ·{' '}
          {assignment.status === 'approved' ? l[8] : l[7]}
        </p>
      )}
      {revocation && <p>{r[3]}</p>}
      {history.length > 0 && (
        <div>
          <p>{r[4]}</p>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                {h.postingMonth} ·{' '}
                {h.id === assignment?.id ? r[6] : h.revoked ? r[5] : r[7]}
                <p className="text-sm">
                  {l[2]}: {h.reason}
                </p>
                {h.reviewReason && (
                  <p className="text-sm">
                    {l[2]}: {h.reviewReason}
                  </p>
                )}
                {h.revocationReason && (
                  <p className="text-sm">
                    {r[5]} · {l[2]}: {h.revocationReason}
                  </p>
                )}
                {h.revocationReviewReason && (
                  <p className="text-sm">
                    {l[2]}: {h.revocationReviewReason}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(canPropose ||
        canApprove ||
        canCancel ||
        canProposeRevocation ||
        canApproveRevocation ||
        canCancelRevocation) && (
        <>
          {canPropose && (
            <label className="block">
              {l[1]}
              <input
                type="month"
                min="2000-01"
                max="2199-12"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="ml-2 rounded border p-2"
              />
            </label>
          )}
          {(canProposeRevocation ||
            canApproveRevocation ||
            canCancelRevocation) && <p className="text-sm">{r[8]}</p>}
          <label className="block">
            {l[2]}
            <textarea
              className="block w-full rounded border p-2"
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {l[3]}
          </label>
          <div className="flex gap-2">
            {canPropose && (
              <Button
                disabled={busy || !value || !reason.trim() || !confirmed}
                onClick={() => run('propose')}
              >
                {l[4]}
              </Button>
            )}
            {canApprove && (
              <Button
                disabled={busy || !reason.trim() || !confirmed}
                onClick={() => run('approve')}
              >
                {l[5]}
              </Button>
            )}
            {canCancel && (
              <Button
                variant="outline"
                disabled={busy || !reason.trim() || !confirmed}
                onClick={() => run('cancel')}
              >
                {l[6]}
              </Button>
            )}
            {canProposeRevocation && (
              <Button
                variant="outline"
                disabled={busy || !reason.trim() || !confirmed}
                onClick={() => run('revocation.propose')}
              >
                {r[0]}
              </Button>
            )}
            {canApproveRevocation && (
              <Button
                disabled={busy || !reason.trim() || !confirmed}
                onClick={() => run('revocation.approve')}
              >
                {r[1]}
              </Button>
            )}
            {canCancelRevocation && (
              <Button
                variant="outline"
                disabled={busy || !reason.trim() || !confirmed}
                onClick={() => run('revocation.cancel')}
              >
                {r[2]}
              </Button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{l[9]}</p>}
    </section>
  );
}
