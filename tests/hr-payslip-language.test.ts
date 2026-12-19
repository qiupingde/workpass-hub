import assert from 'node:assert/strict';
import { test } from 'node:test';

import { payslipLanguage } from '../src/config/hr/payslip-language';

test('payslip translation selects nationality automatically but accepts an employee-specific override', () => {
  for (const [country, language] of [
    ['BGD', 'bn'],
    ['Bangladeshi', 'bn'],
    ['Malaysia', 'ms'],
    ['THA', 'th'],
    ['India', 'hi'],
    ['MMR', 'my'],
    ['中国', 'zh'],
    ['Singapore', 'en'],
    ['', 'en'],
    ['Unrecognized', 'en'],
  ])
    assert.equal(payslipLanguage('auto', country), language);
  assert.equal(payslipLanguage('ta', 'India'), 'ta');
  assert.equal(payslipLanguage('en', 'Bangladesh'), 'en');
  assert.equal(payslipLanguage('invalid', 'India'), null);
});

test('regional defaults require a matching country and yield to personal choice', () => {
  assert.equal(payslipLanguage('auto', 'India', 'Tamil Nadu'), 'ta');
  assert.equal(payslipLanguage('auto', 'IND', 'தமிழ்நாடு'), 'ta');
  assert.equal(payslipLanguage('auto', 'India', 'Other state'), 'hi');
  assert.equal(payslipLanguage('auto', 'Bangladesh', 'Tamil Nadu'), 'bn');
  assert.equal(payslipLanguage('en', 'India', 'Tamil Nadu'), 'en');
  assert.equal(payslipLanguage('hi', 'India', 'Tamil Nadu'), 'hi');
});

test('native country names select supported languages without overriding employee choice', () => {
  for (const [country, language] of [
    [' বাংলাদেশ ', 'bn'],
    ['ประเทศไทย', 'th'],
    ['भारत', 'hi'],
    ['இந்தியா', 'hi'],
    ['မြန်မာ', 'my'],
    ['မြန်မာနိုင်ငံ', 'my'],
  ]) {
    assert.equal(payslipLanguage('auto', country), language, country);
    assert.equal(payslipLanguage('en', country), 'en', country);
  }
  assert.equal(payslipLanguage('auto', 'இந்தியா', 'தமிழ்நாடு'), 'ta');
  assert.equal(payslipLanguage('auto', 'বাংলাদেশ', 'தமிழ்நாடு'), 'bn');
  assert.equal(payslipLanguage('auto', 'not a known country'), 'en');
});

test('unknown nationality text cannot resolve inherited object properties', () => {
  for (const nationality of ['constructor', '__proto__', '  CONSTRUCTOR  ']) {
    assert.equal(payslipLanguage('auto', nationality, 'Tamil Nadu'), 'en');
    assert.equal(payslipLanguage('bn', nationality), 'bn');
  }
});
