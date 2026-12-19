"""Fetch only pinned upstream assets and verify both size and SHA-256."""
import argparse
import hashlib
import json
from pathlib import Path
import urllib.request

BASE = Path(__file__).resolve().parent


def download(entry, destination):
    target = destination / entry['filename']
    if target.is_file() and target.stat().st_size == entry['bytes']:
        if hashlib.sha256(target.read_bytes()).hexdigest() == entry['sha256']:
            print(entry['id'] + ': verified')
            return
    temporary = target.with_suffix(target.suffix + '.partial')
    try:
        digest = hashlib.sha256()
        size = 0
        request = urllib.request.Request(entry['url'], headers={'User-Agent': 'WorkPass-model-downloader/1'})
        with urllib.request.urlopen(request, timeout=120) as response, temporary.open('wb') as output:
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > entry['bytes']:
                    raise ValueError('Downloaded model exceeds pinned size: ' + entry['id'])
                digest.update(chunk)
                output.write(chunk)
        if size != entry['bytes'] or digest.hexdigest() != entry['sha256']:
            raise ValueError('Downloaded model failed integrity verification: ' + entry['id'])
        temporary.replace(target)
        print(entry['id'] + ': downloaded and verified')
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pad', action='store_true', help='Also download the two MiniFASNet PAD models')
    parser.add_argument('--output', type=Path, default=BASE / 'models')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((BASE / 'model-manifest.json').read_text(encoding='utf-8'))
    for entry in manifest['models']:
        if entry['id'].startswith('minifas') and not args.pad:
            continue
        download(entry, args.output)


if __name__ == '__main__':
    main()
