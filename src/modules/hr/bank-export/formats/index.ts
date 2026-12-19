import {
  BANK_EXPORT_BANK_IDS,
  type BankExportRenderedFile,
  type RenderBankExportInput,
} from '@/config/hr/bank-export';

import { renderMaybankAps } from './maybank-aps';
import { parseBankExportFormatProfile, renderTemplate } from './template';
import { renderUobV304 } from './uob-v304';
import { fail, singaporeDate } from './validation';

export { parseBankExportFormatProfile } from './template';
export {
  BankExportValidationError,
  validateBankExportSnapshot,
} from './validation';
export {
  computeUobV304Hash,
  uobFieldCheckSummary,
  parseUobV304Profile,
} from './uob-v304';
export { parseMaybankApsProfile } from './maybank-aps';

/** Rendering is pure except the default SG date. Callers freeze asOfDate for repeatability. */
export function renderBankExport(
  input: RenderBankExportInput
): BankExportRenderedFile {
  if (!input || !BANK_EXPORT_BANK_IDS.includes(input.bankId))
    fail('Unknown payment bank');
  const asOfDate = input.asOfDate ?? singaporeDate();
  if (
    [input.formatProfile, input.uobV304, input.maybankAps].filter(Boolean)
      .length > 1
  )
    fail('Choose exactly one format profile');
  if (input.formatProfile)
    return renderTemplate(
      input.snapshot,
      parseBankExportFormatProfile(input.formatProfile, input.bankId),
      asOfDate
    );
  if (input.uobV304 && input.bankId === 'UOB')
    return renderUobV304(
      input.snapshot,
      input.uobV304,
      input.legacyUobAcknowledged === true,
      asOfDate
    );
  if (input.maybankAps && input.bankId === 'MAYBANK')
    return renderMaybankAps(input.snapshot, input.maybankAps, asOfDate);
  fail(
    'No company-approved format is configured for this bank. Obtain the current channel specification before exporting.'
  );
}
