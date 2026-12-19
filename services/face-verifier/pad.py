"""Actual CPU MiniFASNet inference. Static RGB PAD is not camera attestation."""
import hashlib
import numpy as np
from models import MODELS, verified_model
from vendor.generate_patches import CropImage

PAD_VERSION = 'minifasnet-v2-v1se:' + hashlib.sha256(
    (MODELS['minifas_v2']['sha256'] + MODELS['minifas_v1se']['sha256']).encode()
).hexdigest()


class PassivePAD:
    def __init__(self, settings):
        # Optional: base identity service can run without PyTorch.
        import torch
        from vendor.MiniFASNet import MiniFASNetV2, MiniFASNetV1SE
        self.torch = torch
        torch.set_num_threads(2)
        self.threshold = settings.pad_threshold
        self.models = []
        for model_id, constructor, scale in [
            ('minifas_v2', MiniFASNetV2, 2.7),
            ('minifas_v1se', MiniFASNetV1SE, 4.0),
        ]:
            path = verified_model(settings.model_dir, model_id)
            # Never deserialize arbitrary pickles. Only fixed, hashed upstream weights.
            weights = torch.load(path, map_location='cpu', weights_only=True)
            weights = {k.removeprefix('module.'): v for k, v in weights.items()}
            model = constructor(conv6_kernel=(5, 5))
            model.load_state_dict(weights, strict=True)
            model.eval()
            self.models.append((model, scale))
        self.cropper = CropImage()

    def evaluate(self, image, face):
        probabilities = []
        torch = self.torch
        # Match upstream OpenCV/BGR uint8 -> float CHW, deliberately no /255.
        # See pinned upstream src/data_io/functional.py to_tensor().
        with torch.inference_mode():
            for model, scale in self.models:
                crop = self.cropper.crop(image, face[:4].tolist(), scale, 80, 80)
                tensor = torch.from_numpy(np.ascontiguousarray(crop.transpose(2, 0, 1))).float().unsqueeze(0)
                logits = model(tensor)
                probabilities.append(torch.softmax(logits, dim=1).cpu().numpy()[0])
        scores = np.mean(probabilities, axis=0)
        if scores.shape != (3,) or not np.all(np.isfinite(scores)):
            raise ValueError('Invalid PAD output')
        live_score = float(scores[1])  # Upstream test.py labels class 1 as real.
        passed = int(np.argmax(scores)) == 1 and live_score >= self.threshold
        return {
            'status': 'passed' if passed else 'failed',
            'score': live_score,
            'threshold': self.threshold,
            'modelVersion': PAD_VERSION,
            'method': 'passive-rgb-single-frame',
        }
