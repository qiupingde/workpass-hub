from pathlib import Path
import json,shutil,hashlib,re,collections,datetime
r=Path(chr(92)*2+'?'+chr(92)+str(Path(__file__).resolve().parents[3]));w=r/'work/ui-polish/android';o=r/'docs/ui-polish-2026-10-28/android';o.mkdir(parents=True,exist_ok=True)
def copy(src,dst):
 dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(src,dst)
rows=[json.loads(x) for x in (w/'native-results.ndjson').read_text(encoding='utf-8-sig').splitlines() if x.strip()]
v1=hashlib.sha256((w/'run-live-v1.ps1').read_bytes()).hexdigest();v2=hashlib.sha256((w/'run-live-v2.ps1').read_bytes()).hexdigest();v3=hashlib.sha256((w/'run-live-v3.ps1').read_bytes()).hexdigest()
final='0b201f2522564b51a6f9dec4978aac53e8672c0d033a3db6801372df53360746'
chosen=[]
def choose(x,limit=None):
 files=sorted((w/x['evidence']).glob('*.png'))
 if limit:
  files=sorted(files,key=lambda f:(not any(k in f.name for k in ['today','final','after','recovered','profile']),f.name))[:limit]
 for f in files:
  if f not in chosen:chosen.append(f)
for x in rows:
 if x['apkSha256']==final and x['passed']:choose(x,3 if x['class'].endswith('#liveRoleModuleNavigationAndVisualStates') else None)
for x in rows:
 if not x['passed']:choose(x,1)
for x in rows:
 if x['apkSha256']!=final and x['passed'] and not x['class'].endswith('#liveRoleModuleNavigationAndVisualStates'):choose(x,1)
for x in rows:
 if x['apkSha256']!=final and x['passed'] and x['class'].endswith('#liveRoleModuleNavigationAndVisualStates'):choose(x,1)
chosen=set(chosen[:120])
expected={o/'native-evidence'/f.parent.name/f.name for f in chosen}
for p in (o/'native-evidence').rglob('*.png'):
 if p not in expected:
  p.relative_to(o/'native-evidence');assert p.suffix=='.png';p.unlink()
index=[]
for x in rows:
 for f in (w/x['evidence']).glob('*.png'):
  index.append({'path':f.relative_to(r).as_posix(),'bytes':f.stat().st_size,'sha256':hashlib.sha256(f.read_bytes()).hexdigest(),'apkSha256':x['apkSha256'],'publicPath':('native-evidence/'+f.parent.name+'/'+f.name) if f in chosen else None,'note':'Published representative' if f in chosen else 'Original retained locally; omitted from Git to keep repository size bounded; available in separately scanned complete evidence ZIP'})
(o/'all-screenshots-index.json').write_text(json.dumps({'scope':'All screenshots retain exact local provenance; publicPath null means not present in Git','files':index},indent=2)+'\n')
for x in rows:
 log=(w/x['log']).read_text(encoding='utf-8-sig');m=re.search(r'OK \((\d+) tests?\)',log);x['runnerReportedPassed']=x['passed'];x['skipped']=bool(re.search(r'INSTRUMENTATION_STATUS_CODE: -[34]',log));x['passed']=x['passed'] and not x['skipped'];x['passedTestExecutions']=int(m.group(1)) if x['passed'] and m else 0
 x['executedRunnerSha256']=v3 if x.get('runnerSha256')==v3 else (v2 if 'transportPort' in x else v1)
 x['runnerHashMetadataNote']='executed runner inferred from immutable v1/v2 record layout; original runnerSha256 sampled at end and retained in raw archive'
 copy(w/x['log'],o/'native-logs'/x['log'])
 for f in (w/x['evidence']).glob('*'):
  if f.suffix=='.json' or (f.suffix=='.png' and f in chosen):copy(f,o/'native-evidence'/x['evidence']/f.name)
copy(w/'native-results.ndjson',o/'native-results-raw.ndjson')
(o/'native-results.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
for stage in sorted(p for p in w.iterdir() if p.is_dir() and re.fullmatch(r'(main|native)\d+',p.name)):
 for f in stage.glob('*.json'):copy(f,o/'builds'/stage.name/f.name)
 if stage.name=='main04':
  for f in stage.rglob('*.xml'):copy(f,o/'builds'/stage.name/f.relative_to(stage))
 for suffix in ['-build.txt']:
  f=w/(stage.name+suffix)
  if f.exists():copy(f,o/'builds'/f.name)
 for f in stage.glob('*.apk'):
  (o/'builds'/stage.name/(f.name+'.sha256')).write_text(hashlib.sha256(f.read_bytes()).hexdigest()+'  '+f.name+'\n')
for pattern in ['drop-*.ndjson','device-inventory.json','fixture-public.json','*leave*cleanup.json','*cleanup*.log','compat-sdk-install.txt','compat26-create.txt','compat29-create.txt']:
 for f in w.glob(pattern):copy(f,o/'supporting'/f.name)
for name in ['capture-build-inputs.py','collect-build.py','run-live-v1.ps1','run-live-v2.ps1','run-live-v3.ps1','run-recovery.ps1','drop-response-proxy.cjs','seed-live.mjs','seed-payroll.mjs','cleanup-obsolete-leave-test.mjs','cleanup-native10-leave.mjs']:
 copy(w/name,o/'runner-inputs'/name)
for f in (r/'mobile/android/app/src/androidTest').rglob('*'):
 if f.is_file():copy(f,o/'runner-inputs/final-androidTest'/f.relative_to(r/'mobile/android/app/src/androidTest'))
summary={'capturedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'nativeAttempts':len(rows),'passedAttempts':sum(x['passed'] for x in rows),'failedAttempts':sum(not x['passed'] and not x['skipped'] for x in rows),'skippedAttempts':sum(x['skipped'] for x in rows),'passedTestExecutions':sum(x['passedTestExecutions'] for x in rows),'distinctClasses':len({x['class'].split('#')[0] for x in rows}),'screenshots':len(index),'publishedScreenshots':len(chosen),'byApk':[]}
for sha in dict.fromkeys(x['apkSha256'] for x in rows):
 a=[x for x in rows if x['apkSha256']==sha];summary['byApk'].append({'apkSha256':sha,'attempts':len(a),'passedAttempts':sum(x['passed'] for x in a),'failedAttempts':sum(not x['passed'] and not x['skipped'] for x in a),'skippedAttempts':sum(x['skipped'] for x in a),'passedTestExecutions':sum(x['passedTestExecutions'] for x in a)})
(o/'summary.json').write_text(json.dumps(summary,indent=2)+'\n');print(json.dumps(summary,indent=2))
