import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mrzCheckDigit, parsePassportMrz } from '../src/lib/hr-passport-mrz';
import { validatePassportImage } from '../src/lib/hr-passport-ocr';

// Public fictional specimen, ICAO Doc 9303 Part 4 Appendix A (2026 amendment).
const specimen =
  'PPUTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F3404159ZE184226B<<<<<16';
function synthetic(
  country: string,
  passport: string,
  birth = '900102',
  expiry = '320305',
  optionalDigit = '0'
) {
  const upper = `P<${country}TEST<<SAMPLE<PERSON`.padEnd(44, '<');
  const no = passport.padEnd(9, '<');
  const partial = `${no}${mrzCheckDigit(no)}${country}${birth}${mrzCheckDigit(birth)}M${expiry}${mrzCheckDigit(expiry)}${'<'.repeat(14)}${optionalDigit}`;
  const composite = mrzCheckDigit(
    partial.slice(0, 10) + partial.slice(13, 20) + partial.slice(21, 43)
  );
  return `${upper}\n${partial}${composite}`;
}

test('published ICAO sample has valid individual/composite checks and no guessed dates', () => {
  const result = parsePassportMrz(specimen);
  assert.equal(result.formatValid, true);
  assert.equal(result.checksValid, true);
  assert.equal(result.fields.fullName, 'ERIKSSON ANNA MARIA');
  assert.equal(result.fields.passportNumber, 'L898902C3');
  assert.equal(result.fields.dob, '');
  assert.equal(result.fields.passportExpiry, '');
  assert.deepEqual(result.dateParts.dob.candidates, [
    '1974-08-12',
    '2074-08-12',
    '2174-08-12',
  ]);
  assert.equal(result.dateParts.dob.requiresCenturyConfirmation, true);
  assert.equal(result.requiresReview, true);
  assert.equal(result.checks.composite.expected, '6');
  assert.equal(result.checks.composite.actual, '6');
  assert(result.warnings.some((w) => w.includes('two-digit year')));
  assert(result.warnings.some((w) => w.includes('not document authenticity')));
});

test('synthetic China and India passports parse codes/padded numbers and explicit full dates', () => {
  for (const [country, number] of [
    ['CHN', 'E12345678'],
    ['IND', 'A1234567'],
  ]) {
    const result = parsePassportMrz(synthetic(country, number), {
      birthCentury: 1900,
      expiryCentury: 2000,
    });
    assert.equal(result.checksValid, true);
    assert.equal(result.fields.passportNumber, number);
    assert.equal(result.fields.nationality, country);
    assert.equal(result.fields.issuingCountry, country);
    assert.equal(result.fields.dob, '1990-01-02');
    assert.equal(result.fields.passportExpiry, '2032-03-05');
    assert.equal(
      result.dateParts.passportExpiry.requiresCenturyConfirmation,
      false
    );
  }
});

test('unused optional-data checksum accepts both zero and filler', () => {
  for (const digit of ['0', '<'])
    assert.equal(
      parsePassportMrz(synthetic('IND', 'A1234567', '900102', '320305', digit))
        .checksValid,
      true
    );
});

test('corrupted passport and composite checks identify exact failures without repairs', () => {
  const original = synthetic('CHN', 'E12345678');
  const broken = original.slice(0, 45) + 'F' + original.slice(46);
  const result = parsePassportMrz(broken);
  assert.equal(result.checks.passportNumber.valid, false);
  assert.equal(result.checks.composite.valid, false);
  assert.equal(result.checks.dob.valid, true);
  assert.equal(result.fields.passportNumber, 'F12345678');
  assert.equal(result.checksValid, false);
  assert.equal(result.corrections.length, 0);
  assert.equal(result.rawLines[1][0], 'F');
});

test('OCR zero-letter confusion is exposed and not silently normalized', () => {
  const original = synthetic('IND', 'A1234567');
  const lower = original.split('\n')[1];
  const broken =
    original.split('\n')[0] + '\n' + lower.slice(0, 14) + 'O' + lower.slice(15);
  const result = parsePassportMrz(broken, { birthCentury: 1900 });
  assert.equal(result.fields.dob, '');
  assert.equal(result.dateParts.dob.raw, '9O0102');
  assert.equal(result.checksValid, false);
  assert.equal(result.formatValid, false);
  assert.equal(result.lines[1][14], 'O');
});

test('calendar dates, leap years, unknown birth dates and explicit centuries are validated', () => {
  const impossible = parsePassportMrz(synthetic('CHN', 'E12345678', '990230'));
  assert.equal(impossible.formatValid, false);
  assert.equal(impossible.dateParts.dob.candidates.length, 0);
  const leap = synthetic('CHN', 'E12345678', '000229');
  assert.equal(
    parsePassportMrz(leap, { birthCentury: 2000 }).fields.dob,
    '2000-02-29'
  );
  assert.equal(parsePassportMrz(leap, { birthCentury: 1900 }).fields.dob, '');
  const unknown = parsePassportMrz(synthetic('IND', 'A1234567', '<<<<<<'));
  assert.equal(unknown.fields.dob, '');
  assert.equal(unknown.dateParts.dob.candidates.length, 0);
  assert.equal(unknown.formatValid, true);
  assert.equal(unknown.checksValid, true);
  assert.equal(
    parsePassportMrz(leap, { expiryCentury: 2020 }).fields.passportExpiry,
    ''
  );
});

test('whitespace/case changes are recorded, OCR page noise is ignored and multiple passports rejected', () => {
  const source = synthetic('CHN', 'E12345678');
  const spaced = source
    .split('\n')
    .map(
      (line) =>
        `  ${line.toLowerCase().slice(0, 20)} ${line.toLowerCase().slice(20)}  `
    )
    .join('\n');
  const result = parsePassportMrz(
    `PASSPORT\nOTHER VISIBLE TEXT\n${spaced}\nEND`
  );
  assert.equal(result.checksValid, true);
  assert.equal(result.corrections.length, 2);
  assert(result.rawLines[0].startsWith('  p<chn'));
  assert.equal(parsePassportMrz(source + '\n' + source).formatValid, false);
});

test('incomplete, oversized, unsupported and trailing data are never padded or truncated', () => {
  for (const source of [
    '',
    'P<CHNTEST<<SAMPLE',
    specimen.slice(0, -1),
    specimen + 'X',
    'X'.repeat(100001),
  ]) {
    const result = parsePassportMrz(source);
    assert.equal(result.formatValid, false);
    assert.equal(result.checksValid, false);
    assert.equal(result.fields.passportNumber, '');
  }
  assert.equal(
    parsePassportMrz(specimen.replace('PPUTO', 'V<UTO')).formatValid,
    false
  );
  assert.equal(mrzCheckDigit('L898902C3'), '6');
  assert.equal(mrzCheckDigit('A#'), null);
});

test('local OCR rejects unsupported, empty, oversized and spoofed image uploads', async () => {
  await assert.rejects(
    validatePassportImage(
      new File(['%PDF-'], 'doc.pdf', { type: 'application/pdf' })
    ),
    /PNG/
  );
  await assert.rejects(
    validatePassportImage(new File([], 'empty.jpg', { type: 'image/jpeg' })),
    /non-empty/
  );
  await assert.rejects(
    validatePassportImage(
      new File(['not a jpeg'], 'fake.jpg', { type: 'image/jpeg' })
    ),
    /signature/
  );
  await assert.rejects(
    validatePassportImage(
      new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'huge.png', {
        type: 'image/png',
      })
    ),
    /8 MB/
  );
  await validatePassportImage(
    new File([new Uint8Array([255, 216, 255, 224])], 'signature.jpg', {
      type: 'image/jpeg',
    })
  );
  await validatePassportImage(
    new File(
      [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])],
      'signature.png',
      { type: 'image/png' }
    )
  );
});
