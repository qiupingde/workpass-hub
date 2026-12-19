"""Local configuration; never serialize this object into API responses/logs."""
from dataclasses import dataclass, field
import os
from pathlib import Path

BASE = Path(__file__).resolve().parent
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_BODY_BYTES = 6 * 1024 * 1024
DEFAULT_DETECTION_THRESHOLD = 0.75


@dataclass(frozen=True)
class Settings:
    token: str = field(repr=False)
    capture_hash_key: str = field(default='', repr=False)
    model_dir: Path = BASE / 'models'
    cosine_threshold: float = 0.363
    pad_enabled: bool = False
    pad_threshold: float = 0.8
    min_face_pixels: int = 60
    max_pixels: int = 12_000_000
    max_image_bytes: int = MAX_IMAGE_BYTES
    detection_threshold: float = DEFAULT_DETECTION_THRESHOLD

    def __post_init__(self):
        if len(self.token) < 32:
            raise ValueError('FACE_SERVICE_TOKEN must contain at least 32 characters')
        if len(self.capture_hash_key) < 32:
            raise ValueError('FACE_CAPTURE_FINGERPRINT_KEY must contain at least 32 characters')
        if self.capture_hash_key == self.token:
            raise ValueError('FACE_CAPTURE_FINGERPRINT_KEY must be separate from FACE_SERVICE_TOKEN')
        if not 0 < self.cosine_threshold < 1:
            raise ValueError('FACE_COSINE_THRESHOLD must be between 0 and 1')
        if not DEFAULT_DETECTION_THRESHOLD <= self.detection_threshold <= 0.99:
            raise ValueError('FACE_DETECTION_THRESHOLD must be between 0.75 and 0.99')
        if not 0.5 <= self.pad_threshold <= 1:
            raise ValueError('FACE_PAD_THRESHOLD must be between 0.5 and 1')
        if not 24 <= self.min_face_pixels <= 500:
            raise ValueError('FACE_MIN_FACE_PIXELS must be between 24 and 500')

    @classmethod
    def from_env(cls):
        try:
            detection_threshold = float(os.environ.get('FACE_DETECTION_THRESHOLD', DEFAULT_DETECTION_THRESHOLD))
        except ValueError:
            raise ValueError('FACE_DETECTION_THRESHOLD must be a number') from None
        return cls(
            token=os.environ.get('FACE_SERVICE_TOKEN', ''),
            capture_hash_key=os.environ.get('FACE_CAPTURE_FINGERPRINT_KEY', ''),
            model_dir=Path(os.environ.get('FACE_MODELS_DIR', str(BASE / 'models'))),
            cosine_threshold=float(os.environ.get('FACE_COSINE_THRESHOLD', '0.363')),
            pad_enabled=os.environ.get('FACE_PAD_ENABLED', '0') == '1',
            pad_threshold=float(os.environ.get('FACE_PAD_THRESHOLD', '0.8')),
            min_face_pixels=int(os.environ.get('FACE_MIN_FACE_PIXELS', '60')),
            detection_threshold=detection_threshold,
        )
