# WorkPass 人脸识别服务

这是可本机运行的真实 CPU 人脸服务：YuNet 检测单张人脸，SFace 提取 128 维特征并做 1:1 比对，MiniVision MiniFASNet 可选执行被动活体推理。没有云供应商调用、按次费用或人员数据库。模型文件从固定的官方版本下载，每次启动检查大小和 SHA-256。

服务只能由 HR 后端访问。Android 将摄像头照片交给 HR 后端；后端负责员工身份、公司边界、短期打卡会话、登记审批、模板加密保存、撤销和审计。本服务不接受客户端指定的匹配阈值，也不决定考勤业务结果。

单帧 RGB 活体属于风险信号，无法证明图片来自当前摄像头，无法保证抵御照片、录屏、深度伪造或篡改客户端。相似度不等于活体，`matched: true` 也不等于 `accepted: true`。实际限制与本机测试结果见 [研究记录](../../docs/HR-FACE-RESEARCH.md)。

## Windows 本机启动

在仓库根目录运行，Python 3.12；独立环境在 `work/`，无需全局安装包：

```powershell
python -m venv work/face-verifier/venv
& work/face-verifier/venv/Scripts/python.exe -m pip install -r services/face-verifier/requirements-pad.txt
& work/face-verifier/venv/Scripts/python.exe services/face-verifier/download_models.py --pad
# 从本机私密配置设置此变量，并让 HR 后端使用同一个值。不要放进 Android 或 Git。
$env:FACE_SERVICE_TOKEN = '<至少32字符的随机服务密钥>'
# 与服务令牌不同的独立随机密钥；多个实例必须一致，重启时不得变化。
$env:FACE_CAPTURE_FINGERPRINT_KEY = '<至少32字符的稳定随机指纹密钥>'
$env:FACE_PAD_ENABLED = '1'
& work/face-verifier/venv/Scripts/python.exe -m uvicorn app:create_app --factory --app-dir services/face-verifier --host 127.0.0.1 --port 8092 --no-access-log --workers 1 --limit-concurrency 8 --timeout-keep-alive 5
```

仅身份比对可以安装 `requirements.txt`、不加 `--pad` 下载，且设置 `FACE_PAD_ENABLED=0`。此时任何要求活体的请求都会返回 `liveness.status=unavailable`、`accepted=false`。默认验证请求要求活体。

WSL/Linux 也可以运行。创建同一路径的 venv 后使用 `work/face-verifier/venv/bin/python`；先安装 `requirements.txt`，再从 PyTorch 官方 CPU 索引安装 `torch==2.14.1`，避免 Linux 默认轮子携带不需要的 CUDA 依赖：

```bash
python3.12 -m venv work/face-verifier/venv
work/face-verifier/venv/bin/python -m pip install -r services/face-verifier/requirements.txt
work/face-verifier/venv/bin/python -m pip install torch==2.14.1 --index-url https://download.pytorch.org/whl/cpu
work/face-verifier/venv/bin/python services/face-verifier/download_models.py --pad
export FACE_PAD_ENABLED=1
# FACE_SERVICE_TOKEN 与独立稳定的 FACE_CAPTURE_FINGERPRINT_KEY 由运行环境注入
work/face-verifier/venv/bin/python -m uvicorn app:create_app --factory --app-dir services/face-verifier --host 127.0.0.1 --port 8092 --no-access-log --workers 1 --limit-concurrency 8
```

## Docker

在 `services/face-verifier` 下复制 `.env.example` 为 `.env`，分别设置随机的 `FACE_SERVICE_TOKEN` 与独立稳定的 `FACE_CAPTURE_FINGERPRINT_KEY`，然后：

```bash
docker compose up --build -d
docker compose ps
```

默认构建 `pad` target，安装 CPU PyTorch 和四个固定模型。Compose 只将端口绑定到宿主机 `127.0.0.1:8092`，非 root、只读文件系统，限制并发、CPU 和内存。构建过程需要访问官方模型仓库及包索引；推理过程无需外网。若 HR 也在 Docker 中，跨容器连接须经配置受信任证书的 HTTPS 代理访问，移除不必要的宿主机端口映射；私有网络本身不满足传输加密要求。只有字面回环地址 127.0.0.1 或 [::1] 的 HTTP 可用于同主机开发。

可用 `docker build --target identity -t workpass-face-identity .` 构建不含 PAD 的较小镜像。Docker 文件与 Compose 配置已经提供；本次环境的 Docker daemon 未运行，因此容器构建/启动尚未实测。

## API 契约

所有响应 `Cache-Control: no-store`。`/health` 无需认证，不回传密钥、路径或供应商地址；业务 POST 需要 `Authorization: Bearer <FACE_SERVICE_TOKEN>`。没有浏览器 CORS、公开 API 文档或任意模型上传入口。出错格式是 `{"error":{"code":"...","message":"..."}}`，不会回显照片或模板。

`GET /health`：

```json
{
  "ready": true,
  "status": "ready",
  "modelVersion": "sface-2021dec:<sha256>",
  "livenessAvailable": true,
  "livenessMethod": "passive-rgb-single-frame",
  "captureFingerprintVersion": "decoded-bgr-hmac-v1",
  "templateDimensions": 128
}
```

身份模型不存在或完整性验证失败返回 HTTP 503；PAD 是否可用由 `livenessAvailable` 独立报告。`ready=true` 不代表 PAD 已配置。

`POST /v1/templates`：

```json
{ "imageBase64": "<JPEG/PNG纯base64，不含data:前缀>", "requireLiveness": false }
```

返回 `template`（`modelVersion`、`encoding="float32-le-base64"`、`dimensions=128`、`data`）、`quality`、`liveness`、`accepted`、`reviewImageBase64` 和仅供可信后端使用的 `captureFingerprint`。模板为已归一化的 128 个 little-endian float32；缩略图是检测人脸区域裁切的 JPEG，最长边 ≤320，原始字节 ≤60 KiB，供 HR 核对登记。

登记默认不要求活体，便于由 HR 审核身份；业务可显式设 `true`。即使活体未通过，响应仍含模板和缩略图供后端处理；后端必须先检查 `accepted`，拒绝将失败结果激活，不能仅因 HTTP 200 就批准登记。模板仅后端私有保存；审核缩略图应加密、限权、按短期策略删除。

`POST /v1/verify`：

```json
{
  "imageBase64": "<当前照片>",
  "template": {
    "modelVersion": "sface-2021dec:<sha256>",
    "encoding": "float32-le-base64",
    "dimensions": 128,
    "data": "<后台保存的模板>"
  },
  "requireLiveness": true
}
```

返回 `matched`、`score`（cosine）、`threshold`、`accepted`、`quality`、`liveness`、`modelVersion` 和仅供可信后端使用的 `captureFingerprint`。`accepted = matched && (!requireLiveness || liveness.status === "passed")`。模板模型版本不同返回 409，必须重新登记，不能静默比较跨模型模板。

`liveness.status` 可能为 `passed`、`failed`、`unavailable`、`not_requested`，并附 `score`、`threshold`、`modelVersion`；实际推理还附 `method="passive-rgb-single-frame"`。缺依赖/权重、损坏权重、推理错误均不会返回 `passed`。

## 配置与边界

| 环境变量                       | 默认值           | 作用                                                                                     |
| ------------------------------ | ---------------- | ---------------------------------------------------------------------------------------- |
| `FACE_SERVICE_TOKEN`           | 无，必须提供     | 至少 32 字符；只供后端调用                                                               |
| `FACE_CAPTURE_FINGERPRINT_KEY` | 无，必须提供     | 与服务令牌不同的稳定随机密钥，至少 32 字符；所有识别实例使用同一值，勿随服务令牌一起轮换 |
| `FACE_PAD_ENABLED`             | `0`              | `1` 加载 MiniFASNet；Compose 默认启用                                                    |
| `FACE_PAD_THRESHOLD`           | `0.8`            | 实际活体类概率下限，同时要求该类为最高概率                                               |
| `FACE_COSINE_THRESHOLD`        | `0.363`          | SFace 官方示例参考起点，须在真实场景校准                                                 |
| `FACE_DETECTION_THRESHOLD`     | `0.75`           | YuNet 检测置信度下限，可在 `0.75` 至 `0.99` 之间调整                                    |
| `FACE_MIN_FACE_PIXELS`         | `60`             | 归一化图片中最小人脸边长                                                                 |
| `FACE_MODELS_DIR`              | 服务下 `models/` | 启动时验证的固定模型目录                                                                 |

输入上限：请求体 6 MiB（含分块传输）、原图 4 MiB、1200 万像素、最长边 10000、最短边 64。仅单帧 JPEG/PNG，按 EXIF 方向归一化，推理最长边 1280。检测不到脸、多脸、脸过小或超出画面均拒绝。单进程仅一次推理，繁忙返回 503；多实例扩容由后端重试与限流配合。

识别服务返回归一化解码像素的服务端 HMAC 指纹（`decoded-bgr-hmac-v1`），HR 后端再以自己的密钥和公司 ID 派生后保存，用于阻止同一公司不同会话中像素完全相同的图片。客户端不能提供此指纹；旧服务未声明或未返回指纹时 HR 后端拒绝采集。指纹是可关联的敏感数据，必须限制访问并纳入既有采集记录保留策略，不得暴露给客户端。更换服务令牌不会改变指纹；更换指纹密钥或 HR `CONFIG_ENCRYPTION_KEY` 会使新旧指纹无法匹配，历史照片未保存，不能回填，应安排经过安全审查的过渡方案。模型、图片解码和归一化算法升级也可能影响结果；使用不同密钥的实例不可混用。**这不是可信摄像头证明，也不能防止 JPEG 重新压缩、截图、重拍、视频或图像注入。**

进程不写入原照片、模板或密钥；关闭访问日志，不在异常响应中回传输入。生产部署还应确保反向代理/APM 不记录请求体或 Authorization。只在本机/私有网络暴露；跨主机应使用 TLS 和网络访问控制。

## 复现实测

```powershell
& work/face-verifier/venv/Scripts/python.exe -m pip install -r services/face-verifier/requirements-test.txt
& work/face-verifier/venv/Scripts/python.exe services/face-verifier/download_test_samples.py
& work/face-verifier/venv/Scripts/python.exe -m pytest services/face-verifier/tests -q
```

公共测试图片来自固定的上游样例，只下载到 `work/`，不随仓库分发。模型/样例下载脚本均验证完整 SHA-256。测试包含真实身份推理、实际 PAD 正负样例、非法输入和失败关闭；生成的 `test-results/` 仅有分数，无照片或特征。它们是管线验证，不构成误识率、误拒率或抗攻击性能评测。

许可与固定来源见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)、[model-manifest.json](model-manifest.json) 和 `licenses/`。模型权重被 Git 忽略，首次使用通过下载脚本复现。
