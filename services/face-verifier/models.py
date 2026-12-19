"""Only pinned model bytes can be loaded. No request can choose a path/model."""
import hashlib
import json
from pathlib import Path
from settings import BASE

MANIFEST = json.loads((BASE / 'model-manifest.json').read_text())
MODELS = {row['id']: row for row in MANIFEST['models']}


def verified_model(model_dir: Path, model_id: str) -> Path:
    spec = MODELS[model_id]
    path = model_dir / spec['filename']
    if path.stat().st_size != spec['bytes']:
        raise ValueError('Pinned model size mismatch')
    with path.open('rb') as stream:
        actual = hashlib.file_digest(stream, 'sha256').hexdigest()
    if actual != spec['sha256']:
        raise ValueError('Pinned model digest mismatch')
    return path


MODEL_VERSION = 'sface-2021dec:' + MODELS['sface']['sha256']
