import asyncio
import base64
from dataclasses import replace
import io
import json
from pathlib import Path
import time

import cv2
import numpy as np
from PIL import Image
import pytest

from app import InternalBoundary
from conftest import BASE, TOKEN, HASH_KEY, encode
from engine import FaceEngine, decode_image
from errors import FaceError
from models import MODEL_VERSION, verified_model
from settings import MAX_BODY_BYTES, Settings


def test_public_health_has_no_secrets(client):
    client.headers.pop('Authorization')
    response = client.get('/health')
    assert response.status_code == 200
    assert response.json()['ready'] is True
    assert response.json()['livenessAvailable'] is True
    assert TOKEN not in response.text
    assert 'url' not in response.text.lower()
    assert response.headers['cache-control'] == 'no-store'


@pytest.mark.parametrize('authorization', [None, 'Bearer wrong', 'Basic invalid'])
def test_authentication_precedes_image_parsing(client, authorization):
    client.headers.pop('Authorization')
    if authorization:
        client.headers['Authorization'] = authorization
    response = client.post('/v1/templates', json={'imageBase64': 'private-image-input'})
    assert response.status_code == 401
    assert 'private-image-input' not in response.text


def test_schema_errors_do_not_echo_input(client):
    response = client.post('/v1/templates', json={'imageBase64': {'photo': 'secret-content'}})
    assert response.status_code == 422
    assert 'secret-content' not in response.text


def test_invalid_image(client):
    response = client.post('/v1/templates', json={'imageBase64': 'not a photograph'})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'INVALID_IMAGE'


def test_busy_engine_rejects_without_processing_or_exposing_image(client, engine):
    assert engine.lock.acquire(blocking=False)
    try:
        response = client.post('/v1/templates', json={'imageBase64': 'synthetic-private-image'})
        assert response.status_code == 503
        assert response.json()['error']['code'] == 'BUSY'
        assert 'synthetic-private-image' not in response.text
    finally:
        engine.lock.release()
    response = client.post('/v1/templates', json={'imageBase64': 'not a photograph'})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'INVALID_IMAGE'


@pytest.mark.parametrize('width,height', [(400, 400), (720, 960), (960, 720)])
def test_no_face(client, width, height):
    blank = np.full((height, width, 3), 120, dtype=np.uint8)
    response = client.post('/v1/templates', json={'imageBase64': encode(blank)})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'NO_FACE'


def test_multiple_faces(client, samples):
    pair = np.hstack([samples['lena'], samples['lena']])
    response = client.post('/v1/templates', json={'imageBase64': encode(pair)})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'MULTIPLE_FACES'


def close_up_jpeg(samples, bounds, size):
    left, top, right, bottom = bounds
    photo = cv2.resize(samples['lena'][top:bottom, left:right], size)
    ok, jpeg = cv2.imencode('.jpg', photo, [cv2.IMWRITE_JPEG_QUALITY, 88])
    assert ok
    return base64.b64encode(jpeg.tobytes()).decode('ascii')


@pytest.mark.parametrize('size,bounds', [
    pytest.param((720, 960), (195, 179, 375, 419), id='portrait'),
    pytest.param((960, 720), (160, 194, 420, 389), id='landscape-edge'),
])
def test_phone_size_close_up_uses_original_image_coordinates(client, samples, size, bounds):
    image = close_up_jpeg(samples, bounds, size)
    response = client.post('/v1/templates', json={'imageBase64': image, 'requireLiveness': True})
    assert response.status_code == 200, response.json().get('error', {}).get('code')
    result = response.json()
    width, height = size
    assert (result['quality']['imageWidth'], result['quality']['imageHeight']) == size
    assert 400 < result['quality']['faceWidth'] <= width
    assert 550 < result['quality']['faceHeight'] <= height
    assert 0.9 <= result['quality']['detectionScore'] <= 1
    feature = np.frombuffer(base64.b64decode(result['template']['data']), dtype='<f4')
    assert feature.shape == (128,)
    assert np.linalg.norm(feature) == pytest.approx(1.0, abs=1e-6)
    reference = client.post('/v1/templates', json={'imageBase64': encode(samples['lena'])})
    reference_feature = np.frombuffer(base64.b64decode(reference.json()['template']['data']), dtype='<f4')
    assert float(np.dot(feature, reference_feature)) > 0.6
    assert result['liveness']['status'] in ('passed', 'failed')
    assert result['accepted'] is (result['liveness']['status'] == 'passed')


def test_close_up_with_substantial_edge_overshoot_is_rejected(client, samples):
    image = close_up_jpeg(samples, (168, 185, 416, 371), (960, 720))
    response = client.post('/v1/templates', json={'imageBase64': image})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'FACE_CROPPED'


def test_detects_face_with_confidence_below_previous_cutoff(client, samples):
    image = close_up_jpeg(samples, (132, 180, 452, 420), (960, 720))
    response = client.post('/v1/templates', json={'imageBase64': image})
    assert response.status_code == 200, response.json().get('error', {}).get('code')
    assert 0.75 <= response.json()['quality']['detectionScore'] < 0.9


def test_detection_threshold_defaults_and_can_be_raised(monkeypatch):
    monkeypatch.setenv('FACE_SERVICE_TOKEN', TOKEN)
    monkeypatch.setenv('FACE_CAPTURE_FINGERPRINT_KEY', HASH_KEY)
    monkeypatch.delenv('FACE_DETECTION_THRESHOLD', raising=False)
    assert Settings.from_env().detection_threshold == 0.75
    monkeypatch.setenv('FACE_DETECTION_THRESHOLD', '0.9')
    assert Settings.from_env().detection_threshold == 0.9


@pytest.mark.parametrize('invalid', ['0.74', '1', 'nan', 'inf', 'invalid'])
def test_detection_threshold_rejects_invalid_values(monkeypatch, invalid):
    monkeypatch.setenv('FACE_SERVICE_TOKEN', TOKEN)
    monkeypatch.setenv('FACE_CAPTURE_FINGERPRINT_KEY', HASH_KEY)
    monkeypatch.setenv('FACE_DETECTION_THRESHOLD', invalid)
    with pytest.raises(ValueError, match='FACE_DETECTION_THRESHOLD'):
        Settings.from_env()


def test_small_face_rejected(client, samples):
    response = client.post('/v1/templates', json={'imageBase64': encode(samples['messi'])})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'FACE_TOO_SMALL'


def test_pixel_limit_before_full_decode():
    output = io.BytesIO()
    Image.new('RGB', (4000, 4000)).save(output, 'PNG')
    encoded = base64.b64encode(output.getvalue()).decode()
    with pytest.raises(FaceError) as error:
        decode_image(encoded, Settings(token=TOKEN, capture_hash_key=HASH_KEY))
    assert error.value.code == 'IMAGE_TOO_LARGE'


def test_byte_limit_before_decode():
    with pytest.raises(FaceError) as error:
        decode_image('a' * 100, Settings(token=TOKEN, capture_hash_key=HASH_KEY, max_image_bytes=10))
    assert error.value.status == 413


def test_request_body_size(client):
    response = client.post('/v1/templates', content=b'x' * (MAX_BODY_BYTES + 1))
    assert response.status_code == 413


def test_chunked_body_limit():
    called = []
    messages = []
    async def never_called(scope, receive, send):
        called.append(True)
    async def receive():
        return {'type': 'http.request', 'body': b'x' * (MAX_BODY_BYTES // 2 + 1), 'more_body': True}
    async def send(message):
        messages.append(message)
    boundary = InternalBoundary(never_called, TOKEN)
    scope = {'type': 'http', 'path': '/v1/templates', 'headers': [(b'authorization', ('Bearer ' + TOKEN).encode())]}
    asyncio.run(boundary(scope, receive, send))
    assert not called
    assert messages[0]['status'] == 413


def test_corrupt_model_fails_integrity(tmp_path):
    (tmp_path / 'face_detection_yunet_2023mar.onnx').write_bytes(b'bad model')
    with pytest.raises(ValueError):
        verified_model(tmp_path, 'yunet')


def test_absent_models_health_unavailable(tmp_path):
    unavailable = FaceEngine(Settings(token=TOKEN, capture_hash_key=HASH_KEY, model_dir=tmp_path, pad_enabled=True))
    assert unavailable.health()['ready'] is False
    assert unavailable.health()['livenessAvailable'] is False


def test_decoded_pixel_fingerprint_ignores_jpeg_trailing_bytes_and_requires_key(client, samples):
    original = base64.b64decode(encode(samples['lena']))
    def enroll(payload):
        response = client.post('/v1/templates', json={'imageBase64': base64.b64encode(payload).decode()})
        assert response.status_code == 200
        return response.json()['captureFingerprint']
    first = enroll(original)
    second = enroll(original + b'\x01')
    assert first == second
    assert first['version'] == 'decoded-bgr-hmac-v1'
    assert len(first['digest']) == 64
    with pytest.raises(ValueError, match='FACE_CAPTURE_FINGERPRINT_KEY'):
        Settings(token=TOKEN)
    with pytest.raises(ValueError, match='separate'):
        Settings(token=TOKEN, capture_hash_key=TOKEN)
    assert HASH_KEY not in repr(Settings(token=TOKEN, capture_hash_key=HASH_KEY))


def test_capture_key_survives_service_token_rotation_but_key_rotation_breaks_history(engine, samples, monkeypatch):
    image = encode(samples['lena'])
    first = engine.template(image)['captureFingerprint']['digest']
    monkeypatch.setattr(engine, 'settings', replace(engine.settings, token='rotated-service-token-' + 'x' * 40))
    assert engine.template(image)['captureFingerprint']['digest'] == first
    monkeypatch.setattr(engine, 'settings', replace(engine.settings, capture_hash_key='rotated-fingerprint-key-' + 'x' * 40))
    assert engine.template(image)['captureFingerprint']['digest'] != first


def test_actual_identity_match_and_mismatch(client, samples):
    start = time.perf_counter()
    image = encode(samples['lena'])
    enrollment = client.post('/v1/templates', json={'imageBase64': image})
    assert enrollment.status_code == 200
    result = enrollment.json()
    assert result['accepted'] is True
    assert result['liveness']['status'] == 'not_requested'
    template = result['template']
    assert len(base64.b64decode(template['data'])) == 512
    assert template['modelVersion'] == MODEL_VERSION
    thumbnail = base64.b64decode(result['reviewImageBase64'])
    assert len(thumbnail) <= 60 * 1024
    with Image.open(io.BytesIO(thumbnail)) as photo:
        assert photo.format == 'JPEG'
        assert max(photo.size) <= 320
    match = client.post('/v1/verify', json={'imageBase64': image, 'template': template, 'requireLiveness': False})
    assert match.status_code == 200
    assert match.json()['matched'] is True
    assert match.json()['accepted'] is True
    mismatch = client.post('/v1/verify', json={'imageBase64': encode(samples['messi_face']), 'template': template, 'requireLiveness': False})
    assert mismatch.status_code == 200
    assert mismatch.json()['matched'] is False
    assert mismatch.json()['accepted'] is False
    # Scores only; do not save photographs, embeddings or bearer tokens in the report.
    report = {'sameImageCosine': match.json()['score'], 'differentPersonCosine': mismatch.json()['score'],
              'threshold': match.json()['threshold'], 'elapsedSeconds': round(time.perf_counter() - start, 3),
              'modelVersion': MODEL_VERSION, 'reviewThumbnailBytes': len(thumbnail),
              'interpretation': 'Two public sample identities; pipeline smoke test, not measured biometric accuracy.'}
    target = BASE / 'test-results'
    target.mkdir(exist_ok=True)
    (target / 'identity-smoke.json').write_text(json.dumps(report, indent=2), encoding='utf-8')


def test_model_version_reenrollment_required(client, samples):
    image = encode(samples['lena'])
    template = client.post('/v1/templates', json={'imageBase64': image}).json()['template']
    template['modelVersion'] = 'another-model'
    response = client.post('/v1/verify', json={'imageBase64': image, 'template': template})
    assert response.status_code == 409


def test_invalid_template_values(client, samples):
    template = {'modelVersion': MODEL_VERSION, 'encoding': 'float32-le-base64', 'dimensions': 128,
                'data': base64.b64encode(np.full(128, np.nan, dtype='<f4').tobytes()).decode()}
    response = client.post('/v1/verify', json={'imageBase64': encode(samples['lena']), 'template': template})
    assert response.status_code == 422
    assert response.json()['error']['code'] == 'INVALID_TEMPLATE'


def test_actual_pad_public_reference_examples(engine, samples):
    report = []
    for name, expected in [('pad_real', 'passed'), ('pad_spoof1', 'failed'), ('pad_spoof2', 'failed')]:
        result = engine.template(encode(samples[name]), True)
        report.append({'sample': name, **result['liveness'], 'accepted': result['accepted']})
        assert result['liveness']['status'] == expected
        assert result['accepted'] is (expected == 'passed')
    target = BASE / 'test-results'
    target.mkdir(exist_ok=True)
    (target / 'pad-smoke.json').write_text(json.dumps(report, indent=2), encoding='utf-8')


def test_missing_pad_fails_closed(engine, samples, monkeypatch):
    monkeypatch.setattr(engine, 'pad', None)
    result = engine.template(encode(samples['lena']), True)
    assert result['accepted'] is False
    assert result['liveness']['status'] == 'unavailable'
    verification = engine.verify(encode(samples['lena']), result['template'], True)
    assert verification['matched'] is True
    assert verification['accepted'] is False


def test_pad_failure_fails_closed(engine, samples, monkeypatch):
    class BrokenPAD:
        def evaluate(self, image, face):
            raise RuntimeError('simulate internal failure')
    monkeypatch.setattr(engine, 'pad', BrokenPAD())
    result = engine.template(encode(samples['lena']), True)
    assert result['accepted'] is False
    assert result['liveness']['status'] == 'unavailable'


def test_busy_engine_is_bounded(engine, samples):
    engine.lock.acquire()
    try:
        with pytest.raises(FaceError) as error:
            engine.template(encode(samples['lena']))
        assert error.value.code == 'BUSY'
    finally:
        engine.lock.release()
