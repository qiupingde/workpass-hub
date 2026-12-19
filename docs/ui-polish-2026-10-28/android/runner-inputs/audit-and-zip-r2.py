from pathlib import Path
import json,hashlib,re,subprocess,datetime,zipfile,os
base=Path(__file__).resolve().parents[3];r=Path(chr(92)*2+'?'+chr(92)+str(base));w=r/'work/ui-polish/android';o=r/'docs/ui-polish-2026-10-28/android';secrets=set()
def visit(v):
 if isinstance(v,dict):
  for k,x in v.items():
   if k.lower() in ['password','cookie','cookies','authorization','requestkey','idempotencykey'] and isinstance(x,str) and len(x)>8:
    secrets.add(x)
    if k.lower()=='cookie':
     for m in re.finditer(r'(?:^|;\s*)[^=;]+=([^;]+)',x):
      if len(m.group(1))>12:secrets.add(m.group(1))
   visit(x)
 elif isinstance(v,list):
  for x in v:visit(x)
private=list(w.glob('*private*.json'))+[r/'work/m3b2/android/fixture-private.json',r/'work/m3b2/android/private-args.json',r/'work/qa-2026-10-26/android-private-state.json']
for p in private:
 if p.exists():visit(json.loads(p.read_text(encoding='utf-8-sig')))
adb='C:/Users/Administrator/Documents/Codex/2026-10-26/new-chat/work/android-sdk/platform-tools/adb.exe'
probe=subprocess.run([adb,'-s','emulator-5554','shell','run-as','com.workpasshub.android.debug','cat','files/qa-m3b2-original-receipt.json'],capture_output=True,text=True,check=True);visit(json.loads(probe.stdout))
rows=[json.loads(x) for x in (w/'native-results.ndjson').read_text(encoding='utf-8-sig').splitlines()]
raw=set()
for x in rows:
 raw.add(w/x['log'])
 for f in (w/x['evidence']).glob('*'):
  if f.suffix in ['.png','.json']:raw.add(f)
public=[p for p in o.rglob('*') if p.is_file() and p.name not in ['privacy-scan.json','evidence-manifest.json','complete-evidence-zip.json']]
for p in list(raw)+public:
 assert p.suffix not in ['.apk','.db','.bin','.jks','.keystore','.toml'],str(p)
 assert 'private' not in p.name.lower() or p.suffix=='.png',str(p)
 data=p.read_bytes()
 assert not any(secret.encode() in data for secret in secrets),'Exact secret in '+str(p.relative_to(r))
 if p.suffix in ['.json','.ndjson']:
  docs=[json.loads(line) for line in data.decode('utf-8-sig').splitlines() if line.strip()] if p.suffix=='.ndjson' else [json.loads(data)]
  def check(v):
   if isinstance(v,dict):
    for k,x in v.items():
     assert k.lower() not in ['password','cookie','cookies','authorization','requestkey','idempotencykey'],str(p.relative_to(r));check(x)
   elif isinstance(v,list):
    for x in v:check(x)
  for d in docs:check(d)
for p in [o/'README.md',o/'module-matrix.md']:
 for target in re.findall(r'\]\(([^)]+)\)',p.read_text(encoding='utf8')):
  if target not in ['privacy-scan.json','evidence-manifest.json'] and not target.startswith(('http:','https:','#')):assert Path(os.path.normpath(str(p.parent/target))).exists(),target
report={'scannedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'scope':'Published subset plus all raw PNG/JSON and execution logs selected for complete evidence ZIP. Credentials and original request key values are not printed. Synthetic user identifiers may appear in screenshots.','publicFiles':len(public),'rawEvidenceAndLogFiles':len(raw),'exactPrivateValuesChecked':len(secrets),'matches':0,'jsonSensitiveFieldsFound':0,'localLinksValid':True,'excluded':['private fixture/arguments','cookies/passwords','raw request keys','application journal ciphertext/Keystore','database/APK binaries']}
(o/'privacy-scan.json').write_text(json.dumps(report,indent=2)+'\n')
zip_path=r.parent/'WorkPassHub-0.14.1-Android-QA-r2.zip'
assert not zip_path.exists(), 'Revision ZIP is immutable; choose a new revision instead of overwriting'
with zipfile.ZipFile(zip_path,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for p in sorted(raw):z.write(p,'raw/'+p.relative_to(w).as_posix())
 for p in sorted(public):z.write(p,'public/'+p.relative_to(o).as_posix())
 z.write(o/'privacy-scan.json','public/privacy-scan.json')
 contents=[]
 for p in sorted(raw):contents.append({'path':'raw/'+p.relative_to(w).as_posix(),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
 for p in sorted(public)+[o/'privacy-scan.json']:contents.append({'path':'public/'+p.relative_to(o).as_posix(),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
 z.writestr('zip-content-manifest.json',json.dumps({'revision':2,'scope':'All ZIP entries except this manifest; public external ZIP hash metadata intentionally stays outside to avoid self-reference','files':contents},indent=2)+'\n')
zip_info={'path':str(base.parent/'WorkPassHub-0.14.1-Android-QA-r2.zip'),'bytes':zip_path.stat().st_size,'sha256':hashlib.sha256(zip_path.read_bytes()).hexdigest(),'revision':2,'previousArtifact':json.loads((o/'complete-evidence-zip-r1.json').read_text()),'scope':'Only privacy-scanned evidence; public paths corrected, original raw filenames retained. Internal zip-content-manifest.json verifies all entries; external ZIP metadata excluded to avoid self-reference.'}
(o/'complete-evidence-zip.json').write_text(json.dumps(zip_info,indent=2)+'\n')
manifest=[]
for p in sorted(o.rglob('*')):
 if p.is_file() and p.name!='evidence-manifest.json':manifest.append({'path':p.relative_to(o).as_posix(),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
(o/'evidence-manifest.json').write_text(json.dumps({'files':manifest},indent=2)+'\n')
print(json.dumps({'publicFiles':len(manifest),'publicBytes':sum(x['bytes'] for x in manifest),'rawFiles':len(raw),'privateValueMatches':0,'zip':zip_info},indent=2))
