/** Text-only MOM IPA extraction. All proposed values require human confirmation. */
export type IpaFields = Partial<{
  fullName: string;
  passportNumber: string;
  dob: string;
  gender: string;
  nationality: string;
  fin: string;
  wpNumber: string;
  appliedOn: string;
  ipaExpiry: string;
  employer: string;
  occupation: string;
  industry: string;
  salaryCents: number;
  fixedAllowanceCents: number;
  monthlySalaryCents: number;
  deductionsCents: number;
  housingDeductionCents: number;
  fixedDeductionCents: number;
  otRateCents: number;
  dailyRateCents: number;
  weeklyHours: number;
  workingDays: number;
  cpfNumber: string;
  levyCents: number;
  sbReference: string;
  housingProvided: string;
}>;
const datePattern = '(\\d{1,2}\\s+[A-Za-z]{3,9}\\s+\\d{4})';
export function ipaDate(value?: string): string | undefined {
  if (!value) return;
  const m = value.trim().match(/^(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})$/i);
  if (!m) return;
  const month =
    [
      'jan',
      'feb',
      'mar',
      'apr',
      'may',
      'jun',
      'jul',
      'aug',
      'sep',
      'oct',
      'nov',
      'dec',
    ].indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
  if (!month) return;
  const iso = `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(iso + 'T00:00:00Z');
  return Number.isNaN(d.valueOf()) || d.toISOString().slice(0, 10) !== iso
    ? undefined
    : iso;
}
export function parseIpaText(input: string) {
  // Chinese labels are removed solely for matching the accompanying English labels.
  const text = input
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ')
    .replace(/[\t ]+/g, ' ')
    .replace(/\r/g, '');
  const flat = text.replace(/\s+/g, ' ');
  const kind = /EMPLOYER'S COPY/i.test(text)
    ? 'ipa_employer'
    : /EMPLOYEE'S COPY/i.test(text)
      ? 'ipa_worker'
      : 'ipa_unknown';
  const fields: IpaFields = {};
  const match = (re: RegExp) => flat.match(re)?.[1]?.trim();
  const put = <K extends keyof IpaFields>(key: K, value: IpaFields[K]) => {
    if (value !== undefined && value !== '') fields[key] = value;
  };
  // A money value belongs to its label only up to the next known label: a
  // blank, "-" or "NIL" row must stay empty instead of borrowing the next
  // row's amount (e.g. the OT rate showing up as "other deductions").
  const moneyLabels = [
    'Rate of pay overtime work',
    'Daily basic rate of pay',
    'Monthly salary',
    'Basic monthly salary',
    'Fixed monthly allowances',
    'Monthly housing, amenities and services deductions',
    'Monthly deduction for others',
    'MONTHLY LEVY RATE',
    'SB\\s*TRANSMISSION',
    'CPF SUBMISSION',
    'Normal hours of work',
    'Number of working days',
    'Housing provided',
    'Date of application',
  ];
  const nextLabel = new RegExp(moneyLabels.join('|'), 'i');
  const money = (label: string) => {
    const start = flat.match(new RegExp(label, 'i'));
    if (!start || start.index === undefined) return;
    let window = flat.slice(
      start.index + start[0].length,
      start.index + start[0].length + 200
    );
    const stop = window.search(nextLabel);
    if (stop >= 0) window = window.slice(0, stop);
    const raw = window.match(/^[^$]*?S?\$\s*([\d,]+(?:\.\d{1,2})?)/)?.[1];
    return raw === undefined
      ? undefined
      : Math.round(Number(raw.replace(/,/g, '')) * 100);
  };
  const name =
    match(/Your name\s+([A-Z][A-Z .'\-]+?)\s+Date of birth/i) ||
    match(/NAME OF FOREIGN WORKER\s+([A-Z][A-Z .'\-]+?)\s+WORK PERMIT/i);
  put('fullName', name);
  put(
    'passportNumber',
    match(/Passport\s+(?:number|no\.?)\s+([A-Z0-9]{5,20})/i)
  );
  put('fin', match(/\b([FGM]\d{7}[A-Z])\b/i)?.toUpperCase());
  put(
    'wpNumber',
    match(
      /Work Permit\s+(?:number\s*\/\s*FIN|no\.?)\s+([0-9][0-9 ]{6,15})/i
    )?.replace(/\s/g, '')
  );
  const birth = flat.match(
    new RegExp(
      'Date of birth\\s*/\\s*Sex[\\s/]*' +
        datePattern +
        '\\s*/\\s*(MALE|FEMALE)',
      'i'
    )
  );
  put('dob', ipaDate(birth?.[1]));
  put('gender', birth?.[2]?.toLowerCase());
  put(
    'nationality',
    match(/Nationality\s*\/\s*Citizenship[\s/]*([A-Z][A-Z ]+?)\s+Passport/i)
  );
  put(
    'appliedOn',
    ipaDate(match(new RegExp('Date of application\\s*' + datePattern, 'i')))
  );
  put('ipaExpiry', ipaDate(match(new RegExp('\\bby\\s+' + datePattern, 'i'))));
  put(
    'employer',
    match(/Name of employer\s+([A-Z0-9&(). ,'\-]+?)\s+Industry/i)
  );
  put('industry', match(/Industry\s+([A-Z][A-Z &]+?)\s+Occupation/i));
  put(
    'occupation',
    match(/Occupation\s+([A-Z][A-Z /&()\-]+?)\s+S'pore employment agency/i)
  );
  put('housingProvided', match(/Housing provided\s+(YES|NO)/i)?.toLowerCase());
  const hours = match(
    /Normal hours of work per week\s*\(excluding breaks\)[^0-9-]{0,20}(\d{1,3}(?:\.\d+)?)(?![\d.])/i
  );
  const days = match(
    /Number of working days per week\s+(\d(?:\.5)?)(?![\d.])/i
  );
  put('weeklyHours', hours === undefined ? undefined : Number(hours));
  put('workingDays', days === undefined ? undefined : Number(days));
  const baseAmount = match(
    /Basic monthly salary\s+S?\$\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  put(
    'salaryCents',
    baseAmount === undefined
      ? undefined
      : Math.round(Number(baseAmount.replace(/,/g, '')) * 100)
  );
  put('monthlySalaryCents', money('Monthly salary\\s*\\[[^\\]]*\\]'));
  put('fixedAllowanceCents', money('Fixed monthly allowances'));
  put(
    'housingDeductionCents',
    money('Monthly housing, amenities and services deductions')
  );
  put('deductionsCents', money('Monthly deduction for others'));
  // Compatibility total only; callers keep housing and other deductions separate.
  if (fields.housingDeductionCents != null || fields.deductionsCents != null)
    put(
      'fixedDeductionCents',
      (fields.housingDeductionCents ?? 0) + (fields.deductionsCents ?? 0)
    );
  put('otRateCents', money('Rate of pay overtime work'));
  put('dailyRateCents', money('Daily basic rate of pay'));
  put('levyCents', money('MONTHLY LEVY RATE'));
  put('sbReference', match(/SB\s*TRANSMISSION\s*REF\s*NO\s*:?\s*([A-Z0-9]+)/i));
  put('cpfNumber', match(/CPF SUBMISSION NO\s+([A-Z0-9 -]+?)\s+MONTHLY LEVY/i));
  if (!fields.employer)
    put('employer', match(/([A-Z][A-Z0-9&(). ,'\-]+?PTE\.\s*LTD\.)/));
  const warnings = ['review_required'];
  if (kind === 'ipa_unknown') warnings.push('unrecognised_template');
  if (!fields.fullName || !fields.passportNumber)
    warnings.push('missing_identity');
  if (kind === 'ipa_employer') warnings.push('worker_copy_recommended');
  return { fields, kind, warnings };
}
