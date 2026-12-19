# Payroll bank export formats

`renderBankExport` is a pure serializer. It does not connect to a bank, submit a file, authorise an instruction or settle a payroll. Pass a frozen `BankExportSnapshot` and the Singapore `asOfDate` from the service layer. Inputs, exact serialized bytes and the format profile revision must remain linked in the artifact audit record.

## Bank registry and shared contracts

Client-safe types and the seven-bank capability directory live in `src/config/hr/bank-export.ts`. Every bank's default readiness is `requires_bank_confirmation`. Generic payment API availability does not establish a payroll-specific contract. No complete current default format is asserted for DBS, OCBC, SCB, HSBC or CIMB.

Amounts are positive, safe integer SGD cents. Account numbers remain digit strings, retaining every leading zero. BIC values are uppercase Singapore BICs; the engine does not add `XXX`, change a BIC or remove account separators. Correct invalid data before freezing a batch. Names and references are neither truncated nor transliterated. Malformed Unicode, hidden controls, unsafe CSV formula-like text and byte-length overflow block output.

## Company-approved declarative profiles

Call `parseBankExportFormatProfile(raw, bankId)` before saving/enabling a JSON profile and again at rendering. Unknown keys and unsupported sources/formats are rejected. There are no expressions, arbitrary property paths, JavaScript functions, eval, custom regular expressions or network access. The saved company approval records who reviewed the current specification and the evidence reference; it is not bank certification.

A profile contains `templateId`, `specVersion`, `bankId`, `companyApproved: true`, `approval: {approvedBy, approvedAt, source}` and `format`. `approvedAt` is an ISO timestamp. Configure the following from the actual bank specification:

- `kind`: `csv` or `fixed-width`.
- `encoding`: `ascii` or `utf-8`; `bom`, `finalNewline` and `lineEnding` (`CRLF` or `LF`) are explicit.
- `fileNamePattern`: safe basename with optional `{batchId}`, `{paymentDate}` (YYYYMMDD), `{reference}` tokens.
- CSV: explicit `delimiter` (comma, percent, pipe, semicolon or tab) and `quote` (`rfc4180` or `none`).
- Fixed-width: `recordLength`; every field's `width` must add up to it in **bytes**, including UTF-8. Every header/detail/trailer must match.
- `header` and `trailer` are optional arrays; `itemFields` is required. Detail records must include beneficiary account and amount sources.
- A field has exactly one `source` or `literal`; optional `required`, `maxBytes`, `characters` (`ascii-printable`, `alphanumeric`, `digits`, `bic`), `format` (`text`, `cents`, `amount-decimal`, `date-yyyymmdd`). Fixed fields additionally accept `width`, `align` and space/zero `pad`.
- `totalAmountCents` and `itemCount` sources supply control totals if the bank requires header/trailer totals. Source amounts use integer/BigInt calculations without floating-point decimal formatting.
- `maxItems`, `maxFileBytes`, `allowedWeekdays`, `holidays`, `maxFutureCalendarDays` enforce the confirmed banking calendar and limits. The application caps generic exports at 16 MiB; this resource limit is not a bank limit. An omitted restriction is **not** a bank guarantee; review the complete specification before approving the profile.

Sources are the snapshot's `batchId`, `paymentDate`, `debitAccount`, `debitAccountName`, `debitBankBic`, `organisationId`, `reference`, plus `itemCount`, `totalAmountCents`; detail records also allow `item.instructionId`, `item.payrollId`, `item.employeeName`, `item.bankBic`, `item.bankAccount`, `item.amountCents`, `item.reference` and `item.sequence`. An optional missing value requires `required: false`. Explicit `literal: ''` with `required: false` can represent a blank CSV column or fixed filler.

The fictitious templates in `tests/hr-bank-formats.test.ts` are engine fixtures, not bank-compatible examples. A real bank profile must come from the company's applicable specification and validation process.

## Optional UOB v3.04 GIRO payroll subset

Source: [UOB official BIBPlus FAST/GIRO with Advice v3.04](https://forms.uob.com.sg/secure/forms/business/pdfs/Bulk_FAST_GIRO_with_Advice.pdf), revision history dated 2016-06-28. This adapter only emits GIRO payroll (`R`), SGD, purpose `SALA`, with payment advice `N`. It does not implement FAST, email advice or type-4 advice records.

The historical PDF is internally ambiguous: global record size is 1055; header positions 616-810 are not defined; the trailer's listed filler reaches 615. The serializer uses 1055-byte records and spaces in every unspecified position **only after** all of these are supplied:

- `legacyUobAcknowledged: true`.
- `uobV304.formatId: 'uob-giro-payroll-v3.04-legacy'`, company approval and approval evidence.
- `confirmation.currentChannelAcceptsLegacy: true`, `recordPadding1055Confirmed: true`, and a nonempty `evidenceReference` recording the bank/channel acceptance and padding interpretation.

The profile also requires `creationDate`, daily `sequenceNumber` (1-99), GIRO `serviceType` (`NORMAL` or `EXPRESS`) and `holidays`. The service must reserve filename sequence uniqueness; this pure function cannot check prior uploads. The filename is `UGAIddmmNN.txt`. Each record is 1055 printable ASCII bytes; CRLF separates records, with no newline after the trailer. Originating account is exactly 10 digits, originating BIC is UOB/FEB's explicit 11-character BIC, receiving BICs are also explicit 11-character values. EXPRESS restricts all receiving BICs to UOB/FEB. Calendar validation applies the selected GIRO service and 30-day window, not old FAST cut-offs or limits.

Header positions: type 1; filename 2-11; payroll type 12; service 13-22; ignored portal-selected processing mode left blank at 23; organisation ID 24-35; debit BIC 36-46; SGD 47-49; debit account 50-83; debit name 84-223; creation date 224-231; value date 232-239; reference 380-395. Unused optional fields remain blank. Detail positions: type 1; BIC 2-12; account 13-46; name 47-186; SGD 187-189; integer cents 190-207; end-to-end reference 208-242; SALA 278-281; advice N at 578. Trailer: type 1; total cents 2-19; detail count 20-26; hash 27-42.

Appendix 3's weighted ASCII hash uses all specified padding, cycles the detail multiplier from 1 through 9, uses payroll code 22 and ignores unspecified fields. The tests reproduce official field sums and derive the official example with SALA/payroll substitutions independently. This is implementation verification, not current Infinity acceptance.

## Optional Maybank standard APS+ ASCII subset

Source: [Maybank Singapore BIB APS+ guide](https://www.maybank2u.com.sg/iwov-resources/sg/pdf/eservices/aps-guide.pdf), November 2018. The six fields are Bank BIC, empty Branch, account, decimal amount with two digits and no thousands separators, beneficiary name, remarks. The adapter uses the frozen item reference as remarks; it emits no header or trailer. Filename is at most 20 characters including `.txt`.

Enable only with `maybankAps.formatId: 'maybank-aps-standard-2018-ascii'`, company approval, and `confirmation: {currentChannelAcceptsFormat: true, asciiCrlfConfirmed: true, evidenceReference}`. `fileName` is an explicit safe `.txt` basename. All exported values must be printable ASCII with no comma, quote or control character; no quoting or source-text repair is attempted. Output has CRLF including the final record terminator, with no BOM, based on the company's explicit confirmation.

Current bank field lengths, exact Unicode rules and bank-specific BIC variants were not publicly verified. Application safety limits are not bank limits. Configure a generic approved template with `maxBytes` when the customer's current specification supplies them. This subset does not cover enhanced APS+ or Maybank2E. It does not contain the debit account or value date: the operator must select the frozen values in the bank portal and check the item count, amount, channel and authorisation before submitting.

## Verification

Run `node --import tsx --test tests/hr-bank-formats.test.ts`. Tests exercise golden serialized bytes, integers/overflow, leading zeroes, dates, character encodings, UOB naming/record positions/hash, unknown profile/code rejection, deliberate legacy confirmation gates and parallel rendering without shared mutation. The serializer's output remains an exported artifact until the bank's actual acknowledgement and reconciliation process updates payment state.
