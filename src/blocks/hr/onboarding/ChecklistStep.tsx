import { Check } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

import type { DraftEditorState } from './editor-state';
import {
  checkTitle,
  configurableProfileFields,
  fieldLabel,
  t,
  trackedChecks,
} from './shared';

export function ChecklistStep(
  ctx: Pick<
    DraftEditorState,
    | 'step'
    | 'form'
    | 'draft'
    | 'busy'
    | 'setDirty'
    | 'missing'
    | 'confirm'
    | 'origin'
  >
) {
  const { step, form, draft, busy, setDirty, missing, confirm, origin } = ctx;
  return (
    <>
      {step === 'checklist' && (
        <div className="space-y-4">
          <p className="text-muted-foreground text-sm leading-6">
            {t('checklistHelp')}
          </p>
          {trackedChecks
            .filter((key) => origin === 'ipa' || key !== 'reference')
            .map((key) => (
              <div className="space-y-3 rounded-lg border p-4" key={key}>
                <div>
                  <p className="text-sm font-medium">{checkTitle(key)}</p>
                  <form.Subscribe selector={(state) => state.values}>
                    {(values) => (
                      <p className="text-muted-foreground mt-1 text-xs">
                        {key === 'education'
                          ? t('educationHelp')
                          : key === 'sourceDocument'
                            ? draft?.sourceFileId
                              ? t('originalSaved')
                              : t('sourceMissing')
                            : key === 'reference'
                              ? values.reference || t('referenceHelp')
                              : values[key] || t('notProvided')}
                      </p>
                    )}
                  </form.Subscribe>
                </div>
                <form.Field name={'check_' + key}>
                  {(field) => (
                    <ToggleGroup
                      aria-label={checkTitle(key) + ' ' + t('checkStatus')}
                      className="flex-wrap"
                      variant="outline"
                      spacing={2}
                      value={[field.state.value]}
                      disabled={busy}
                      onValueChange={(values) => {
                        if (!values[0]) return;
                        field.handleChange(values[0]);
                        setDirty(true);
                        form.setFieldValue('checklistConfirmed', '');
                      }}
                    >
                      {[
                        'pending',
                        'done',
                        'deferred',
                        ...(key === 'education' ? ['not_applicable'] : []),
                      ].map((status) => (
                        <ToggleGroupItem
                          key={status}
                          value={status}
                          className="aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary"
                        >
                          {field.state.value === status && (
                            <Check className="size-3.5" />
                          )}
                          {t('check.' + status)}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  )}
                </form.Field>
                <form.Field name={'note_' + key}>
                  {(field) => (
                    <div className="sm:col-span-2">
                      <Input
                        aria-label={checkTitle(key) + ' ' + t('followUpNote')}
                        placeholder={t('followUpNote')}
                        value={field.state.value}
                        disabled={busy}
                        onChange={(event) => {
                          field.handleChange(event.target.value);
                          setDirty(true);
                          form.setFieldValue('checklistConfirmed', '');
                        }}
                      />
                    </div>
                  )}
                </form.Field>
              </div>
            ))}
          {configurableProfileFields
            .filter((key) => draft?.policy?.rules[key] === 'deferrable')
            .map((key) => (
              <form.Subscribe key={key} selector={(state) => state.values}>
                {(values) =>
                  values[key]?.trim() ? null : (
                    <div className="space-y-2 rounded-lg border p-4">
                      <p className="text-sm font-medium">{fieldLabel(key)}</p>
                      <form.Field name={'check_profile_' + key}>
                        {(field) => (
                          <ToggleGroup
                            aria-label={
                              fieldLabel(key) + ' ' + t('checkStatus')
                            }
                            variant="outline"
                            value={[field.state.value]}
                            disabled={busy}
                            onValueChange={(next) => {
                              if (next[0]) {
                                field.handleChange(next[0]);
                                setDirty(true);
                                form.setFieldValue('checklistConfirmed', '');
                              }
                            }}
                          >
                            {['pending', 'deferred'].map((status) => (
                              <ToggleGroupItem key={status} value={status}>
                                {t('check.' + status)}
                              </ToggleGroupItem>
                            ))}
                          </ToggleGroup>
                        )}
                      </form.Field>
                      <form.Field name={'note_profile_' + key}>
                        {(field) => (
                          <Input
                            aria-label={
                              fieldLabel(key) + ' ' + t('followUpNote')
                            }
                            placeholder={t('followUpNote')}
                            value={field.state.value}
                            disabled={busy}
                            onChange={(event) => {
                              field.handleChange(event.target.value);
                              setDirty(true);
                              form.setFieldValue('checklistConfirmed', '');
                            }}
                          />
                        )}
                      </form.Field>
                    </div>
                  )
                }
              </form.Subscribe>
            ))}
          <form.Subscribe selector={(state) => state.values}>
            {(values) => {
              const required = missing(values);
              return required.length ? (
                <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
                  <p className="font-medium">{t('missingTitle')}</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {required.map((key) => (
                      <li key={key}>
                        {fieldLabel(
                          key === 'reference' ? 'applicationReference' : key
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
                  <Check className="size-4" />
                  {t('requiredReady')}
                </p>
              );
            }}
          </form.Subscribe>
          {draft?.readiness.issues?.length ? (
            <div className="rounded-lg border p-4">
              <p className="text-sm font-medium">{t('lastSavedReview')}</p>
              <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-5 text-xs">
                {draft.readiness.issues.map((issue, i) => (
                  <li key={i}>
                    {t('step.' + issue.step)} ·{' '}
                    {configurableProfileFields.includes(
                      issue.field as (typeof configurableProfileFields)[number]
                    )
                      ? `${fieldLabel(issue.field)} · ${t('policyMode.' + draft.policy.rules[issue.field])}`
                      : issue.field.startsWith('profile_') &&
                          configurableProfileFields.includes(
                            issue.field.slice(
                              8
                            ) as (typeof configurableProfileFields)[number]
                          )
                        ? `${fieldLabel(issue.field.slice(8))} · ${t('followUpNote')}`
                        : issue.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {confirm('checklistConfirmed')}
          <p className="text-muted-foreground text-xs leading-5">
            {t('commitHelp')}
          </p>
        </div>
      )}
    </>
  );
}
