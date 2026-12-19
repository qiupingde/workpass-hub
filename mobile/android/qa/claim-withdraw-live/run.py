import datetime, json, os, pathlib, re, subprocess, sys

run_name = os.environ.get('QA_FIXTURE_NAME')
if run_name and not re.fullmatch(r'claim-withdraw-ui-\d{8}(?:-[a-z0-9]{1,12})?', run_name):
    raise SystemExit('Invalid isolated fixture name')
folder = pathlib.Path('work/business-journey-20261029') / (run_name or ('claim-discard-upload-v2-live' if os.environ.get('QA_WITH_PENDING') == '1' else 'claim-withdraw-attachment-v3-live' if os.environ.get('QA_WITH_ATTACHMENT') == '1' else 'claim-withdraw-live'))
fixture = json.loads((folder / 'private-fixture.json').read_text(encoding='utf8'))
adb, serial = os.environ.get('ADB'), os.environ.get('ANDROID_SERIAL')
if not adb or not serial or not serial.startswith('emulator-'):
    raise SystemExit('An explicitly selected emulator and adb are required')
emulator = subprocess.check_output([adb, '-s', serial, 'shell', 'getprop', 'ro.kernel.qemu'], text=True).strip()
if emulator != '1': raise SystemExit('Refusing a physical device')
args = [adb, '-s', serial, 'shell', 'am', 'instrument', '-w', '-r', '-e', 'class', 'com.workpasshub.android.LiveClaimDraftWithdrawalQaTest', '-e', 'withdrawLive', 'true', '-e', 'server', 'http://127.0.0.1:3108']
for name in ('companyCode', 'companyId', 'employeeNumber', 'password', 'claimId'):
    args += ['-e', name, str(fixture[name])]
if fixture.get('attachmentId'): args += ['-e', 'attachmentId', fixture['attachmentId']]
if fixture.get('pendingUploadId'): args += ['-e', 'pendingUploadId', fixture['pendingUploadId']]
application_id = os.environ.get('QA_TEST_APPLICATION_ID', 'com.workpasshub.android.debug')
if not re.fullmatch(r'com\.workpasshub\.android\.[a-z0-9]+', application_id):
    raise SystemExit('Expected an isolated test application id')
args += [application_id + '.test/androidx.test.runner.AndroidJUnitRunner']
result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf8', errors='replace')
output = result.stdout.replace(fixture['password'], '[synthetic credential removed]')
(folder / 'instrument.log.txt').write_text(output, encoding='utf8')
(folder / ('instrument-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '.log.txt')).write_text(output, encoding='utf8')
print('\n'.join(output.splitlines()[-20:]))
sys.exit(0 if result.returncode == 0 and 'OK (1 test)' in output else 1)
