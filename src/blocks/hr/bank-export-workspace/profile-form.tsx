import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { BANK_EXPORT_BANKS } from '@/config/hr/bank-export';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { bankTextMax } from './limits';
import type { BankProfileView, SubmitBankCommand } from './types';

const selectClass =
  'bg-background w-full min-w-0 rounded-md border p-2.5 text-sm';

export function ProfileForm({
  profile,
  busy,
  submit,
}: {
  profile?: BankProfileView;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [error, setError] = useState('');
  const required = m['hr.bankExport.required']();
  const builtin = profile?.uobV304 || profile?.maybankAps;
  const [mode, setMode] = useState(
    profile?.uobV304 ? 'uob' : profile?.maybankAps ? 'maybank' : 'template'
  );
  const [accepted, setAccepted] = useState(false);
  const [encodingConfirmed, setEncodingConfirmed] = useState(false);
  const [approvalBy, setApprovalBy] = useState(
    builtin?.approval.approvedBy || ''
  );
  const [approvalDate, setApprovalDate] = useState(
    builtin?.approval.approvedAt || ''
  );
  const [approvalSource, setApprovalSource] = useState(
    builtin?.approval.source || ''
  );
  const [builtinEvidence, setBuiltinEvidence] = useState(
    builtin?.confirmation.evidenceReference || ''
  );
  const [fileName, setFileName] = useState(profile?.maybankAps?.fileName || '');
  const [creationDate, setCreationDate] = useState(
    profile?.uobV304?.creationDate || ''
  );
  const [sequenceNumber, setSequenceNumber] = useState(
    String(profile?.uobV304?.sequenceNumber ?? '')
  );
  const [serviceType, setServiceType] = useState(
    profile?.uobV304?.serviceType || 'NORMAL'
  );
  const [holidays, setHolidays] = useState(
    profile?.uobV304?.holidays.join('\n') || ''
  );
  const form = useForm({
    defaultValues: {
      bankId: profile?.bankId || 'DBS',
      label: profile?.label || '',
      debitAccount: '',
      debitAccountName: profile?.debitAccountName || '',
      debitBankBic: profile?.debitBankBic || '',
      organisationId: profile?.organisationId || '',
      formatJson: profile?.formatProfile
        ? JSON.stringify(profile.formatProfile, null, 2)
        : '',
      confirmationReference: '',
      companyConfirmed: false,
      enabled: profile?.enabled || false,
    },
    validators: {
      onSubmit: z.object({
        bankId: z.string().min(1, required),
        label: z.string().trim().min(1, required).max(120),
        debitAccount: z.string().max(80),
        debitAccountName: z.string().trim().min(1, required).max(140),
        debitBankBic: z.string().trim().min(1, required).max(20),
        organisationId: z.string().max(100),
        formatJson: z.string().max(100000),
        confirmationReference: z
          .string()
          .trim()
          .min(1, required)
          .max(bankTextMax),
        companyConfirmed: z.boolean(),
        enabled: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      let formatProfile: Record<string, unknown> | undefined;
      try {
        if (mode === 'template' && value.formatJson.trim()) {
          const parsed: unknown = JSON.parse(value.formatJson);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            throw new Error(m['hr.bankExport.invalidJson']());
          formatProfile = parsed as Record<string, unknown>;
        }
        if (
          value.enabled &&
          ((mode === 'template' && !formatProfile) ||
            !value.companyConfirmed ||
            !value.confirmationReference.trim())
        )
          throw new Error(m['hr.bankExport.confirmRequired']());
        if (
          mode !== 'template' &&
          (!accepted ||
            !encodingConfirmed ||
            !approvalBy.trim() ||
            !approvalDate.trim() ||
            !approvalSource.trim() ||
            !builtinEvidence.trim())
        )
          throw new Error(m['hr.bankExport.builtinConfirmationRequired']());
        if (
          (mode === 'uob' && value.bankId !== 'UOB') ||
          (mode === 'maybank' && value.bankId !== 'MAYBANK')
        )
          throw new Error(m['hr.bankExport.modeBankMismatch']());
        if (!profile && !value.debitAccount.trim())
          throw new Error(m['hr.bankExport.accountRequired']());
        await submit({
          action: 'profile.save',
          ...(profile ? { id: profile.id, version: profile.version } : {}),
          bankId: value.bankId,
          label: value.label.trim(),
          ...(value.debitAccount.trim()
            ? { debitAccount: value.debitAccount.trim() }
            : {}),
          debitAccountName: value.debitAccountName.trim(),
          debitBankBic: value.debitBankBic.trim(),
          organisationId: value.organisationId.trim(),
          formatProfile,
          ...(mode === 'maybank'
            ? {
                maybankAps: {
                  formatId: 'maybank-aps-standard-2018-ascii',
                  companyApproved: true,
                  approval: {
                    approvedBy: approvalBy.trim(),
                    approvedAt: approvalDate,
                    source: approvalSource.trim(),
                  },
                  confirmation: {
                    currentChannelAcceptsFormat: true,
                    asciiCrlfConfirmed: true,
                    evidenceReference: builtinEvidence.trim(),
                  },
                  fileName: fileName.trim(),
                },
              }
            : {}),
          ...(mode === 'uob'
            ? {
                legacyUobAcknowledged: true,
                uobV304: {
                  formatId: 'uob-giro-payroll-v3.04-legacy',
                  companyApproved: true,
                  approval: {
                    approvedBy: approvalBy.trim(),
                    approvedAt: approvalDate,
                    source: approvalSource.trim(),
                  },
                  confirmation: {
                    currentChannelAcceptsLegacy: true,
                    recordPadding1055Confirmed: true,
                    evidenceReference: builtinEvidence.trim(),
                  },
                  creationDate,
                  sequenceNumber: Number(sequenceNumber),
                  serviceType,
                  holidays: holidays.split(/\s+/).filter(Boolean),
                },
              }
            : {}),
          companyConfirmed: value.companyConfirmed,
          confirmationReference: value.confirmationReference.trim(),
          enabled: value.enabled,
        });
        form.setFieldValue('debitAccount', '');
        form.setFieldValue('companyConfirmed', false);
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.invalidJson']()
        );
      }
    },
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <form.Field name="bankId">
          {(field) => (
            <label className="space-y-2 text-sm">
              <span>{m['hr.bankExport.bank']()}</span>
              <select
                className={selectClass}
                value={field.state.value}
                onChange={(e) => {
                  field.handleChange(e.target.value);
                  setMode('template');
                  setAccepted(false);
                  setEncodingConfirmed(false);
                }}
                disabled={busy}
              >
                {BANK_EXPORT_BANKS.map((bank) => (
                  <option key={bank.id} value={bank.id}>
                    {bank.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </form.Field>
        <form.Field name="label">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.profileLabel']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="debitAccountName">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.payerName']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <form.Field name="debitBankBic">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.payerBic']()}
              required
              disabled={busy}
            />
          )}
        </form.Field>
        <div className="space-y-2">
          <form.Field name="debitAccount">
            {(field) => (
              <TextField
                field={field}
                label={m['hr.bankExport.payerAccount']()}
                placeholder={profile ? m['hr.bankExport.keepAccount']() : ''}
                autoComplete="off"
                required={!profile}
                disabled={busy}
              />
            )}
          </form.Field>
          {profile && (
            <p className="text-muted-foreground text-xs">
              {m['hr.bankExport.currentAccount']()} {profile.debitAccountMasked}
            </p>
          )}
        </div>
        <form.Field name="organisationId">
          {(field) => (
            <TextField
              field={field}
              label={m['hr.bankExport.organisationId']()}
              disabled={busy}
            />
          )}
        </form.Field>
      </div>
      <p className="text-muted-foreground text-sm">
        {m['hr.bankExport.accountPrivacy']()}
      </p>
      <form.Subscribe selector={(state) => state.values.bankId}>
        {(bankId) => (
          <label className="block space-y-2 text-sm">
            <span>{m['hr.bankExport.formatMode']()}</span>
            <select
              className={selectClass}
              value={mode}
              onChange={(event) => {
                setMode(event.target.value);
                setAccepted(false);
                setEncodingConfirmed(false);
              }}
              disabled={busy}
            >
              <option value="template">
                {m['hr.bankExport.mode.template']()}
              </option>
              {bankId === 'MAYBANK' && (
                <option value="maybank">
                  {m['hr.bankExport.mode.maybank']()}
                </option>
              )}
              {bankId === 'UOB' && (
                <option value="uob">{m['hr.bankExport.mode.uob']()}</option>
              )}
            </select>
          </label>
        )}
      </form.Subscribe>
      {mode === 'template' ? (
        <>
          <form.Field name="formatJson">
            {(field) => (
              <label className="block space-y-2 text-sm">
                <span>{m['hr.bankExport.formatJson']()}</span>
                <Textarea
                  className="min-h-52 font-mono text-xs"
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  maxLength={100000}
                  spellCheck={false}
                  placeholder={m['hr.bankExport.jsonPlaceholder']()}
                  disabled={busy}
                />
              </label>
            )}
          </form.Field>
          <details className="text-muted-foreground rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {m['hr.bankExport.formatGuide']()}
            </summary>
            <p className="mt-3 leading-6">
              {m['hr.bankExport.formatGuideBody']()}
            </p>
            <p className="mt-2 leading-6">{m['hr.bankExport.noSample']()}</p>
          </details>
        </>
      ) : (
        <div className="space-y-4 rounded-lg border p-4">
          <p className="text-sm leading-6">
            {mode === 'uob'
              ? m['hr.bankExport.uobRestriction']()
              : m['hr.bankExport.maybankRestriction']()}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm">
              <span>{m['hr.bankExport.approvalBy']()}</span>
              <input
                className={selectClass}
                value={approvalBy}
                onChange={(event) => setApprovalBy(event.target.value)}
                required
                disabled={busy}
                maxLength={140}
              />
            </label>
            <label className="space-y-2 text-sm">
              <span>{m['hr.bankExport.approvalDate']()}</span>
              <input
                className={selectClass}
                placeholder="YYYY-MM-DDTHH:mm:ss+08:00"
                value={approvalDate}
                onChange={(event) => setApprovalDate(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <label className="space-y-2 text-sm sm:col-span-2">
              <span>{m['hr.bankExport.approvalSource']()}</span>
              <input
                className={selectClass}
                value={approvalSource}
                onChange={(event) => setApprovalSource(event.target.value)}
                required
                disabled={busy}
                maxLength={500}
              />
            </label>
            <label className="space-y-2 text-sm sm:col-span-2">
              <span>{m['hr.bankExport.builtinEvidence']()}</span>
              <input
                className={selectClass}
                value={builtinEvidence}
                onChange={(event) => setBuiltinEvidence(event.target.value)}
                required
                disabled={busy}
                maxLength={500}
              />
            </label>
            {mode === 'maybank' ? (
              <label className="space-y-2 text-sm sm:col-span-2">
                <span>{m['hr.bankExport.approvedFilename']()}</span>
                <input
                  className={selectClass}
                  value={fileName}
                  onChange={(event) => setFileName(event.target.value)}
                  required
                  disabled={busy}
                  maxLength={20}
                />
              </label>
            ) : (
              <>
                <label className="space-y-2 text-sm">
                  <span>{m['hr.bankExport.creationDate']()}</span>
                  <input
                    className={selectClass}
                    type="date"
                    value={creationDate}
                    onChange={(event) => setCreationDate(event.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="space-y-2 text-sm">
                  <span>{m['hr.bankExport.sequenceNumber']()}</span>
                  <input
                    className={selectClass}
                    type="number"
                    min="1"
                    max="99"
                    step="1"
                    value={sequenceNumber}
                    onChange={(event) => setSequenceNumber(event.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
                <label className="space-y-2 text-sm">
                  <span>{m['hr.bankExport.serviceType']()}</span>
                  <select
                    className={selectClass}
                    value={serviceType}
                    onChange={(event) =>
                      setServiceType(event.target.value as 'NORMAL' | 'EXPRESS')
                    }
                    disabled={busy}
                  >
                    <option value="NORMAL">NORMAL</option>
                    <option value="EXPRESS">EXPRESS</option>
                  </select>
                </label>
                <label className="space-y-2 text-sm sm:col-span-2">
                  <span>{m['hr.bankExport.holidays']()}</span>
                  <Textarea
                    value={holidays}
                    onChange={(event) => setHolidays(event.target.value)}
                    placeholder="YYYY-MM-DD"
                    disabled={busy}
                  />
                </label>
              </>
            )}
          </div>
          <label className="flex items-start gap-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
              disabled={busy}
            />
            <span>
              {mode === 'uob'
                ? m['hr.bankExport.confirmUobChannel']()
                : m['hr.bankExport.confirmMaybankChannel']()}
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              checked={encodingConfirmed}
              onChange={(event) => setEncodingConfirmed(event.target.checked)}
              disabled={busy}
            />
            <span>
              {mode === 'uob'
                ? m['hr.bankExport.confirmUobPadding']()
                : m['hr.bankExport.confirmMaybankAscii']()}
            </span>
          </label>
        </div>
      )}
      <form.Field name="confirmationReference">
        {(field) => (
          <TextField
            field={field}
            label={m['hr.bankExport.confirmationReference']()}
            disabled={busy}
          />
        )}
      </form.Field>
      <form.Field name="companyConfirmed">
        {(field) => (
          <label className="flex items-start gap-3 rounded-lg border p-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              checked={field.state.value}
              onChange={(e) => field.handleChange(e.target.checked)}
              disabled={busy}
            />
            <span>{m['hr.bankExport.confirmation']()}</span>
          </label>
        )}
      </form.Field>
      <form.Field name="enabled">
        {(field) => (
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={field.state.value}
              onChange={(e) => field.handleChange(e.target.checked)}
              disabled={busy}
            />
            <span>{m['hr.bankExport.enableProfile']()}</span>
          </label>
        )}
      </form.Field>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {profile
          ? m['hr.bankExport.saveRevision']()
          : m['hr.bankExport.saveProfile']()}
      </Button>
    </form>
  );
}
