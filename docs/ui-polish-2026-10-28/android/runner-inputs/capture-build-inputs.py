import datetime, hashlib, json, pathlib, sys

repo = pathlib.Path(__file__).resolve().parents[3]
stage = sys.argv[1]
destination = repo / 'work/ui-polish/android' / stage
destination.mkdir(parents=True, exist_ok=True)
if '--verify' in sys.argv:
    for name in ['compiled-inputs.json', 'jvm-inputs.json', 'instrumentation-inputs.json']:
        document = json.loads((destination / name).read_text(encoding='utf-8'))
        for row in document['files']:
            path = repo / row['path']
            assert path.stat().st_size == row['bytes'] and hashlib.sha256(path.read_bytes()).hexdigest() == row['sha256'], row['path']
        print(name, len(document['files']), 'unchanged')
else:
    assert not (destination / 'compiled-inputs.json').exists(), 'Immutable capture already exists'
    old = json.loads((repo / 'docs/hr-m3b1-2026-10-28/android/compiled-inputs.json').read_text(encoding='utf-8'))
    runtime = {repo / row['path'] for row in old['files']}
    runtime.update((repo / 'mobile/android/app/src/main').rglob('*'))
    runtime.update((repo / 'mobile/android/app/src/debug').rglob('*'))
    for name, paths in [('compiled-inputs', runtime), ('jvm-inputs', (repo / 'mobile/android/app/src/test').rglob('*')), ('instrumentation-inputs', (repo / 'mobile/android/app/src/androidTest').rglob('*'))]:
        files = sorted(path for path in paths if path.is_file())
        value = {'capturedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'scope': 'Immutable build input before UI polish ' + stage, 'version': '0.14.1', 'versionCode': 16,
                 'files': [{'path': path.relative_to(repo).as_posix(), 'bytes': path.stat().st_size, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()} for path in files]}
        (destination / (name + '.json')).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(name, len(files), 'captured')


