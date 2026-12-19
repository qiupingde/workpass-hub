"""Optional public upstream samples. Never reads or uploads employee photographs."""
import argparse
import json
from pathlib import Path
from download_models import BASE, download

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=BASE.parent.parent / 'work/face-verifier/samples')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((BASE / 'test-samples.json').read_text(encoding='utf-8'))
    for sample in manifest['samples']:
        download(sample, args.output)
