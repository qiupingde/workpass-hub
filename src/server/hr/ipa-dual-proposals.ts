import { createHash } from 'node:crypto';

import { checkDualIpaReview } from '@/modules/hr/ipa-dual-review';
import { parseIpaText } from '@/modules/hr/ipa-parser';

import { extractPdfText, validateFileSignature } from './pdf';
import { readPrivateFile } from './private-files';

/** Missing or unreadable originals fail closed. A PDF without readable text has no automatic candidates. */
export async function retainedIpaProposal(file: {
  storageKey: string;
  mime: string;
  sha256: string;
}) {
  if (file.mime !== 'application/pdf')
    throw new Error('IPA original must be PDF.');
  const bytes = await readPrivateFile(file.storageKey);
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
    throw new Error('IPA original integrity check failed.');
  validateFileSignature(bytes, file.mime);
  const parsed = parseIpaText(await extractPdfText(bytes));
  return {
    kind: parsed.kind,
    fields: {
      fullName: parsed.fields.fullName,
      passportNumber: parsed.fields.passportNumber,
      fin: parsed.fields.fin,
      basicSalaryCents: parsed.fields.salaryCents,
      fixedAllowanceCents: parsed.fields.fixedAllowanceCents,
      monthlySalaryCents: parsed.fields.monthlySalaryCents,
      housingDeductionCents: parsed.fields.housingDeductionCents,
      otherDeductionCents: parsed.fields.deductionsCents,
      otRateCents: parsed.fields.otRateCents,
      dailyRateCents: parsed.fields.dailyRateCents,
      levyCents: parsed.fields.levyCents,
      weeklyHours: parsed.fields.weeklyHours,
      workingDays: parsed.fields.workingDays,
      industry: parsed.fields.industry,
      sbReference: parsed.fields.sbReference,
      housingProvided: parsed.fields.housingProvided,
      cpfNumber: parsed.fields.cpfNumber,
    },
  };
}

/** Validate review against both retained source files before atomic archival. */
export async function verifyRetainedDualIpa(input: {
  primary: {
    id: string;
    kind: string;
    storageKey: string;
    mime: string;
    sha256: string;
  };
  secondary: {
    id: string;
    kind: string;
    storageKey: string;
    mime: string;
    sha256: string;
  };
  review: Parameters<typeof checkDualIpaReview>[0]['review'];
  final: Parameters<typeof checkDualIpaReview>[0]['final'];
}) {
  const [first, second] = await Promise.all([
    retainedIpaProposal(input.primary),
    retainedIpaProposal(input.secondary),
  ]);
  const kinds = [input.primary.kind, input.secondary.kind].sort();
  const errors = checkDualIpaReview({
    primaryId: input.primary.id,
    secondaryId: input.secondary.id,
    review: input.review,
    primary: first.fields,
    secondary: second.fields,
    final: input.final,
  });
  if (input.primary.sha256 === input.secondary.sha256)
    errors.push('duplicate_original');
  if (kinds.join(',') !== 'ipa_employer,ipa_worker')
    errors.push('source_classification');
  if (first.kind !== 'ipa_unknown' && first.kind !== input.primary.kind)
    errors.push('primary_classification');
  if (second.kind !== 'ipa_unknown' && second.kind !== input.secondary.kind)
    errors.push('secondary_classification');
  return errors;
}
