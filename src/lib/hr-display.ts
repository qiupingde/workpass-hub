import { tDynamic } from '@/core/i18n/dynamic';
import { m } from '@/paraglide/messages.js';

import { passportDiagnosticKeys } from './hr-passport-diagnostics';

const text = (key: string) => tDynamic('hr.' + key);

const profileFollowUpFields = new Set([
  'chineseName',
  'profileEmail',
  'homeCountryAddress',
  'singaporeAddress',
  'emergencyContactName',
  'emergencyContactRelationship',
  'emergencyContactPhone',
  'fatherName',
  'motherName',
  'previousEmployer',
]);

/** Only server-assigned task metadata selects a generated translated label. */
export function hrTaskTitle(
  task: {
    title?: unknown;
    onboardingDraftId?: unknown;
    onboardingProfileField?: unknown;
  },
  translate: (key: string) => string = text
): string {
  const field =
    typeof task.onboardingProfileField === 'string'
      ? task.onboardingProfileField
      : '';
  return task.onboardingDraftId && profileFollowUpFields.has(field)
    ? translate('onboarding.profileFollowUp') +
        ' · ' +
        translate('field.' + field)
    : hrSystemText(task.title);
}

/** Historical action names share labels without creating colliding Paraglide IDs. */
export function hrEventMessageKey(eventType: string): string {
  const aliases: Record<string, string> = {
    'application.transition': 'application_transition',
    'document.uploaded': 'document_uploaded',
  };
  return 'hr.event.' + (aliases[eventType] ?? eventType);
}

/** Known labels are translated; custom, user-defined field names remain intact. */
export function hrFieldLabel(path: string): string {
  return path
    .split('.')
    .map((part) => {
      if (/^\d+$/.test(part)) return '#' + (Number(part) + 1);
      for (const key of ['field.' + part, part, 'source.' + part]) {
        const label = text(key);
        if (!label.startsWith('hr.')) return label;
      }
      return part;
    })
    .join(' · ');
}

export function hrEnum(value: unknown, namespaces = ['status']): string {
  const raw = String(value ?? '');
  const normalized = { M: 'male', F: 'female' }[raw as 'M' | 'F'] ?? raw;
  for (const namespace of namespaces) {
    const label = text(namespace + '.' + normalized);
    if (!label.startsWith('hr.')) return label;
  }
  return raw;
}

const generatedTexts: Record<string, string> = {
  'Save incomplete onboarding for review': 'system.draftSaved',
  'Source document preserved for draft resumption': 'system.sourceSaved',
  'Original source document': 'onboarding.sourceDocument',
  'Passport reviewed during onboarding': 'system.passportReviewed',
  'IPA reviewed during onboarding': 'system.ipaReviewed',
  'Declared application salary terms': 'ipaSalaryTerms',
  'Archive original onboarding document': 'system.archiveSource',
  'Manual review confirmed; create records atomically':
    'system.onboardingCommitted',
  'Preserve reviewed source file when onboarding is committed':
    'system.sourceArchived',
  'Person created from reviewed onboarding': 'event.person_created',
  'Reviewed source document archived': 'event.document_uploaded',
  'Passport-first application opened': 'event.application_created',
  'IPA-first application created': 'event.ipa_imported',
  'Date of birth': 'field.dob',
  出生日期: 'field.dob',
  'Passport expiry': 'field.passportExpiry',
  'Passport expiry date': 'field.passportExpiry',
  护照到期日: 'field.passportExpiry',
  'Source document': 'onboarding.sourceDocument',
  'Original document': 'onboarding.sourceDocument',
  来源原件: 'onboarding.sourceDocument',
  'Application reference': 'onboarding.reference',
  申请参考号: 'onboarding.reference',
  Education: 'record.education',
  学历: 'record.education',
};

/** Only system-generated phrases are translated, never arbitrary user notes. */
export function hrSystemText(value: unknown): string {
  const raw = String(value ?? '');
  if (generatedTexts[raw]) return text(generatedTexts[raw]);
  if (raw.includes('Deferred during onboarding; follow up required.'))
    return raw.replace(
      'Deferred during onboarding; follow up required.',
      text('system.deferredFollowUp')
    );
  const original = raw.match(
    /^Reselect and upload (.+); the saved draft contains fields only\.$/
  );
  if (original) return text('system.reselectSource') + ' ' + original[1];
  return raw;
}

/** The browser MRZ library is locale-neutral and returns bilingual diagnostics. */
export function passportNotice(message: string): string {
  const pairs = [
    ['出生日期', 'Date of birth'],
    ['有效期', 'Expiry date'],
    ['护照号码', 'Passport number'],
    ['出生日期', 'Birth date'],
    ['有效期', 'Expiry'],
    ['可选资料', 'Optional data'],
    ['总校验', 'Composite'],
  ];
  let normalized = message;
  for (const [chinese, english] of pairs)
    normalized = normalized.replaceAll(chinese + ' / ' + english, english);
  const separator = normalized.indexOf(' / ');
  const english = (
    separator === -1 ? normalized : normalized.slice(separator + 3)
  ).trim();
  const entries = m as unknown as Record<
    string,
    (params?: Record<string, string>) => string
  >;
  const direct = Object.prototype.hasOwnProperty.call(
    passportDiagnosticKeys,
    english
  )
    ? passportDiagnosticKeys[english]
    : undefined;
  if (direct && entries[direct]) return entries[direct]();
  for (const [name, fieldKey] of [
    ['Date of birth', 'hr.field.dob'],
    ['Expiry date', 'hr.field.passportExpiry'],
  ]) {
    const template = english.replace(name, '{field}');
    const key = passportDiagnosticKeys[template];
    if (key && entries[key]) return entries[key]({ field: tDynamic(fieldKey) });
  }
  return tDynamic('hr.passportDiagnostic.unknown');
}
