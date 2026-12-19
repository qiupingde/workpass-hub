import { useEffect, useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleMinus,
  Copy,
  LockKeyhole,
} from 'lucide-react';
import { z } from 'zod';

import { tDynamic } from '@/core/i18n/dynamic';
import { ApiError } from '@/lib/api-client';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import {
  ConflictNotice,
  ErrorNotice,
  hr,
  permissionLabel,
  Section,
  tt,
} from './common';
import type { TemplatePreview, TenantTemplate } from './types';
import { useTemplateWrite } from './use-templates';

export function TemplatePermissions({
  template,
}: {
  template: TenantTemplate;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {template.roles.map((role) => (
        <details
          key={role.role}
          className="border-border rounded-xl border p-3"
        >
          <summary className="cursor-pointer text-sm font-medium">
            {hr('role.' + role.role)}{' '}
            <span className="text-muted-foreground">
              ({role.permissions.length})
            </span>
          </summary>
          <ul className="mt-3 space-y-2 text-sm">
            {[
              ...new Set([
                ...role.permissions,
                ...(role.editablePermissions ?? []),
              ]),
            ].map((permission) => (
              <li
                key={permission}
                className="flex items-start gap-2 break-words"
              >
                {role.lockedPermissions?.includes(permission) ? (
                  <LockKeyhole
                    className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                ) : role.permissions.includes(permission) ? (
                  <Check
                    className="text-primary mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <CircleMinus
                    className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {permissionLabel(permission)}
                  {!role.permissions.includes(permission) && (
                    <span className="text-muted-foreground">
                      {' '}
                      · {tt('not_enabled')}
                    </span>
                  )}
                  {role.lockedPermissions?.includes(permission) && (
                    <span className="text-muted-foreground">
                      {' '}
                      · {tt('inherent')}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

export function CompanyDetails({
  userId,
  template,
  onBack,
  onCreated,
}: {
  userId: string;
  template: TenantTemplate;
  onBack: () => void;
  onCreated: (id: string) => void;
}) {
  const write = useTemplateWrite<{ id: string }>(userId);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const form = useForm({
    defaultValues: {
      name: '',
      uen: '',
      cpfNumber: '',
      publicCode: '',
      directoryEnabled: false,
    },
    validators: {
      onSubmit: z
        .object({
          name: z
            .string()
            .trim()
            .min(1, tt('name_required'))
            .max(160, tt('name_too_long')),
          uen: z.string().trim().max(60, tt('uen_too_long')),
          cpfNumber: z.string().trim().max(80, tt('cpf_too_long')),
          publicCode: z
            .string()
            .trim()
            .toUpperCase()
            .refine(
              (value) =>
                value === '' || /^[A-Z0-9][A-Z0-9-]{2,31}$/.test(value),
              tt('public_code_format')
            ),
          directoryEnabled: z.boolean(),
        })
        .refine((value) => !value.directoryEnabled || !!value.publicCode, {
          message: tt('public_code_required'),
          path: ['publicCode'],
        }),
    },
    onSubmit: async ({ value }) => {
      try {
        const result = await write.mutateAsync({
          action: 'company.create',
          data: {
            ...value,
            templateId: template.id,
            templateVersion: template.version,
          },
        });
        if (active.current) onCreated(result.id);
      } catch {
        /* Keep entered identity and retry key after a rejected/lost response. */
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
      <ErrorNotice error={write.error} />
      <fieldset
        disabled={write.isPending}
        className="grid min-w-0 gap-4 sm:grid-cols-2"
      >
        <div className="sm:col-span-2">
          <form.Field name="name">
            {(field) => (
              <TextField
                field={field}
                label={hr('field.companyName')}
                required
                autoComplete="organization"
              />
            )}
          </form.Field>
        </div>
        <form.Field name="uen">
          {(field) => <TextField field={field} label={hr('field.uen')} />}
        </form.Field>
        <form.Field name="cpfNumber">
          {(field) => <TextField field={field} label={hr('field.cpfNumber')} />}
        </form.Field>
        <form.Field name="publicCode">
          {(field) => (
            <TextField
              field={field}
              label={tt('public_code')}
              autoComplete="off"
            />
          )}
        </form.Field>
        <form.Field name="directoryEnabled">
          {(field) => (
            <label className="flex items-start gap-3 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="accent-primary mt-1 shrink-0"
                checked={field.state.value}
                onChange={(event) => field.handleChange(event.target.checked)}
              />
              <span>{tt('enable_directory')}</span>
            </label>
          )}
        </form.Field>
        <p className="text-muted-foreground text-sm sm:col-span-2">
          {tt('public_code_help')}
        </p>
      </fieldset>
      <p className="text-muted-foreground text-sm leading-6">
        {tt('create_help')}
      </p>
      <p className="text-muted-foreground text-sm leading-6">
        {hr('faceDefaultCompanyHelp')}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          disabled={write.isPending}
        >
          <ChevronLeft aria-hidden="true" />
          {tt('back')}
        </Button>
        <Button type="submit" disabled={write.isPending}>
          <Copy aria-hidden="true" />
          {write.isPending ? tt('creating') : tt('create_company')}
        </Button>
      </div>
    </form>
  );
}

export function TemplateWizard({
  userId,
  companyId,
  companyVersion,
  catalog,
  onCompanyCreated,
}: {
  userId: string;
  companyId?: string;
  companyVersion?: number;
  catalog: TenantTemplate[];
  onCompanyCreated: (id: string) => void;
}) {
  const [selectedId, setSelectedId] = useState(catalog[0]?.id ?? '');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [preview, setPreview] = useState<TemplatePreview>();
  const [applied, setApplied] = useState(false);
  const previewWrite = useTemplateWrite<TemplatePreview>(userId, companyId);
  const applyWrite = useTemplateWrite(userId, companyId);
  const selected = catalog.find((template) => template.id === selectedId);
  const conflict =
    !!companyId &&
    !!preview &&
    (preview.companyVersion !== companyVersion ||
      (applyWrite.error instanceof ApiError &&
        applyWrite.error.httpStatus === 409));
  const pending = previewWrite.isPending || applyWrite.isPending;
  const showPreview = async () => {
    if (!selected || pending) return;
    setApplied(false);
    applyWrite.reset();
    if (!companyId) {
      setPreview({
        template: selected,
        companyVersion: 0,
        rolesToCreate: selected.roles.map((role) => role.role),
        rolesPreserved: [],
      });
      setStep(2);
      return;
    }
    try {
      setPreview(
        await previewWrite.mutateAsync({
          action: 'template.preview',
          data: { templateId: selected.id, templateVersion: selected.version },
        })
      );
      setStep(2);
    } catch {
      /* The selected template remains available to retry. */
    }
  };
  const apply = async () => {
    if (!preview || conflict || pending) return;
    try {
      await applyWrite.mutateAsync({
        action: 'template.apply',
        data: {
          templateId: preview.template.id,
          templateVersion: preview.template.version,
          companyVersion: preview.companyVersion,
        },
      });
      setApplied(true);
      setPreview(undefined);
      setStep(1);
    } catch {
      /* Preserve preview and its version; a conflict requires a fresh preview. */
    }
  };
  return (
    <Section
      title={companyId ? tt('apply_title') : tt('quick_start')}
      description={tt('template_help')}
    >
      <ol
        className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-2 text-sm"
        aria-label={tt('steps')}
      >
        {(companyId ? [1, 2] : [1, 2, 3]).map((item) => (
          <li
            key={item}
            className={step === item ? 'text-primary font-semibold' : ''}
            aria-current={step === item ? 'step' : undefined}
          >
            {item}. {tt('step_' + item)}
          </li>
        ))}
      </ol>
      <ErrorNotice error={previewWrite.error || applyWrite.error} />
      {applied && (
        <p role="status" className="text-primary rounded-xl border p-3 text-sm">
          {tt('applied')}
        </p>
      )}
      {step === 1 && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {catalog.map((template) => (
              <label
                key={template.id}
                className={
                  'flex cursor-pointer items-start gap-3 rounded-xl border p-4 ' +
                  (selectedId === template.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border')
                }
              >
                <input
                  className="accent-primary mt-1 shrink-0"
                  type="radio"
                  name="tenant-template"
                  value={template.id}
                  checked={selectedId === template.id}
                  disabled={pending}
                  onChange={() => {
                    setSelectedId(template.id);
                    setApplied(false);
                  }}
                />
                <span className="min-w-0">
                  <span className="block font-medium">
                    {tDynamic(template.nameKey)}
                  </span>
                  <span className="text-muted-foreground mt-1 block text-sm leading-6">
                    {tDynamic(template.descriptionKey)}
                  </span>
                  <span className="text-muted-foreground mt-2 block text-xs">
                    {tt('version')} {template.version}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <Button
            type="button"
            onClick={() => void showPreview()}
            disabled={!selected || pending}
          >
            {tt('preview')}
            <ChevronRight aria-hidden="true" />
          </Button>
        </>
      )}
      {step === 2 && preview && (
        <div className="space-y-5">
          <div className="bg-muted rounded-xl p-4 text-sm">
            <h3 className="font-semibold">
              {tDynamic(preview.template.nameKey)}
            </h3>
            <p className="mt-2">
              {tt('timezone')}: {preview.template.settings.timezone} ·{' '}
              {tt('currency')}: {preview.template.settings.currency}
            </p>
            <p className="text-muted-foreground mt-2 leading-6">
              {tt('fixed_settings_help')}
            </p>
          </div>
          {companyId && (
            <dl className="grid gap-3 text-sm md:grid-cols-2">
              <div>
                <dt className="font-medium">{tt('roles_to_create')}</dt>
                <dd className="text-muted-foreground mt-1">
                  {preview.rolesToCreate.length
                    ? preview.rolesToCreate
                        .map((role) => hr('role.' + role))
                        .join(' · ')
                    : tt('none')}
                </dd>
              </div>
              <div>
                <dt className="font-medium">{tt('roles_preserved')}</dt>
                <dd className="text-muted-foreground mt-1">
                  {preview.rolesPreserved.length
                    ? preview.rolesPreserved
                        .map((role) => hr('role.' + role))
                        .join(' · ')
                    : tt('none')}
                </dd>
              </div>
            </dl>
          )}
          <p className="text-muted-foreground text-sm leading-6">
            {tt('permission_scope')}
          </p>
          <TemplatePermissions template={preview.template} />
          <p className="text-muted-foreground text-sm leading-6">
            {tt('no_seed')}
          </p>
          {conflict && (
            <ConflictNotice
              onReload={() => void showPreview()}
              pending={pending}
            />
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep(1)}
              disabled={pending}
            >
              <ChevronLeft aria-hidden="true" />
              {tt('back')}
            </Button>
            {companyId ? (
              <Button
                type="button"
                onClick={() => void apply()}
                disabled={pending || conflict}
              >
                <Copy aria-hidden="true" />
                {tt('apply')}
              </Button>
            ) : (
              <Button type="button" onClick={() => setStep(3)}>
                {tt('continue')}
                <ChevronRight aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}
      {step === 3 && preview && (
        <CompanyDetails
          userId={userId}
          template={preview.template}
          onBack={() => setStep(2)}
          onCreated={onCompanyCreated}
        />
      )}
    </Section>
  );
}
