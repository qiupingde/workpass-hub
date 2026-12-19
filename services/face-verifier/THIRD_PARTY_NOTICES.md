# Third-party provenance

This service combines original WorkPass integration code with separately licensed upstream models and two unmodified source files. Model assets are not committed. The downloader and service validate every model against `model-manifest.json` before use.

## OpenCV Zoo

Pinned revision: `48b10fa505aeb51fbd127fc60a5c660040e823b7`.

- [YuNet model directory](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet): its README states all files in that directory use MIT. License copied to `licenses/YuNet-MIT.txt`.
- [SFace model directory](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface): its README states all files in that directory use Apache 2.0. License copied to `licenses/SFace-Apache-2.0.txt`.
- Repository license is retained separately at `licenses/OpenCV-Zoo-Apache-2.0.txt`.
- The model SHA-256 digests match the pinned repository's Git LFS pointer object IDs. Models are fetched from the corresponding fixed `media.githubusercontent.com` paths.

## MiniVision Silent-Face-Anti-Spoofing

Pinned revision: `b6d5f04ad78778917853b25c778acef6d5626d15`.

[Upstream repository](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing/tree/b6d5f04ad78778917853b25c778acef6d5626d15) distributes its code and the two selected weights under a root Apache 2.0 license (`licenses/MiniVision-Apache-2.0.txt`). No separate weight restrictions were found in the inspected fixed tree and model directory. This records the repository's published terms; it does not establish additional rights to the original training datasets or guarantee performance.

Unmodified source files copied from this revision:

| Local file                   | Upstream file                 | SHA-256                                                            |
| ---------------------------- | ----------------------------- | ------------------------------------------------------------------ |
| `vendor/MiniFASNet.py`       | `src/model_lib/MiniFASNet.py` | `e498c4ec5e1ddfaba62b941a126c19d65aa564999f3309661fe43ee8bf38acd7` |
| `vendor/generate_patches.py` | `src/generate_patches.py`     | `cd33552d5ca920088143daafceba3c19b7a64bf9aac125241803e1b4af698d65` |

Original file author/company comments are retained. WorkPass's `pad.py` is a separate adapter: CPU inference, hash-verified `weights_only=True` loading, OpenCV YuNet boxes instead of the upstream face detector, and fail-closed API behavior. It reproduces the upstream two crop scales (2.7 and 4.0), 80×80 raw BGR float tensors, softmax averaging and class-1 “real” label. The preprocessing reference is the pinned [`src/data_io/functional.py`](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing/blob/b6d5f04ad78778917853b25c778acef6d5626d15/src/data_io/functional.py); it does not divide pixel values by 255.

The bundled upstream RetinaFace detector is not used or copied. No InsightFace model is included.

## Test samples

`test-samples.json` points to fixed public OpenCV and MiniVision examples. They are downloaded only for local smoke tests, not shipped as product assets. Sample photos and generated embeddings are not added to Git. These five examples are not a representative biometric benchmark.
