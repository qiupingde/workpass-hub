import base64
import hashlib
import json
import os
from pathlib import Path
import sys

import cv2
import pytest
from fastapi.testclient import TestClient

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from app import create_app
from engine import FaceEngine
from settings import Settings

TOKEN = 'test-only-token-not-for-deployment-123456789'
HASH_KEY = 'stable-test-only-fingerprint-key-123456789'


def encode(image):
    ok, result = cv2.imencode('.jpg', image)
    assert ok
    return base64.b64encode(result.tobytes()).decode('ascii')


@pytest.fixture(scope='session')
def samples():
    root = Path(os.environ.get('FACE_TEST_SAMPLES', str(BASE.parent.parent / 'work/face-verifier/samples')))
    entries = json.loads((BASE / 'test-samples.json').read_text(encoding='utf-8'))['samples']
    images = {}
    for sample in entries:
        path = root / sample['filename']
        assert path.is_file(), 'Run download_test_samples.py before real-model tests'
        assert hashlib.sha256(path.read_bytes()).hexdigest() == sample['sha256']
        images[sample['id']] = cv2.imread(str(path))
    # The original full-body sample has a 31px face, below our capture quality gate.
    # This crop tests identity inference only; upscaling does not create more detail.
    images['messi_face'] = cv2.resize(images['messi'][60:170, 195:280], (425, 550))
    return images


@pytest.fixture(scope='session')
def engine():
    instance = FaceEngine(Settings(token=TOKEN, capture_hash_key=HASH_KEY, pad_enabled=True))
    assert instance.ready, 'Download and verify the pinned YuNet/SFace models first'
    assert instance.pad is not None, 'Install requirements-pad.txt and download_models.py --pad'
    return instance


@pytest.fixture()
def client(engine):
    with TestClient(create_app(Settings(token=TOKEN, capture_hash_key=HASH_KEY), engine)) as instance:
        instance.headers['Authorization'] = 'Bearer ' + TOKEN
        yield instance
