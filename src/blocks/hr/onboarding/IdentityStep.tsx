import { tDynamic } from '@/core/i18n/dynamic';

import type { DraftEditorState } from './editor-state';
import { personFields, t } from './shared';

export function IdentityStep(
  ctx: Pick<
    DraftEditorState,
    | 'step'
    | 'draft'
    | 'sourceKind'
    | 'warnings'
    | 'input'
    | 'confirm'
    | 'origin'
  >
) {
  const { step, draft, sourceKind, warnings, input, confirm, origin } = ctx;
  return (
    <>
      {step === 'identity' && (
        <div className="space-y-4">
          <p className="text-muted-foreground text-sm leading-6">
            {t('identityHelp')}
          </p>
          {origin === 'ipa' && draft?.sourceFileId && (
            <p
              className={
                'rounded-lg p-3 text-sm ' +
                (sourceKind === 'ipa_unknown'
                  ? 'bg-amber-50 text-amber-900'
                  : 'bg-emerald-50 text-emerald-900')
              }
            >
              {t(
                sourceKind === 'ipa_worker'
                  ? 'detectedWorker'
                  : sourceKind === 'ipa_employer'
                    ? 'detectedEmployer'
                    : 'unknownTemplate'
              )}
            </p>
          )}
          {warnings.length > 0 && (
            <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
              {warnings.map((warning, i) => (
                <p key={i}>{tDynamic('hr.warning.' + warning)}</p>
              ))}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {personFields.map((key) =>
              input(
                key,
                'identity',
                ['dob', 'passportExpiry'].includes(key) ? 'date' : 'text'
              )
            )}
          </div>
          {confirm('identityConfirmed')}
        </div>
      )}
    </>
  );
}
