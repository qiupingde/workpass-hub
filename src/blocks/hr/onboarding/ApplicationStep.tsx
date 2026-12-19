import { tDynamic } from '@/core/i18n/dynamic';
import { TextField } from '@/components/form-field';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

import type { DraftEditorState } from './editor-state';
import {
  applicationFields,
  currencyFields,
  currencyLabels,
  fieldLabel,
  legacyCurrencyFields,
  t,
  termNumberFields,
  termTextFields,
} from './shared';

export function ApplicationStep(
  ctx: Pick<
    DraftEditorState,
    | 'step'
    | 'input'
    | 'showLegacyDeduction'
    | 'form'
    | 'setDirty'
    | 'setIpaReview'
    | 'busy'
    | 'confirm'
    | 'origin'
  >
) {
  const {
    step,
    input,
    showLegacyDeduction,
    form,
    setDirty,
    setIpaReview,
    busy,
    confirm,
    origin,
  } = ctx;
  return (
    <>
      {step === 'application' && (
        <div className="space-y-4">
          <p className="text-muted-foreground text-sm leading-6">
            {t('applicationHelp.' + origin)}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {applicationFields
              .filter(
                (key) =>
                  key !== 'notes' && (origin === 'ipa' || key !== 'cpfNumber')
              )
              .map((key) =>
                input(
                  key,
                  'application',
                  ['submittedOn', 'ipaExpiry', 'arrivalOn'].includes(key)
                    ? 'date'
                    : 'text'
                )
              )}
          </div>
          {origin === 'ipa' && (
            <p className="text-muted-foreground text-xs">
              {t('cpfSourceHelp')}
            </p>
          )}
          {origin === 'ipa' && (
            <div className="space-y-3 rounded-lg border p-4">
              <p className="text-sm font-medium">{t('salaryTerms')}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  ...currencyFields,
                  ...(showLegacyDeduction ? legacyCurrencyFields : []),
                ].map((key) => (
                  <form.Field key={key} name={key}>
                    {(field) => (
                      <div
                        onChangeCapture={() => {
                          setDirty(true);
                          setIpaReview(undefined);
                          form.setFieldValue('applicationConfirmed', '');
                        }}
                      >
                        <TextField
                          field={field}
                          label={fieldLabel(currencyLabels[key])}
                          type="number"
                          disabled={busy}
                        />
                      </div>
                    )}
                  </form.Field>
                ))}
                {[...termNumberFields, ...termTextFields].map((key) => (
                  <form.Field key={key} name={key}>
                    {(field) => (
                      <div
                        onChangeCapture={() => {
                          setDirty(true);
                          setIpaReview(undefined);
                          form.setFieldValue('applicationConfirmed', '');
                        }}
                      >
                        <TextField
                          field={field}
                          label={fieldLabel(key)}
                          type={
                            (termNumberFields as readonly string[]).includes(
                              key
                            )
                              ? 'number'
                              : 'text'
                          }
                          disabled={busy}
                        />
                      </div>
                    )}
                  </form.Field>
                ))}
                <form.Field name="housingProvided">
                  {(field) => (
                    <div className="space-y-2 text-sm">
                      <span>{fieldLabel('housingProvided')}</span>
                      <ToggleGroup
                        aria-label={fieldLabel('housingProvided')}
                        variant="outline"
                        spacing={2}
                        value={field.state.value ? [field.state.value] : []}
                        disabled={busy}
                        onValueChange={(values) => {
                          field.handleChange(values[0] ?? '');
                          setDirty(true);
                          setIpaReview(undefined);
                          form.setFieldValue('applicationConfirmed', '');
                        }}
                      >
                        {['yes', 'no'].map((value) => (
                          <ToggleGroupItem
                            key={value}
                            value={value}
                            className="aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary"
                          >
                            {tDynamic('hr.' + value)}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </div>
                  )}
                </form.Field>
              </div>
              <p className="text-muted-foreground text-xs">{t('salaryHelp')}</p>
            </div>
          )}
          <form.Field name="notes">
            {(field) => (
              <label className="block space-y-2 text-sm">
                <span>{fieldLabel('notes')}</span>
                <Textarea
                  value={field.state.value}
                  disabled={busy}
                  onChange={(event) => {
                    field.handleChange(event.target.value);
                    setDirty(true);
                    form.setFieldValue('applicationConfirmed', '');
                  }}
                />
              </label>
            )}
          </form.Field>
          {confirm('applicationConfirmed')}
        </div>
      )}
    </>
  );
}
