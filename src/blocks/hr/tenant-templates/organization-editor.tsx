import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { Plus, Users } from 'lucide-react';
import { z } from 'zod';

import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { ApiError } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

import {
  ConflictNotice,
  ErrorNotice,
  hr,
  Section,
  selectClass,
  tt,
} from './common';
import type {
  OrganizationKind,
  OrganizationUnit,
  PersonOrganization,
  TemplateWorkspaceData,
} from './types';
import { useTemplateWrite } from './use-templates';

function UnitEditor({
  userId,
  companyId,
  unit,
  canTranslate,
  onSaved,
}: {
  userId: string;
  companyId: string;
  unit?: OrganizationUnit;
  canTranslate: boolean;
  onSaved: () => void;
}) {
  const [baseVersion, setBaseVersion] = useState(unit?.version ?? 0);
  const [translations, setTranslations] = useState<
    Partial<Record<AppLocale, string>>
  >(unit?.nameTranslations ?? {});
  const write = useTemplateWrite(userId, companyId);
  const form = useForm({
    defaultValues: {
      name: unit?.name ?? '',
      kind: unit?.kind ?? ('department' as OrganizationKind),
      active: unit?.active ?? true,
    },
    validators: {
      onSubmit: z.object({
        name: z
          .string()
          .trim()
          .min(1, tt('name_required'))
          .max(120, tt('unit_name_too_long')),
        kind: z.enum(['department', 'position', 'group']),
        active: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await write.mutateAsync({
          action: 'organization.unit.save',
          data: {
            ...value,
            id: unit?.id,
            version: baseVersion,
            ...(canTranslate
              ? {
                  nameTranslations: Object.fromEntries(
                    Object.entries(translations)
                      .map(([locale, name]) => [locale, name?.trim()])
                      .filter(([, name]) => name)
                  ),
                }
              : {}),
          },
        });
        onSaved();
      } catch {
        /* Keep original version and edits to explain a conflict. */
      }
    },
  });
  const conflict =
    (unit?.version ?? 0) !== baseVersion ||
    (write.error instanceof ApiError && write.error.httpStatus === 409);
  return (
    <form
      className="space-y-4 rounded-xl border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3 className="font-medium">{unit ? tt('edit_unit') : tt('new_unit')}</h3>
      <ErrorNotice error={write.error} />
      {conflict && (
        <ConflictNotice
          onReload={() => {
            setBaseVersion(unit?.version ?? 0);
            setTranslations(unit?.nameTranslations ?? {});
            form.reset({
              name: unit?.name ?? '',
              kind: unit?.kind ?? 'department',
              active: unit?.active ?? true,
            });
            write.reset();
          }}
          pending={write.isPending}
        />
      )}
      <fieldset
        className="min-w-0 space-y-4"
        disabled={write.isPending || conflict}
      >
        <form.Field name="kind">
          {(field) => (
            <label className="block text-sm font-medium">
              <span className="mb-2 block">{tt('unit_kind')}</span>
              <select
                className={selectClass}
                value={field.state.value}
                disabled={!!unit}
                onChange={(event) =>
                  field.handleChange(event.target.value as OrganizationKind)
                }
              >
                {(['department', 'position', 'group'] as const).map((kind) => (
                  <option key={kind} value={kind}>
                    {tt(kind)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </form.Field>
        <form.Field name="name">
          {(field) => (
            <TextField field={field} label={hr('field.name')} required />
          )}
        </form.Field>
        {canTranslate && (
          <details className="rounded-lg border p-4">
            <summary className="cursor-pointer font-medium">
              {tt('unit_name_translations')}
            </summary>
            <p className="text-muted-foreground mt-2 text-sm">
              {hr('leaveManagement.policyNameTranslationsHint')}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {supportedLocales.map((locale) => (
                <label key={locale} className="block text-sm font-medium">
                  <span className="mb-2 block">{localeNames[locale]}</span>
                  <input
                    className={selectClass}
                    maxLength={120}
                    value={translations[locale] ?? ''}
                    onChange={(event) =>
                      setTranslations((old) => ({
                        ...old,
                        [locale]: event.target.value,
                      }))
                    }
                  />
                </label>
              ))}
            </div>
          </details>
        )}
        <form.Field name="active">
          {(field) => (
            <label className="flex items-start gap-3 text-sm">
              <input
                className="accent-primary mt-1 shrink-0"
                type="checkbox"
                checked={field.state.value}
                onChange={(event) => field.handleChange(event.target.checked)}
              />
              <span>{tt('unit_active')}</span>
            </label>
          )}
        </form.Field>
        <p className="text-muted-foreground text-sm leading-6">
          {tt('inactive_help')}
        </p>
        <Button type="submit">{tt('save_unit')}</Button>
      </fieldset>
    </form>
  );
}

const emptyProfile = (personId: string): PersonOrganization => ({
  personId,
  version: 0,
  departmentId: null,
  positionId: null,
  groupIds: [],
});

function PersonEditor({
  userId,
  companyId,
  personId,
  profile,
  data,
}: {
  userId: string;
  companyId: string;
  personId: string;
  profile?: PersonOrganization;
  data: TemplateWorkspaceData;
}) {
  const [base, setBase] = useState(profile ?? emptyProfile(personId));
  const [saved, setSaved] = useState(false);
  const write = useTemplateWrite<PersonOrganization>(userId, companyId);
  const form = useForm({
    defaultValues: {
      departmentId: base.departmentId ?? '',
      positionId: base.positionId ?? '',
      groupIds: base.groupIds,
    },
    onSubmit: async ({ value }) => {
      try {
        const result = await write.mutateAsync({
          action: 'organization.person.save',
          data: {
            personId,
            version: base.version,
            departmentId: value.departmentId || null,
            positionId: value.positionId || null,
            groupIds: value.groupIds,
          },
        });
        setBase(result);
        setSaved(true);
      } catch {
        /* Preserve authoritative profile version and entered changes. */
      }
    },
  });
  const conflict =
    (profile?.version ?? 0) !== base.version ||
    (write.error instanceof ApiError && write.error.httpStatus === 409);
  const reset = () => {
    const latest = profile ?? emptyProfile(personId);
    setBase(latest);
    form.reset({
      departmentId: latest.departmentId ?? '',
      positionId: latest.positionId ?? '',
      groupIds: latest.groupIds,
    });
    setSaved(false);
    write.reset();
  };
  return (
    <form
      className="space-y-4 rounded-xl border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <ErrorNotice error={write.error} />
      {conflict && (
        <ConflictNotice onReload={reset} pending={write.isPending} />
      )}
      {saved && (
        <p role="status" className="text-primary text-sm">
          {hr('saved')}
        </p>
      )}
      <fieldset
        className="grid min-w-0 gap-4 sm:grid-cols-2"
        disabled={write.isPending || conflict}
      >
        {(['departmentId', 'positionId'] as const).map((name) => {
          const options =
            name === 'departmentId'
              ? (data.organization?.departments ?? [])
              : (data.organization?.positions ?? []);
          return (
            <form.Field key={name} name={name}>
              {(field) => (
                <label className="block text-sm font-medium">
                  <span className="mb-2 block">
                    {tt(name === 'departmentId' ? 'department' : 'position')}
                  </span>
                  <select
                    className={selectClass}
                    value={field.state.value}
                    onChange={(event) => {
                      field.handleChange(event.target.value);
                      setSaved(false);
                    }}
                  >
                    <option value="">{tt('not_assigned')}</option>
                    {field.state.value &&
                      !options.some(
                        (option) => option.id === field.state.value
                      ) && (
                        <option value={field.state.value} disabled>
                          {tt('inactive_selection')}
                        </option>
                      )}
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {configuredText(
                          option.name,
                          option.nameTranslations,
                          getLocale()
                        )}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </form.Field>
          );
        })}
        <form.Field name="groupIds">
          {(field) => (
            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="mb-3 text-sm font-medium">
                {tt('groups')}
              </legend>
              {!data.organization?.groups.length && (
                <p className="text-muted-foreground text-sm">
                  {tt('no_groups')}
                </p>
              )}
              {(data.organization?.groups ?? []).map((group) => (
                <label
                  key={group.id}
                  className="flex items-start gap-3 text-sm"
                >
                  <input
                    className="accent-primary mt-1 shrink-0"
                    type="checkbox"
                    checked={field.state.value.includes(group.id)}
                    onChange={(event) => {
                      field.handleChange(
                        event.target.checked
                          ? [...field.state.value, group.id]
                          : field.state.value.filter((id) => id !== group.id)
                      );
                      setSaved(false);
                    }}
                  />
                  <span>
                    {configuredText(
                      group.name,
                      group.nameTranslations,
                      getLocale()
                    )}
                  </span>
                </label>
              ))}
              {field.state.value
                .filter(
                  (id) =>
                    !(data.organization?.groups ?? []).some(
                      (group) => group.id === id
                    )
                )
                .map((id) => (
                  <label key={id} className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="accent-primary mt-1 shrink-0"
                      checked
                      onChange={() => {
                        field.handleChange(
                          field.state.value.filter((value) => value !== id)
                        );
                        setSaved(false);
                      }}
                    />
                    <span>{tt('inactive_selection')}</span>
                  </label>
                ))}
            </fieldset>
          )}
        </form.Field>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit">{tt('save_person')}</Button>
          <Button type="button" variant="outline" onClick={reset}>
            {tt('discard')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function OrganizationEditor({
  userId,
  companyId,
  data,
}: {
  userId: string;
  companyId: string;
  data: TemplateWorkspaceData;
}) {
  const [unitId, setUnitId] = useState('');
  const [unitRevision, setUnitRevision] = useState(0);
  const [personId, setPersonId] = useState('');
  const [savedUnit, setSavedUnit] = useState(false);
  const units = data.organizationUnits ?? [];
  const unit = units.find((item) => item.id === unitId);
  return (
    <Section
      title={tt('organization_title')}
      description={tt('organization_help')}
    >
      {savedUnit && (
        <p role="status" className="text-primary text-sm">
          {hr('saved')}
        </p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-medium">{tt('units')}</h3>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setUnitId('');
                setUnitRevision((value) => value + 1);
                setSavedUnit(false);
              }}
            >
              <Plus aria-hidden="true" />
              {tt('new_unit')}
            </Button>
          </div>
          {units.length ? (
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {units.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={
                      'hover:bg-muted w-full rounded-xl border p-3 text-left text-sm ' +
                      (unitId === item.id
                        ? 'border-primary bg-primary/5'
                        : 'border-border')
                    }
                    onClick={() => {
                      setUnitId(item.id);
                      setSavedUnit(false);
                    }}
                  >
                    <span className="block font-medium break-words">
                      {configuredText(
                        item.name,
                        item.nameTranslations,
                        getLocale()
                      )}
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs">
                      {tt(item.kind)} ·{' '}
                      {tt(item.active ? 'active' : 'inactive')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{tt('no_units')}</p>
          )}
        </div>
        <UnitEditor
          key={(unitId || 'new') + ':' + unitRevision}
          userId={userId}
          companyId={companyId}
          unit={unit}
          canTranslate={data.organizationNameTranslations === true}
          onSaved={() => {
            setUnitRevision((value) => value + 1);
            setSavedUnit(true);
          }}
        />
      </div>
      <div className="border-border space-y-4 border-t pt-5">
        <h3 className="flex items-center gap-2 font-medium">
          <Users aria-hidden="true" className="text-primary size-4" />
          {tt('person_assignment')}
        </h3>
        <label className="block max-w-lg text-sm font-medium">
          <span className="mb-2 block">{hr('field.personId')}</span>
          <select
            className={selectClass}
            value={personId}
            onChange={(event) => setPersonId(event.target.value)}
          >
            <option value="">{tt('choose_person')}</option>
            {(data.people ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.fullName}
              </option>
            ))}
          </select>
        </label>
        {!data.people?.length && (
          <p className="text-muted-foreground text-sm">{tt('no_people')}</p>
        )}
        {personId && (
          <PersonEditor
            key={personId}
            userId={userId}
            companyId={companyId}
            personId={personId}
            profile={data.profiles?.find(
              (profile) => profile.personId === personId
            )}
            data={data}
          />
        )}
      </div>
    </Section>
  );
}
