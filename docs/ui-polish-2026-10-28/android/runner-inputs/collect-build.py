import hashlib, json, pathlib, shutil, sys, xml.etree.ElementTree as ET
repo = pathlib.Path(__file__).resolve().parents[3]
stage = repo / 'work/ui-polish/android' / sys.argv[1]
assert not (stage/'result.json').exists(), 'Immutable candidate output already exists'
build = repo/'mobile/android/app/build'
artifacts = []
for source in ['outputs/apk/debug/app-debug.apk','outputs/apk/release/app-release-unsigned.apk','outputs/apk/androidTest/debug/app-debug-androidTest.apk']:
    src = build/source
    target = stage/src.name
    shutil.copyfile(src, target)
    artifacts.append({'path': target.name, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest()})
jvm=[]
for variant in ['Debug','Release']:
    target=stage/('jvm-'+variant.lower())
    shutil.copytree(build/f'test-results/test{variant}UnitTest',target)
    rows=[ET.parse(p).getroot() for p in target.glob('*.xml')]
    values={key:sum(int(row.get(key,'0')) for row in rows) for key in ['tests','failures','errors']}
    jvm.append({'variant':variant,**values})
lint=[]
for variant in ['debug','release']:
    src=build/f'reports/lint-results-{variant}.xml'
    shutil.copyfile(src,stage/src.name)
    issues=ET.parse(src).getroot().findall('issue')
    lint.append({'variant':variant,'errors':sum(x.get('severity') in ('Error','Fatal') for x in issues),'warnings':sum(x.get('severity')=='Warning' for x in issues)})
value={'scope':'Immutable candidate build results; native service/UI acceptance not yet executed','artifacts':artifacts,'jvm':jvm,'lint':lint}
(stage/'result.json').write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8')
print(json.dumps(value,indent=2))


