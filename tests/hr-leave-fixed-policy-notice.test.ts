import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('fixed-policy time notice has translated Web and Android resources for every supported locale', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'my', 'hi', 'ta', 'th']) {
    const messages = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    assert.ok(
      messages['hr.leaveManagement.fixedPolicyTimeNotice'],
      `${locale} web`
    );
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${folder}/strings.xml`,
      'utf8'
    );
    assert.match(
      xml,
      /<string name="leave_fixed_policy_time_notice">[^<]+<\/string>/,
      `${locale} Android`
    );
  }
});

test('notice is limited to policy-based previews in each client', () => {
  const web = readFileSync(
    'src/blocks/hr/leave-workspace/request-form.tsx',
    'utf8'
  );
  const android = readFileSync(
    'mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveDetails.kt',
    'utf8'
  );
  assert.match(web, /current\.policyId\s*&&[\s\S]{0,150}fixedPolicyTimeNotice/);
  assert.match(
    android,
    /preview\.policyId != null\) Text\(stringResource\(R\.string\.leave_fixed_policy_time_notice\)/
  );
});
