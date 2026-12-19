import base64
import binascii
import io
import hashlib
import hmac
import struct
import threading
import warnings
import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from errors import FaceError
from models import MODEL_VERSION, verified_model
from settings import Settings

CAPTURE_FINGERPRINT_VERSION = 'decoded-bgr-hmac-v1'
DETECTION_FALLBACK_SIDES = (480, 320)
FACE_EDGE_TOLERANCE = 0.05


def decode_image(encoded: str, settings: Settings):
    if len(encoded) > ((settings.max_image_bytes + 2) // 3) * 4:
        raise FaceError('IMAGE_TOO_LARGE', 'Image exceeds the byte limit.', 413)
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise FaceError('INVALID_IMAGE', 'Image must be valid base64 JPEG or PNG.') from None
    if len(raw) > settings.max_image_bytes:
        raise FaceError('IMAGE_TOO_LARGE', 'Image exceeds the byte limit.', 413)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as image:
                if image.format not in ('JPEG', 'PNG') or getattr(image, 'n_frames', 1) != 1:
                    raise FaceError('INVALID_IMAGE', 'Only single-frame JPEG and PNG are supported.')
                width, height = image.size
                if width * height > settings.max_pixels or max(width, height) > 10000:
                    raise FaceError('IMAGE_TOO_LARGE', 'Image exceeds the pixel limit.', 413)
                if min(width, height) < 64:
                    raise FaceError('IMAGE_TOO_SMALL', 'Image is too small.')
                image.load()
                normalized = ImageOps.exif_transpose(image).convert('RGB')
                normalized.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
                return cv2.cvtColor(np.asarray(normalized), cv2.COLOR_RGB2BGR)
    except FaceError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError,
            Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise FaceError('INVALID_IMAGE', 'Image could not be decoded safely.') from None


class FaceEngine:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.ready = False
        self.pad = None
        self.lock = threading.Lock()
        cv2.setNumThreads(2)
        try:
            detector_path = verified_model(settings.model_dir, 'yunet')
            recognizer_path = verified_model(settings.model_dir, 'sface')
            self.detector = cv2.FaceDetectorYN.create(
                str(detector_path), '', (320, 320), settings.detection_threshold, 0.3, 5000,
            )
            self.recognizer = cv2.FaceRecognizerSF.create(str(recognizer_path), '')
            self.ready = True
        except (OSError, ValueError, cv2.error):
            # Do not expose local paths/exception payloads. /health reports unavailable.
            self.ready = False
        if settings.pad_enabled:
            try:
                from pad import PassivePAD
                self.pad = PassivePAD(settings)
            except Exception:
                self.pad = None

    def health(self):
        return {'status': 'ready' if self.ready else 'unavailable', 'ready': self.ready,
                'modelVersion': MODEL_VERSION, 'livenessAvailable': self.pad is not None,
                'livenessMethod': 'passive-rgb-single-frame' if self.pad else None,
                'templateDimensions': 128, 'captureFingerprintVersion': CAPTURE_FINGERPRINT_VERSION}

    def _detect_faces(self, image):
        h, w = image.shape[:2]
        max_side = max(w, h)
        sides = [max_side] + [side for side in DETECTION_FALLBACK_SIDES if side < max_side]
        # Retain the full-resolution pass for smaller faces. Retry only on zero detections.
        for side in sides:
            detection_image = image
            if side < max_side:
                scale = side / max_side
                size = (max(1, round(w * scale)), max(1, round(h * scale)))
                detection_image = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
            dh, dw = detection_image.shape[:2]
            self.detector.setInputSize((dw, dh))
            _, faces = self.detector.detect(detection_image)
            if faces is not None and len(faces):
                if side < max_side:
                    # Use both actual resize factors after rounding. Column 14 is confidence.
                    faces[:, 0:14:2] *= w / dw
                    faces[:, 1:14:2] *= h / dh
                return faces
        return None

    def analyze(self, encoded: str, require_liveness: bool):
        if not self.ready:
            raise FaceError('MODELS_UNAVAILABLE', 'Required face models are not available.', 503)
        if not self.lock.acquire(blocking=False):
            raise FaceError('BUSY', 'Face service is busy. Retry shortly.', 503)
        try:
            image = decode_image(encoded, self.settings)
            h, w = image.shape[:2]
            fingerprint = hmac.new(self.settings.capture_hash_key.encode('utf-8'), digestmod=hashlib.sha256)
            fingerprint.update(b'workpass-face-decoded-bgr-v1\x00')
            fingerprint.update(struct.pack('>II', h, w))
            fingerprint.update(image.tobytes(order='C'))
            faces = self._detect_faces(image)
            count = 0 if faces is None else len(faces)
            if count == 0:
                raise FaceError('NO_FACE', 'No clear face was detected.')
            if count != 1:
                raise FaceError('MULTIPLE_FACES', 'Exactly one face is required.')
            face = faces[0]
            if not np.all(np.isfinite(face)):
                raise FaceError('INVALID_FACE', 'Face detection was invalid.')
            x, y, fw, fh = face[:4].tolist()
            right, bottom = x + fw, y + fh
            x_tolerance, y_tolerance = fw * FACE_EDGE_TOLERANCE, fh * FACE_EDGE_TOLERANCE
            landmarks = face[4:14].reshape(5, 2)
            if (x < -x_tolerance or y < -y_tolerance
                    or right > w + x_tolerance or bottom > h + y_tolerance
                    or np.any(landmarks < 0) or np.any(landmarks >= (w, h))):
                raise FaceError('FACE_CROPPED', 'Keep the whole face inside the frame.')
            left, top = max(0.0, x), max(0.0, y)
            fw, fh = min(w, right) - left, min(h, bottom) - top
            if min(fw, fh) < self.settings.min_face_pixels:
                raise FaceError('FACE_TOO_SMALL', 'Move closer to the camera.')
            face[:4] = (left, top, fw, fh)
            aligned = self.recognizer.alignCrop(image, face)
            feature = self.recognizer.feature(aligned).reshape(-1).astype('<f4')
            norm = float(np.linalg.norm(feature))
            if feature.size != 128 or not np.isfinite(norm) or norm < 1e-8:
                raise FaceError('INFERENCE_FAILED', 'Face features could not be extracted.', 503)
            feature = feature / norm
            liveness = {'status': 'not_requested', 'score': None,
                        'threshold': self.settings.pad_threshold, 'modelVersion': None}
            if require_liveness:
                liveness['status'] = 'unavailable'
                if self.pad is not None:
                    try:
                        liveness = self.pad.evaluate(image, face)
                    except Exception:
                        # Fail closed; inference errors never turn into a live verdict.
                        liveness['status'] = 'unavailable'
            quality = {'faceCount': 1, 'detectionScore': float(face[-1]),
                       'faceWidth': round(float(fw)), 'faceHeight': round(float(fh)),
                       'imageWidth': w, 'imageHeight': h}
            return feature, quality, liveness, self.review_image(image, face), fingerprint.hexdigest()
        except cv2.error:
            raise FaceError('INFERENCE_FAILED', 'Face inference could not complete.', 503) from None
        finally:
            self.lock.release()

    @staticmethod
    def review_image(image, face):
        x, y, w, h = face[:4]
        crop = image[max(0, int(y)):int(y + h), max(0, int(x)):int(x + w)]
        scale = min(1.0, 320 / max(crop.shape[:2]))
        crop = cv2.resize(crop, (max(1, round(crop.shape[1] * scale)), max(1, round(crop.shape[0] * scale))))
        for quality in (85, 65, 45, 25):
            ok, result = cv2.imencode('.jpg', crop, [cv2.IMWRITE_JPEG_QUALITY, quality])
            if ok and result.nbytes <= 60 * 1024:
                return base64.b64encode(result.tobytes()).decode('ascii')
        raise FaceError('INFERENCE_FAILED', 'Review thumbnail could not be generated.', 503)

    def template(self, encoded, require_liveness=False):
        feature, quality, live, review, fingerprint = self.analyze(encoded, require_liveness)
        return {'template': {'modelVersion': MODEL_VERSION, 'encoding': 'float32-le-base64',
                             'dimensions': 128, 'data': base64.b64encode(feature.astype('<f4').tobytes()).decode('ascii')},
                'quality': quality, 'liveness': live, 'reviewImageBase64': review,
                'captureFingerprint': {'version': CAPTURE_FINGERPRINT_VERSION, 'digest': fingerprint},
                'accepted': not require_liveness or live['status'] == 'passed'}

    def verify(self, encoded, template, require_liveness=True):
        if template['modelVersion'] != MODEL_VERSION:
            raise FaceError('MODEL_VERSION_MISMATCH', 'Enroll with the current model version.', 409)
        try:
            data = base64.b64decode(template['data'], validate=True)
            if len(data) != 512 or template['dimensions'] != 128 or template['encoding'] != 'float32-le-base64':
                raise ValueError()
            reference = np.frombuffer(data, dtype='<f4')
            norm = float(np.linalg.norm(reference))
            if not np.all(np.isfinite(reference)) or not np.isfinite(norm) or not 0.9 <= norm <= 1.1:
                raise ValueError()
            reference = reference / norm
        except (KeyError, ValueError, binascii.Error):
            raise FaceError('INVALID_TEMPLATE', 'Stored template is invalid.') from None
        feature, quality, live, _, fingerprint = self.analyze(encoded, require_liveness)
        score = max(-1.0, min(1.0, float(np.dot(reference, feature))))
        matched = score >= self.settings.cosine_threshold
        return {'matched': matched, 'score': score, 'threshold': self.settings.cosine_threshold,
                'accepted': matched and (not require_liveness or live['status'] == 'passed'),
                'quality': quality, 'liveness': live, 'modelVersion': MODEL_VERSION,
                'captureFingerprint': {'version': CAPTURE_FINGERPRINT_VERSION, 'digest': fingerprint}}
