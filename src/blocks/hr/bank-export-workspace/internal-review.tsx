import { Download } from 'lucide-react';

import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import {
  INTERNAL_REVIEW_MAX_ROWS,
  internalPaymentReviewXlsx,
} from './internal-review-xlsx';
import type { BankExportView } from './types';

export function InternalReview({
  data,
  companyName,
  companyId,
  fetchedAt,
  busy,
}: {
  data: BankExportView;
  companyName: string;
  companyId: string;
  fetchedAt: number;
  busy: boolean;
}) {
  const rows = data.eligiblePayrolls.filter((p) => p.payableCents > 0);
  function download() {
    const content = internalPaymentReviewXlsx({
      company: companyName,
      companyId,
      fetchedAt: new Date(fetchedAt).toISOString(),
      title: m['hr.bankExport.internalReview'](),
      disclaimer: m['hr.bankExport.internalReviewWarning'](),
      headers: [
        m['hr.bankExport.internalPayrollId'](),
        m['hr.bankExport.internalEmployeeCode'](),
        m['hr.bankExport.employee'](),
        m['hr.bankExport.period'](),
        m['hr.bankExport.currency'](),
        m['hr.bankExport.approvedNet'](),
        m['hr.bankExport.actualPaid'](),
        m['hr.bankExport.reserved'](),
        m['hr.bankExport.available'](),
      ],
      payrolls: rows,
      people: data.people,
    });
    const href = URL.createObjectURL(
      new Blob([Uint8Array.from(content).buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
    );
    const link = document.createElement('a');
    link.href = href;
    link.download = 'internal-payment-review.xlsx';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 md:p-6">
      <h2 className="text-xl font-semibold">
        {m['hr.bankExport.internalReview']()}
      </h2>
      <p className="text-muted-foreground text-sm leading-6">
        {m['hr.bankExport.internalReviewWarning']()}
      </p>
      <p className="text-sm">
        {m['hr.bankExport.internalReviewCount']({ count: rows.length })}
      </p>
      <p className="text-muted-foreground text-xs">
        {m['hr.bankExport.internalReviewFetched']({
          time: new Date(fetchedAt).toLocaleString(getLocale()),
        })}
      </p>
      {rows.length > INTERNAL_REVIEW_MAX_ROWS && (
        <p role="alert" className="text-destructive text-sm">
          {m['hr.bankExport.internalReviewTooLarge']()}
        </p>
      )}
      <Button
        variant="outline"
        onClick={download}
        disabled={
          busy || !rows.length || rows.length > INTERNAL_REVIEW_MAX_ROWS
        }
      >
        <Download />
        {m['hr.bankExport.internalReviewDownload']()}
      </Button>
    </section>
  );
}
