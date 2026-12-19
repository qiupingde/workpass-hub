import json,subprocess,pathlib,sys,os,shutil
p=pathlib.Path('work/business-journey-20261029/payslip-switch-live');f=json.loads((p/'private-args.json').read_text(encoding='utf-8'))
adb=os.environ.get('ADB') or shutil.which('adb')
serial=os.environ.get('ANDROID_SERIAL')
if not adb or not serial or not serial.startswith('emulator-'): raise SystemExit('Set ADB and ANDROID_SERIAL for an isolated test emulator')
cmd=[adb,'-s',serial,'shell','am','instrument','-w','-r','-e','class','com.workpasshub.android.LivePayslipAccessQaTest','-e','payslipLive','true']
for key in ['companyId','personId','employeeNumber','password','membershipId','version','adminCookie']:cmd+=['-e',key,str(f[key])]
cmd+=['com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner']
r=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace')
out=r.stdout.replace(str(f['password']),'[synthetic credential removed]').replace(str(f['adminCookie']),'[synthetic cookie removed]')
(p/'instrument.log.txt').write_text(out,encoding='utf-8')
print('\n'.join(out.splitlines()[-18:]));sys.exit(0 if r.returncode==0 and 'OK (1 test)' in out else 1)
