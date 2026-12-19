/** Browser-safe ICAO TD3 MRZ reader. Checks transcription, never authenticity.
 * Field positions: ICAO Doc 9303 Part 4 §4.2.2; weights: Part 3 §4.9.
 * https://www.icao.int/sites/default/files/publications/DocSeries/9303_p4_cons_en.pdf
 * https://www.icao.int/sites/default/files/publications/DocSeries/9303_p3_cons_en.pdf
 */
export interface MrzCheck {
  valid: boolean | null;
  expected: string | null;
  actual: string | null;
  source: string;
}
export interface MrzDateParts {
  raw: string;
  candidates: string[];
  requiresCenturyConfirmation: boolean;
}
export interface PassportMrzResult {
  fields: {
    fullName: string;
    surname: string;
    givenNames: string;
    passportNumber: string;
    issuingCountry: string;
    nationality: string;
    gender: string;
    dob: string;
    passportExpiry: string;
  };
  checks: Record<
    'passportNumber' | 'dob' | 'passportExpiry' | 'optionalData' | 'composite',
    MrzCheck
  >;
  warnings: string[];
  rawLines: string[];
  lines: string[];
  corrections: {
    line: number;
    original: string;
    replacement: string;
    reason: string;
  }[];
  dateParts: { dob: MrzDateParts; passportExpiry: MrzDateParts };
  formatValid: boolean;
  checksValid: boolean;
  requiresReview: true;
}

export function mrzCheckDigit(value: string): string | null {
  if (!/^[A-Z0-9<]+$/.test(value)) return null;
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    const n =
      c === '<' ? 0 : c >= '0' && c <= '9' ? Number(c) : c.charCodeAt(0) - 55;
    sum += n * weights[i % 3];
  }
  return String(sum % 10);
}

function checked(source: string, actual: string, allowEmpty = false): MrzCheck {
  const expected = mrzCheckDigit(source);
  const blankOptional = allowEmpty && /^<+$/.test(source) && actual === '<';
  return {
    source,
    actual: actual || null,
    expected,
    valid:
      expected === null || !actual
        ? null
        : blankOptional || (/^[0-9]$/.test(actual) && expected === actual),
  };
}

function isoDate(raw: string, century: number) {
  if (
    !Number.isInteger(century) ||
    century < 100 ||
    century > 9900 ||
    century % 100 !== 0 ||
    !/^\d{6}$/.test(raw)
  )
    return '';
  const year = century + Number(raw.slice(0, 2)),
    month = Number(raw.slice(2, 4)),
    day = Number(raw.slice(4, 6));
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return '';
  return `${String(year).padStart(4, '0')}-${raw.slice(2, 4)}-${raw.slice(4, 6)}`;
}

function dateParts(
  raw: string,
  century: number | undefined,
  label: string,
  warnings: string[]
): { parts: MrzDateParts; value: string; validFormat: boolean } {
  const candidates = [1900, 2000, 2100]
    .map((c) => isoDate(raw, c))
    .filter(Boolean);
  const parts = { raw, candidates, requiresCenturyConfirmation: true };
  if (!/^\d{6}$/.test(raw)) {
    warnings.push(
      `${label}不是完整的六位日期；请核对原件，不会猜测缺失数字。 / ${label} is incomplete or contains non-numeric OCR characters; enter the date from the document.`
    );
    return {
      parts,
      value: '',
      validFormat: /^[0-9<]{6}$/.test(raw) && raw.includes('<'),
    };
  }
  if (!candidates.length) {
    warnings.push(
      `${label}不是有效的日历日期。 / ${label} is not a valid calendar date.`
    );
    return { parts, value: '', validFormat: false };
  }
  if (century === undefined) {
    warnings.push(
      `${label}只有两位年份，世纪无法由 MRZ 确定；请按护照确认完整年份。候选日期仅供参考。 / ${label} has a two-digit year; confirm the full year from the passport. Candidates are examples, not an inferred validity period.`
    );
    return { parts, value: '', validFormat: true };
  }
  const value = isoDate(raw, century);
  if (!value)
    warnings.push(
      `${label}与指定的世纪不构成有效日期。 / ${label} is invalid for the selected century.`
    );
  else {
    parts.requiresCenturyConfirmation = false;
    warnings.push(
      `${label}的世纪来自人工选择，仍需与护照原件核对。 / The century for ${label} was supplied manually; compare it with the passport.`
    );
  }
  return { parts, value, validFormat: !!value };
}

export function parsePassportMrz(
  text: string,
  options: { birthCentury?: number; expiryCentury?: number } = {}
): PassportMrzResult {
  const emptyCheck = (): MrzCheck => ({
    valid: null,
    expected: null,
    actual: null,
    source: '',
  });
  const result: PassportMrzResult = {
    fields: {
      fullName: '',
      surname: '',
      givenNames: '',
      passportNumber: '',
      issuingCountry: '',
      nationality: '',
      gender: '',
      dob: '',
      passportExpiry: '',
    },
    checks: {
      passportNumber: emptyCheck(),
      dob: emptyCheck(),
      passportExpiry: emptyCheck(),
      optionalData: emptyCheck(),
      composite: emptyCheck(),
    },
    warnings: [],
    rawLines: [],
    lines: [],
    corrections: [],
    dateParts: {
      dob: { raw: '', candidates: [], requiresCenturyConfirmation: true },
      passportExpiry: {
        raw: '',
        candidates: [],
        requiresCenturyConfirmation: true,
      },
    },
    formatValid: false,
    checksValid: false,
    requiresReview: true,
  };
  if (text.length > 100000) {
    result.warnings.push(
      '文字过长，请仅粘贴护照底部两行 MRZ。 / Input is too long; paste only the two MRZ lines.'
    );
    return result;
  }
  const source = text.split(/\r?\n/).filter((line) => line.trim());
  const normalize = (line: string) =>
    line.replace(/\s/g, '').replace(/[a-z]/g, (c) => c.toUpperCase());
  const candidates: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const value = normalize(source[i]);
    if (
      /^P[A-Z<][A-Z<]{3}/.test(value) &&
      value.length >= 20 &&
      value.includes('<')
    )
      candidates.push(i);
  }
  if (candidates.length > 1) {
    result.warnings.push(
      '检测到多份候选 MRZ，请一次只提供一人的两行资料。 / Multiple MRZ candidates detected; provide one passport at a time.'
    );
    return result;
  }
  const start = candidates[0];
  result.rawLines =
    start === undefined
      ? source.length <= 2
        ? source
        : []
      : source.slice(start, start + 2);
  result.lines = result.rawLines.map((line, i) => {
    const normalized = normalize(line);
    if (line !== normalized)
      result.corrections.push({
        line: i + 1,
        original: line,
        replacement: normalized,
        reason:
          '仅移除空白并转换为大写；未替换数字或字母。 / Whitespace removed and ASCII case normalized; no letter/digit substitutions.',
      });
    return normalized;
  });
  if (result.corrections.length)
    result.warnings.push(
      '已移除 OCR 空白或转换大小写，调整前后均已保留；请核对。 / OCR spacing/case normalization is recorded for review.'
    );
  if (
    result.lines.length !== 2 ||
    result.lines.some((line) => line.length !== 44)
  ) {
    result.warnings.push(
      `需要两行、每行 44 个字符；当前长度为 ${result.lines.map((line) => line.length).join(', ') || '0'}。不会自动补齐或截断。 / TD3 requires two lines of exactly 44 characters; incomplete lines are not padded or truncated.`
    );
    return result;
  }
  const [upper, lower] = result.lines;
  let valid = true;
  if (
    !/^P[A-Z<][A-Z<]{3}[A-Z<]{39}$/.test(upper) ||
    !/^[A-Z0-9<]{44}$/.test(lower)
  ) {
    valid = false;
    result.warnings.push(
      'MRZ 含不支持的字符或护照类型标记不正确；请核对 O/0、I/1、姓名和填充符。 / Invalid MRZ character or passport marker; check OCR letters, digits, names and filler characters.'
    );
  }
  const nameField = upper.slice(5),
    separator = nameField.indexOf('<<');
  const readable = (value: string) => value.replace(/<+/g, ' ').trim();
  if (/^[A-Z<]+$/.test(nameField)) {
    result.fields.surname = readable(
      separator === -1 ? nameField : nameField.slice(0, separator)
    );
    result.fields.givenNames =
      separator === -1 ? '' : readable(nameField.slice(separator + 2));
    result.fields.fullName = [result.fields.surname, result.fields.givenNames]
      .filter(Boolean)
      .join(' ');
    if (!result.fields.fullName) {
      valid = false;
      result.warnings.push(
        'MRZ 姓名为空，请人工录入。 / Name is empty; enter it manually.'
      );
    }
    if (/[A-Z]$/.test(nameField))
      result.warnings.push(
        '姓名占满 MRZ，可能已被截断；请核对护照可视区域的完整姓名。 / Name may be truncated; check the full name in the visual zone.'
      );
  }
  result.fields.issuingCountry = /^[A-Z<]{3}$/.test(upper.slice(2, 5))
    ? upper.slice(2, 5).replace(/<+$/, '')
    : '';
  result.fields.nationality = /^[A-Z<]{3}$/.test(lower.slice(10, 13))
    ? lower.slice(10, 13).replace(/<+$/, '')
    : '';
  if (!result.fields.nationality || !result.fields.issuingCountry) {
    valid = false;
    result.warnings.push(
      '签发国或国籍代码不完整，请核对。 / Issuer or nationality code is incomplete.'
    );
  }
  const passport = lower.slice(0, 9);
  if (/^[A-Z0-9]+<*$/.test(passport))
    result.fields.passportNumber = passport.replace(/<+$/, '');
  else {
    valid = false;
    result.warnings.push(
      '护照号码格式异常，请按原件录入。 / Passport number format needs manual review.'
    );
  }
  const gender = lower[20];
  if (['M', 'F', '<'].includes(gender))
    result.fields.gender = gender === '<' ? '' : gender;
  else {
    valid = false;
    result.warnings.push('性别代码无法识别。 / Unrecognized MRZ sex code.');
  }
  if (gender === '<')
    result.warnings.push(
      'MRZ 性别未指定；请以原件为准。 / Sex is unspecified in the MRZ.'
    );
  const birth = dateParts(
    lower.slice(13, 19),
    options.birthCentury,
    '出生日期 / Date of birth',
    result.warnings
  );
  const expiry = dateParts(
    lower.slice(21, 27),
    options.expiryCentury,
    '有效期 / Expiry date',
    result.warnings
  );
  result.dateParts = { dob: birth.parts, passportExpiry: expiry.parts };
  result.fields.dob = birth.value;
  result.fields.passportExpiry = expiry.value;
  valid =
    valid &&
    birth.validFormat &&
    expiry.validFormat &&
    /^\d{6}$/.test(expiry.parts.raw);
  result.checks = {
    passportNumber: checked(passport, lower[9]),
    dob: checked(lower.slice(13, 19), lower[19]),
    passportExpiry: checked(lower.slice(21, 27), lower[27]),
    optionalData: checked(lower.slice(28, 42), lower[42], true),
    composite: checked(
      lower.slice(0, 10) + lower.slice(13, 20) + lower.slice(21, 43),
      lower[43]
    ),
  };
  if (lower[9] === '<') {
    result.fields.passportNumber = '';
    result.warnings.push(
      '护照号码校验位缺失或使用扩展号码格式，本版不会猜测完整号码；请人工核对。 / Passport check digit is missing or the document uses an extended-number format; enter the full number manually.'
    );
  }
  const labels = {
    passportNumber: '护照号码 / Passport number',
    dob: '出生日期 / Birth date',
    passportExpiry: '有效期 / Expiry',
    optionalData: '可选资料 / Optional data',
    composite: '总校验 / Composite',
  };
  for (const name of Object.keys(
    result.checks
  ) as (keyof typeof result.checks)[]) {
    const check = result.checks[name];
    if (check.valid !== true)
      result.warnings.push(
        `${labels[name]}校验未通过：读到 ${check.actual ?? '缺失'}，应为 ${check.expected ?? '无法计算'}。请核对原件。 / Checksum failed or unavailable; review the source image.`
      );
  }
  result.formatValid = valid;
  result.checksValid =
    valid &&
    Object.values(result.checks).every((check) => check.valid === true);
  result.warnings.push(
    '校验仅检查录入一致性，不能证明护照真伪或身份；姓名、日期及号码均须人工确认。 / Check digits check transcription only, not document authenticity or identity. Review all fields.'
  );
  return result;
}
