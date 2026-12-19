import { useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { FileCheck2 } from 'lucide-react';
import { z } from 'zod';

import { m } from '@/paraglide/messages.js';
import { DataTable } from '@/components/data-table';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import { money, today } from '../workspace/helpers';
import {
  profileReady,
  type BankExportView,
  type SubmitBankCommand,
} from './types';

export function BatchCreator({
  data,
  busy,
  canCreate,
  submit,
  onCreated,
}: {
  data: BankExportView;
  busy: boolean;
  canCreate: boolean;
  submit: SubmitBankCommand;
  onCreated: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const selectedBasis = useRef(
    new Map<
      string,
      {
        payrollId: string;
        payrollVersion: number;
        beneficiaryId: string;
        beneficiaryVersion: number;
      }
    >()
  );
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const payrolls = data.eligiblePayrolls.filter(
    (row) => row.currency === 'SGD'
  );
  const selectedRows = payrolls.filter((row) => selected.includes(row.id));
  const total = selectedRows.reduce(
    (amount, row) => amount + row.payableCents,
    0
  );
  const visible = payrolls.slice((page - 1) * 10, page * 10);
  const eligible = (row: (typeof payrolls)[number]) =>
    row.payableCents > 0 && !!row.beneficiaryId && row.beneficiaryConfirmed;
  const selectionBasis = (row: (typeof payrolls)[number]) => {
    const beneficiary = data.beneficiaries.find(
      (account) =>
        account.id === row.beneficiaryId &&
        account.personId === row.personId &&
        (account.slot ?? 1) === 1 &&
        account.confirmed
    );
    return (
      beneficiary && {
        payrollId: row.id,
        payrollVersion: row.version,
        beneficiaryId: beneficiary.id,
        beneficiaryVersion: beneficiary.version,
      }
    );
  };
  const readyProfiles = data.profiles.filter(profileReady);
  const form = useForm({
    defaultValues: {
      profileId: readyProfiles[0]?.id || '',
      paymentDate: today(),
      reference: '',
    },
    validators: {
      onSubmit: z.object({
        profileId: z.string().min(1, m['hr.bankExport.profileRequired']()),
        paymentDate: z.string().min(1),
        reference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(100),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      if (
        !selectedRows.length ||
        selectedRows.length !== selected.length ||
        selectedRows.length > 50 ||
        selectedRows.some((row) => !eligible(row))
      ) {
        setError(m['hr.bankExport.selectionHelp']());
        return;
      }
      const expectedRecipients = selectedRows.map((row) =>
        selectedBasis.current.get(row.id)
      );
      if (
        selectedRows.some((row, index) => {
          const current = selectionBasis(row),
            selected = expectedRecipients[index];
          return (
            !current ||
            !selected ||
            current.payrollVersion !== selected.payrollVersion ||
            current.beneficiaryId !== selected.beneficiaryId ||
            current.beneficiaryVersion !== selected.beneficiaryVersion
          );
        })
      ) {
        selectedBasis.current.clear();
        setSelected([]);
        setError(m['hr.bankExport.validationFailed']());
        return;
      }
      try {
        const result = await submit({
          action: 'batch.create',
          ...value,
          reference: value.reference.trim(),
          payrollIds: selectedRows.map((row) => row.id),
          expectedRecipients,
        });
        setSelected([]);
        selectedBasis.current.clear();
        if (result.id) onCreated(result.id);
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.validationFailed']()
        );
      }
    },
  });
  return (
    <section className="bg-card space-y-5 rounded-xl border p-5 md:p-6">
      <div>
        <h2 className="text-xl font-semibold">
          {m['hr.bankExport.createBatch']()}
        </h2>
        <p className="text-muted-foreground mt-2 text-sm leading-6">
          {m['hr.bankExport.createHelp']()}
        </p>
        <p className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm leading-6">
          {m['hr.bankExport.primaryOnlyWarning']()}
        </p>
      </div>
      {!!data.legacyPayrollsNeedReview && (
        <p role="status" className="rounded-lg border p-4 text-sm">
          {m['hr.bankExport.legacyPayrollReview']()} (
          {data.legacyPayrollsNeedReview})
        </p>
      )}
      {!readyProfiles.length && (
        <p className="rounded-lg border border-dashed p-4 text-sm">
          {m['hr.bankExport.profileRequired']()}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
        className="space-y-5"
      >
        <div className="grid gap-4 md:grid-cols-3">
          <form.Field name="profileId">
            {(field) => (
              <label className="space-y-2 text-sm">
                <span>{m['hr.bankExport.payerProfile']()}</span>
                <select
                  className="bg-background w-full min-w-0 rounded-md border p-2.5"
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                  disabled={busy || !canCreate}
                  required
                >
                  <option value="">{m['hr.bankExport.chooseProfile']()}</option>
                  {readyProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.label} · {profile.bankId} · r{profile.revision} ·{' '}
                      {profile.debitAccountMasked}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </form.Field>
          <form.Field name="paymentDate">
            {(field) => (
              <TextField
                field={field}
                label={m['hr.bankExport.paymentDate']()}
                type="date"
                required
                disabled={busy || !canCreate}
              />
            )}
          </form.Field>
          <form.Field name="reference">
            {(field) => (
              <TextField
                field={field}
                label={m['hr.bankExport.reference']()}
                required
                disabled={busy || !canCreate}
              />
            )}
          </form.Field>
        </div>
        <p className="text-muted-foreground text-sm">
          {m['hr.bankExport.dateHelp']()}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !canCreate || !visible.some(eligible)}
            onClick={() => {
              const next = Array.from(
                new Set([
                  ...selected,
                  ...visible.filter(eligible).map((row) => row.id),
                ])
              ).slice(0, 50);
              for (const row of visible)
                if (
                  next.includes(row.id) &&
                  !selectedBasis.current.has(row.id)
                ) {
                  const basis = selectionBasis(row);
                  if (basis) selectedBasis.current.set(row.id, basis);
                }
              setSelected(next);
            }}
          >
            {m['hr.bankExport.selectPage']()}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy || !selected.length}
            onClick={() => {
              selectedBasis.current.clear();
              setSelected([]);
            }}
          >
            {m['hr.bankExport.clearSelection']()}
          </Button>
          <p className="text-muted-foreground text-sm">
            {m['hr.bankExport.selectionHelp']()}
          </p>
        </div>
        <DataTable
          columns={[
            {
              header: m['hr.bankExport.select'](),
              cell: (row) => (
                <input
                  type="checkbox"
                  className="size-4"
                  aria-label={m['hr.bankExport.selectEmployee']({
                    name: row.employeeName,
                  })}
                  checked={selected.includes(row.id)}
                  disabled={
                    busy ||
                    !canCreate ||
                    !eligible(row) ||
                    (!selected.includes(row.id) && selected.length >= 50)
                  }
                  onChange={(event) => {
                    if (event.target.checked) {
                      const basis = selectionBasis(row);
                      if (basis) selectedBasis.current.set(row.id, basis);
                    } else selectedBasis.current.delete(row.id);
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, row.id]
                        : current.filter((id) => id !== row.id)
                    );
                  }}
                />
              ),
            },
            {
              header: m['hr.bankExport.employee'](),
              cell: (row) => (
                <span>
                  {row.employeeName}
                  {data.beneficiaries
                    .filter(
                      (account) =>
                        account.id === row.beneficiaryId &&
                        account.personId === row.personId &&
                        (account.slot ?? 1) === 1
                    )
                    .map((account) => (
                      <small
                        key={account.id}
                        className="text-muted-foreground mt-1 block"
                      >
                        {m['hr.bankExport.accountSlot']({ slot: 1 })} ·{' '}
                        {account.bankBic} · {account.accountMasked}
                      </small>
                    ))}
                  {!row.beneficiaryId ? (
                    <small className="text-destructive mt-1 block">
                      {m['hr.bankExport.missingBeneficiary']()}
                    </small>
                  ) : (
                    !row.beneficiaryConfirmed && (
                      <small className="text-destructive mt-1 block">
                        {m['hr.bankExport.unconfirmedBeneficiary']()}
                      </small>
                    )
                  )}
                </span>
              ),
            },
            { header: m['hr.bankExport.period'](), cell: (row) => row.period },
            {
              header: m['hr.bankExport.approvedNet'](),
              cell: (row) => money(row.netCents),
            },
            {
              header: m['hr.bankExport.actualPaid'](),
              cell: (row) => money(row.paidCents),
            },
            {
              header: m['hr.bankExport.reserved'](),
              cell: (row) => money(row.reservedCents),
            },
            {
              header: m['hr.bankExport.available'](),
              cell: (row) => <strong>{money(row.payableCents)}</strong>,
            },
          ]}
          data={visible}
          total={payrolls.length}
          page={page}
          pageSize={10}
          onPageChange={setPage}
          rowKey={(row) => row.id}
          emptyText={m['hr.bankExport.noPayrolls']()}
        />
        <div
          className="bg-muted/40 flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
          aria-live="polite"
        >
          <div>
            <p className="font-medium">
              {m['hr.bankExport.selectedCount']({ count: selectedRows.length })}{' '}
              · {money(total)}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {m['hr.bankExport.serverValidation']()}
            </p>
          </div>
          <Button
            type="submit"
            disabled={
              busy ||
              !canCreate ||
              !readyProfiles.length ||
              !selectedRows.length
            }
          >
            <FileCheck2 />
            {m['hr.bankExport.previewBatch']()}
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
