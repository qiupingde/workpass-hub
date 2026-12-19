import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import { money, today } from '../workspace/helpers';
import { bankTextMax } from './limits';
import type { BankBatch, SubmitBankCommand } from './types';

export function SubmissionForm({
  batch,
  busy,
  submit,
}: {
  batch: BankBatch;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [error, setError] = useState('');
  const form = useForm({
    defaultValues: {
      bankReference: '',
      evidenceReference: '',
      confirmed: false,
    },
    validators: {
      onSubmit: z.object({
        bankReference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        evidenceReference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        confirmed: z.literal(true, {
          error: m['hr.bankExport.submitConfirmation'](),
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await submit({
          action: 'batch.recordSubmission',
          id: batch.id,
          version: batch.version,
          bankReference: value.bankReference.trim(),
          evidenceReference: value.evidenceReference.trim(),
        });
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
    <form
      className="space-y-4 border-t pt-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3 className="font-semibold">{m['hr.bankExport.recordSubmission']()}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.Field name="bankReference">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.bankReference']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="evidenceReference">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.evidenceReference']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
      </div>
      <form.Field name="confirmed">
        {(field) => (
          <label className="flex items-start gap-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              checked={field.state.value}
              onChange={(event) => field.handleChange(event.target.checked)}
              disabled={busy}
            />
            <span>{m['hr.bankExport.submitConfirmation']()}</span>
          </label>
        )}
      </form.Field>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <form.Subscribe selector={(state) => state.values.confirmed}>
        {(confirmed) => (
          <Button type="submit" variant="outline" disabled={busy || !confirmed}>
            {m['hr.bankExport.recordSubmission']()}
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
}

export function CancelForm({
  batch,
  busy,
  submit,
}: {
  batch: BankBatch;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [disposition, setDisposition] = useState(
    ['submitted', 'cancelled'].includes(batch.status)
      ? 'bank_cancelled'
      : 'not_submitted'
  );
  const [confirmed, setConfirmed] = useState(false);
  return (
    <details className="rounded-lg border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        {m['hr.bankExport.cancelBatch']()}
      </summary>
      <p className="text-muted-foreground mt-3 leading-6">
        {m['hr.bankExport.cancelHelp']()}
      </p>
      <label className="mt-3 block space-y-2">
        <span>{m['hr.bankExport.reason']()}</span>
        <input
          className="bg-background w-full rounded-md border p-2.5"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={bankTextMax}
          disabled={busy}
        />
      </label>
      {batch.status !== 'prepared' && (
        <>
          <label className="mt-3 block space-y-2">
            <span>{m['hr.bankExport.bankDisposition']()}</span>
            <select
              className="bg-background w-full rounded-md border p-2.5"
              value={disposition}
              onChange={(event) => setDisposition(event.target.value)}
              disabled={busy}
            >
              {batch.status === 'exported' && (
                <option value="not_submitted">
                  {m['hr.bankExport.notSubmitted']()}
                </option>
              )}
              <option value="bank_cancelled">
                {m['hr.bankExport.bankCancelled']()}
              </option>
            </select>
          </label>
          <label className="mt-3 block space-y-2">
            <span>{m['hr.bankExport.evidenceReference']()}</span>
            <input
              className="bg-background w-full rounded-md border p-2.5"
              value={evidence}
              onChange={(event) => setEvidence(event.target.value)}
              maxLength={bankTextMax}
              disabled={busy}
            />
          </label>
        </>
      )}
      <label className="mt-4 flex items-start gap-3 leading-6">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          disabled={busy}
        />
        <span>{m['hr.bankExport.cancelConfirmation']()}</span>
      </label>
      <Button
        className="mt-4"
        variant="outline"
        disabled={
          busy ||
          !reason.trim() ||
          !confirmed ||
          (batch.status !== 'prepared' && !evidence.trim())
        }
        onClick={() =>
          void submit({
            action: 'batch.cancel',
            id: batch.id,
            version: batch.version,
            reason: reason.trim(),
            ...(batch.status !== 'prepared'
              ? {
                  bankDisposition: disposition,
                  evidenceReference: evidence.trim(),
                }
              : {}),
          }).catch(() => {})
        }
      >
        {m['hr.bankExport.cancelBatch']()}
      </Button>
    </details>
  );
}

export function ReconcileForm({
  batch,
  busy,
  submit,
}: {
  batch: BankBatch;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const items = batch.items.filter((item) => item.status === 'reserved');
  const [error, setError] = useState('');
  const form = useForm({
    defaultValues: {
      itemId: items[0]?.id || '',
      paidOn: today(),
      bankReference: '',
      evidenceReference: '',
      confirmed: false,
    },
    validators: {
      onSubmit: z.object({
        itemId: z.string().min(1),
        paidOn: z.string().min(1),
        bankReference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        evidenceReference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        confirmed: z.literal(true, {
          error: m['hr.bankExport.reconcileConfirmation'](),
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      const item = items.find((row) => row.id === value.itemId);
      if (!item) {
        setError(m['hr.bankExport.validationFailed']());
        return;
      }
      try {
        await submit({
          action: 'batch.reconcileItem',
          id: batch.id,
          version: batch.version,
          itemId: item.id,
          itemVersion: item.version,
          paidOn: value.paidOn,
          bankReference: value.bankReference.trim(),
          evidenceReference: value.evidenceReference.trim(),
        });
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.validationFailed']()
        );
      }
    },
  });
  if (!items.length) return null;
  return (
    <form
      className="space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3 className="font-semibold">{m['hr.bankExport.reconcileTitle']()}</h3>
      <p className="text-muted-foreground text-sm leading-6">
        {m['hr.bankExport.reconcileHelp']()}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.Field name="itemId">
          {(field) => (
            <label className="space-y-2 text-sm">
              <span>{m['hr.bankExport.employee']()}</span>
              <select
                className="bg-background w-full min-w-0 rounded-md border p-2.5"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
                disabled={busy}
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.employeeName} · {item.accountMasked} ·{' '}
                    {money(item.amountCents)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </form.Field>
        <form.Field name="paidOn">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.actualPaidOn']()}
              type="date"
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="bankReference">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.bankReference']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="evidenceReference">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.evidenceReference']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
      </div>
      <form.Field name="confirmed">
        {(field) => (
          <label className="flex items-start gap-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              checked={field.state.value}
              onChange={(event) => field.handleChange(event.target.checked)}
              disabled={busy}
            />
            <span>{m['hr.bankExport.reconcileConfirmation']()}</span>
          </label>
        )}
      </form.Field>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <form.Subscribe selector={(state) => state.values.confirmed}>
        {(confirmed) => (
          <Button type="submit" disabled={busy || !confirmed}>
            {m['hr.bankExport.recordActualPayment']()}
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
}

export function ReopenReconciliationForm({
  batch,
  busy,
  submit,
}: {
  batch: BankBatch;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const items = batch.items.filter((item) => item.status === 'posted');
  const [error, setError] = useState('');
  const form = useForm({
    defaultValues: {
      itemId: items[0]?.id || '',
      occurredOn: today(),
      reason: '',
      correctionEvidenceReference: '',
      confirmed: false,
    },
    validators: {
      onSubmit: z.object({
        itemId: z.string().min(1),
        occurredOn: z.string().min(1),
        reason: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        correctionEvidenceReference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        confirmed: z.literal(true, {
          error: m['hr.bankExport.reopenConfirmation'](),
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      const item = items.find((row) => row.id === value.itemId);
      if (!item) {
        setError(m['hr.bankExport.validationFailed']());
        return;
      }
      try {
        await submit({
          action: 'batch.reopenReconciliation',
          id: batch.id,
          version: batch.version,
          itemId: item.id,
          itemVersion: item.version,
          occurredOn: value.occurredOn,
          reason: value.reason.trim(),
          evidenceReference: value.correctionEvidenceReference.trim(),
        });
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.validationFailed']()
        );
      }
    },
  });
  if (!items.length) return null;
  return (
    <details className="rounded-lg border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        {m['hr.bankExport.reopenTitle']()}
      </summary>
      <p className="text-muted-foreground mt-3 leading-6">
        {m['hr.bankExport.reopenHelp']()}
      </p>
      <form
        className="mt-4 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="itemId">
          {(field) => (
            <label className="block space-y-2">
              <span>{m['hr.bankExport.employee']()}</span>
              <select
                className="bg-background w-full min-w-0 rounded-md border p-2.5"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
                disabled={busy}
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.employeeName} · {item.accountMasked} ·{' '}
                    {money(item.amountCents)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </form.Field>
        <form.Field name="occurredOn">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.correctionDate']()}
              type="date"
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="reason">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.reason']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="correctionEvidenceReference">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.evidenceReference']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="confirmed">
          {(field) => (
            <label className="flex items-start gap-3 leading-6">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0"
                checked={field.state.value}
                onChange={(event) => field.handleChange(event.target.checked)}
                disabled={busy}
              />
              <span>{m['hr.bankExport.reopenConfirmation']()}</span>
            </label>
          )}
        </form.Field>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <form.Subscribe selector={(state) => state.values.confirmed}>
          {(confirmed) => (
            <Button
              type="submit"
              variant="outline"
              disabled={busy || !confirmed}
            >
              {m['hr.bankExport.reopenTitle']()}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </details>
  );
}

type BankOutcome = 'bank_rejected' | 'bank_returned';

/** One item's bank result: a rejection of an unpaid instruction, or a return of posted money. */
export function BankOutcomeForm({
  batch,
  busy,
  submit,
}: {
  batch: BankBatch;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const candidates = (outcome: BankOutcome) =>
    batch.items.filter(
      (item) =>
        item.status === (outcome === 'bank_returned' ? 'posted' : 'reserved')
    );
  const initial: BankOutcome = candidates('bank_rejected').length
    ? 'bank_rejected'
    : 'bank_returned';
  const [error, setError] = useState('');
  const form = useForm({
    defaultValues: {
      outcome: initial as BankOutcome,
      itemId: candidates(initial)[0]?.id || '',
      occurredOn: today(),
      reason: '',
      outcomeEvidenceReference: '',
      confirmed: false,
    },
    validators: {
      onSubmit: z.object({
        outcome: z.enum(['bank_rejected', 'bank_returned']),
        itemId: z.string().min(1, m['hr.bankExport.required']()),
        occurredOn: z.string().min(1),
        reason: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        outcomeEvidenceReference: z
          .string()
          .trim()
          .min(1, m['hr.bankExport.required']())
          .max(bankTextMax),
        confirmed: z.literal(true, {
          error: m['hr.bankExport.outcomeConfirmation'](),
        }),
      }),
    },
    onSubmit: async ({ value }) => {
      const item = candidates(value.outcome).find(
        (row) => row.id === value.itemId
      );
      if (!item) {
        setError(m['hr.bankExport.validationFailed']());
        return;
      }
      try {
        await submit({
          action: 'batch.releaseItem',
          id: batch.id,
          version: batch.version,
          itemId: item.id,
          itemVersion: item.version,
          outcome: value.outcome,
          occurredOn: value.occurredOn,
          reason: value.reason.trim(),
          evidenceReference: value.outcomeEvidenceReference.trim(),
        });
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.validationFailed']()
        );
      }
    },
  });
  if (
    !candidates('bank_rejected').length &&
    !candidates('bank_returned').length
  )
    return null;
  return (
    <details className="rounded-lg border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        {m['hr.bankExport.outcomeTitle']()}
      </summary>
      <p className="text-muted-foreground mt-3 leading-6">
        {m['hr.bankExport.outcomeHelp']()}
      </p>
      <form
        className="mt-4 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="outcome">
          {(field) => (
            <label className="block space-y-2">
              <span>{m['hr.bankExport.outcomeLabel']()}</span>
              <select
                className="bg-background w-full min-w-0 rounded-md border p-2.5"
                value={field.state.value}
                onChange={(event) => {
                  const next = event.target.value as BankOutcome;
                  field.handleChange(next);
                  form.setFieldValue('itemId', candidates(next)[0]?.id || '');
                }}
                disabled={busy}
              >
                <option value="bank_rejected">
                  {m['hr.bankExport.outcome.bankRejected']()}
                </option>
                <option value="bank_returned">
                  {m['hr.bankExport.outcome.bankReturned']()}
                </option>
              </select>
            </label>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.outcome}>
          {(outcome) => (
            <form.Field name="itemId">
              {(field) => (
                <label className="block space-y-2">
                  <span>{m['hr.bankExport.employee']()}</span>
                  <select
                    className="bg-background w-full min-w-0 rounded-md border p-2.5"
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                    disabled={busy}
                  >
                    {candidates(outcome).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.employeeName} · {item.accountMasked} ·{' '}
                        {money(item.amountCents)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </form.Field>
          )}
        </form.Subscribe>
        <form.Field name="occurredOn">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.outcomeDate']()}
              type="date"
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="reason">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.reason']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="outcomeEvidenceReference">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.evidenceReference']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="confirmed">
          {(field) => (
            <label className="flex items-start gap-3 leading-6">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0"
                checked={field.state.value}
                onChange={(event) => field.handleChange(event.target.checked)}
                disabled={busy}
              />
              <span>{m['hr.bankExport.outcomeConfirmation']()}</span>
            </label>
          )}
        </form.Field>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <form.Subscribe selector={(state) => state.values.confirmed}>
          {(confirmed) => (
            <Button
              type="submit"
              variant="outline"
              disabled={busy || !confirmed}
            >
              {m['hr.bankExport.recordOutcome']()}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </details>
  );
}
