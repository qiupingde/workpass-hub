import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';

import { m } from '@/paraglide/messages.js';
import { DataTable } from '@/components/data-table';
import { Button } from '@/components/ui/button';

import { money, stamp } from '../workspace/helpers';
import {
  BankOutcomeForm,
  CancelForm,
  ReconcileForm,
  ReopenReconciliationForm,
  SubmissionForm,
} from './batch-actions';
import { ComparisonForm } from './comparison';
import type { BankBatch, BankExportView, SubmitBankCommand } from './types';

export function batchStatus(status: BankBatch['status']) {
  return {
    prepared: m['hr.bankExport.status.prepared'](),
    exported: m['hr.bankExport.status.exported'](),
    submitted: m['hr.bankExport.status.submitted'](),
    cancelled: m['hr.bankExport.status.cancelled'](),
  }[status];
}

export function BatchHistory({
  companyId,
  data,
  activeId,
  onSelect,
  busy,
  can,
  submit,
  download,
}: {
  companyId: string;
  data: BankExportView;
  activeId: string;
  onSelect: (id: string) => void;
  busy: boolean;
  can: (permission: string) => boolean;
  submit: SubmitBankCommand;
  download: (artifactId: string) => Promise<unknown>;
}) {
  const [itemPage, setItemPage] = useState(1);
  const batch =
    data.batches.find((item) => item.id === activeId) || data.batches[0];
  const profiles = useMemo(
    () => new Map(data.profiles.map((profile) => [profile.id, profile])),
    [data.profiles]
  );
  if (!batch)
    return (
      <p className="text-muted-foreground rounded-xl border border-dashed p-10 text-center">
        {m['hr.bankExport.noBatches']()}
      </p>
    );
  const profile = profiles.get(batch.profileId);
  return (
    <section className="grid items-start gap-5 lg:grid-cols-[17rem_1fr]">
      <nav className="grid gap-2" aria-label={m['hr.bankExport.history']()}>
        {data.batches.map((item) => (
          <button
            key={item.id}
            className={
              'bg-card hover:bg-muted rounded-lg border p-4 text-left text-sm transition-colors ' +
              (item.id === batch.id
                ? 'border-primary ring-primary/20 ring-2'
                : '')
            }
            onClick={() => {
              onSelect(item.id);
              setItemPage(1);
            }}
            disabled={busy}
            aria-current={item.id === batch.id ? 'true' : undefined}
          >
            <span className="block font-medium break-all">
              {item.reference}
            </span>
            <span className="text-muted-foreground mt-1 block">
              {item.bankId} · {item.paymentDate}
            </span>
            <span className="mt-2 flex flex-wrap justify-between gap-2">
              <strong>{money(item.totalAmountCents)}</strong>
              <span>{batchStatus(item.status)}</span>
            </span>
          </button>
        ))}
      </nav>
      <article className="bg-card min-w-0 space-y-5 rounded-xl border p-5 md:p-6">
        <div className="flex flex-wrap justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold break-all">
              {batch.reference}
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">
              {batch.bankId} ·{' '}
              {batch.profileLabel || profile?.label || batch.profileId}{' '}
              {batch.profileRevision || profile?.revision
                ? ' · r' + (batch.profileRevision || profile?.revision)
                : ''}
            </p>
          </div>
          <span className="bg-muted h-fit rounded-full px-3 py-1 text-sm">
            {batchStatus(batch.status)}
          </span>
        </div>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">
              {m['hr.bankExport.total']()}
            </dt>
            <dd className="mt-1 font-semibold">
              {money(batch.totalAmountCents)} ·{' '}
              {m['hr.bankExport.selectedCount']({ count: batch.itemCount })}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {m['hr.bankExport.paymentDate']()}
            </dt>
            <dd className="mt-1">{batch.paymentDate}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {m['hr.bankExport.createdAt']()}
            </dt>
            <dd className="mt-1">{stamp(batch.createdAt)}</dd>
          </div>
        </dl>
        <p className="bg-muted/40 rounded-lg border p-3 text-sm leading-6">
          {m['hr.bankExport.previewHelp']()}
        </p>
        {!!batch.warnings?.length && (
          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {m['hr.bankExport.formatWarnings']()}
            </summary>
            <ul className="text-muted-foreground mt-3 list-disc space-y-2 pl-5 text-xs leading-6">
              {batch.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </details>
        )}
        {(batch.formatId === 'maybank-aps-standard-2018-ascii' ||
          profile?.maybankAps) && (
          <p className="rounded-lg border p-3 text-sm leading-6">
            {m['hr.bankExport.maybankPortalCheck']()}
          </p>
        )}
        {(batch.formatId === 'uob-giro-payroll-v3.04-legacy' ||
          profile?.uobV304) && (
          <p className="rounded-lg border p-3 text-sm leading-6">
            {m['hr.bankExport.uobRestriction']()}
          </p>
        )}
        <div className="flex flex-wrap gap-4 text-sm">
          <p>
            {m['hr.bankExport.actualPaid']()}:{' '}
            <strong>
              {money(
                batch.recordedCents ??
                  batch.items
                    .filter((item) => item.status === 'posted')
                    .reduce((sum, item) => sum + item.amountCents, 0)
              )}
            </strong>
          </p>
          <p>
            {m['hr.bankExport.reserved']()}:{' '}
            <strong>
              {money(
                batch.reservedCents ??
                  batch.items
                    .filter((item) => item.status === 'reserved')
                    .reduce((sum, item) => sum + item.amountCents, 0)
              )}
            </strong>
          </p>
        </div>
        <DataTable
          columns={[
            {
              header: m['hr.bankExport.employee'](),
              cell: (item) => item.employeeName,
            },
            {
              header: m['hr.bankExport.beneficiaryBic'](),
              cell: (item) => item.bankBic,
            },
            {
              header: m['hr.bankExport.beneficiaryAccount'](),
              cell: (item) => item.accountMasked,
            },
            {
              header: m['hr.bankExport.amount'](),
              cell: (item) => money(item.amountCents),
            },
            {
              header: m['hr.bankExport.itemStatus'](),
              cell: (item) =>
                item.status === 'posted'
                  ? m['hr.bankExport.item.posted']()
                  : item.releaseDisposition === 'bank_rejected'
                    ? m['hr.bankExport.item.rejected']()
                    : item.releaseDisposition === 'bank_returned'
                      ? m['hr.bankExport.item.returned']()
                      : item.status === 'released'
                        ? m['hr.bankExport.item.released']()
                        : m['hr.bankExport.item.reserved'](),
            },
          ]}
          data={batch.items.slice((itemPage - 1) * 10, itemPage * 10)}
          total={batch.items.length}
          page={itemPage}
          pageSize={10}
          onPageChange={setItemPage}
          rowKey={(item) => item.id}
        />
        {batch.fileName && (
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <p className="break-all">{batch.fileName}</p>
            <p className="text-muted-foreground font-mono text-xs break-all">
              SHA256 {batch.checksum}
            </p>
          </div>
        )}
        {batch.submittedReference && (
          <p className="text-sm break-all">
            {m['hr.bankExport.bankReference']()}: {batch.submittedReference}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          {batch.status === 'prepared' && can('export') && (
            <Button
              disabled={busy}
              onClick={() =>
                void submit({
                  action: 'batch.export',
                  id: batch.id,
                  version: batch.version,
                })
                  .then((result) =>
                    result.artifactId ? download(result.artifactId) : undefined
                  )
                  .catch(() => {})
              }
            >
              <Download />
              {m['hr.bankExport.exportFile']()}
            </Button>
          )}
          {batch.artifactId &&
            batch.status !== 'cancelled' &&
            can('download') && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void download(batch.artifactId!).catch(() => {})}
              >
                <Download />
                {m['hr.bankExport.downloadAgain']()}
              </Button>
            )}
        </div>
        {batch.status === 'exported' && can('submit') && (
          <SubmissionForm
            key={'submission:' + batch.id + ':' + batch.version}
            batch={batch}
            busy={busy}
            submit={submit}
          />
        )}
        {['submitted', 'cancelled'].includes(batch.status) &&
          can('reconcile') && (
            <ReconcileForm
              key={'reconcile:' + batch.id + ':' + batch.version}
              batch={batch}
              busy={busy}
              submit={submit}
            />
          )}
        {batch.status === 'submitted' &&
          can('reconcile') &&
          can('download') && (
            <ComparisonForm
              key={'comparison:' + batch.id + ':' + batch.version}
              companyId={companyId}
              batchId={batch.id}
              batchItemCount={batch.itemCount}
              batchTotalCents={batch.totalAmountCents}
            />
          )}
        {['submitted', 'cancelled'].includes(batch.status) &&
          can('reconcile') &&
          data.permissions.includes('payment.write') && (
            <ReopenReconciliationForm
              key={'reopen:' + batch.id + ':' + batch.version}
              batch={batch}
              busy={busy}
              submit={submit}
            />
          )}
        {['submitted', 'cancelled'].includes(batch.status) &&
          can('reconcile') &&
          data.permissions.includes('payment.write') && (
            <BankOutcomeForm
              key={'outcome:' + batch.id + ':' + batch.version}
              batch={batch}
              busy={busy}
              submit={submit}
            />
          )}
        {batch.items.some((item) => item.status === 'reserved') &&
          can('cancel') && (
            <CancelForm
              key={'cancel:' + batch.id + ':' + batch.version}
              batch={batch}
              busy={busy}
              submit={submit}
            />
          )}
      </article>
    </section>
  );
}
