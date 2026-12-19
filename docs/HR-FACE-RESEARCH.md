# WorkPass 人脸识别：实现、依据与实测

**2026-11-05 基线 `c1872fdf` 复测**：本机真实 YuNet、SFace、MiniFASNet 模型使用固定公开样例完成服务测试（25 项，1 条依赖弃用警告）；HR 业务使用响应桩分别在隔离 SQLite 和本地 D1 通过 49 项。另以隔离 SQLite、合成账号、模拟定位和公开重编码静态图，通过进程内经过认证的 HR HTTP 处理器调用真实模型，验证登记、独立审核、地点授权、缺失位置待复核和异常签退更正；隔离公司显式启用自动模式后，静态图在模拟有效定位下仍可产生打卡。此测试并非真实网络、摄像头、真人、GPS、Android、生产、正式迁移或抗攻击准确率验收。[模型测试](requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt)、[SQLite 业务桩](requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt)、[本地 D1 业务桩](requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt)、[真实模型与 HR 处理器](requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt)。

**2026-11-02 当前基线复测**：真实模型和合成业务联调表明，重新编码的静态样例仍可通过身份与单帧活体；新公司默认复核模式下，新协议将其留待复核，显式启用自动模式后则可能直接产生打卡。旧协议在默认复核模式下被拒绝。详见[隔离复测及限制](requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md)；这不是抗攻击或准确率评估。

**2026-11-02 本地复测**：代码基线 `7c66f84` 的 Python 人脸服务使用固定模型和公开样例运行现有测试，结果 24 项通过，另有一条 Starlette 测试依赖弃用警告。运行摘要见 [本地验证记录](requirements-acceptance-2026-10-29/evidence/face-service-20261102.txt)。测试未覆盖真实手机、工地、人口群体误识率或照片和屏幕攻击；JPEG 重编码静态图仍可能绕过像素重复检测，不能将此结果作为活体验收。

记录日期：2026-10-26。实现位于 `services/face-verifier/`。这轮使用开源模型重新实现业务所需的人脸验证，不依赖原 APK 的商业 SDK、原厂服务或恢复出来的专有代码。

**后续更新（2026-10-29）**：本文下方的测试和“当时尚无 GPS”的描述是 10 月 26 日的历史快照。当前工作区已增加员工允许打卡点筛选、安卓前台定位及服务端围栏判断；权限、定位缺失和围栏检查有隔离测试，详见 [当前验收台账](requirements-acceptance-2026-10-29/checkpoints.md#bio-008) 及 `tests/hr-attendance-site-access.test.ts`。这不证明真实工地定位精度，也不证明设备定位没有被伪造；真实手机、人脸识别准确率和防翻拍仍需实地验收。旧接口遇到配置了围栏的工地会要求更新应用，不能绕过定位要求。

**后续更新（2026-11-01）**：原始字节哈希不能阻止对同一静态图片追加字节的重放；隔离真实模型与业务服务已复现该问题。现新增服务端归一化解码像素的租户隔离 HMAC 检测，旧人脸服务缺少该协议时失败关闭，并保留历史字节哈希；独立测试确认追加字节的同像素图片被拒绝。然而，同一静态样例经 JPEG 重编码后仍可被接受，故这不是可信采集或防翻拍方案。该改动需执行 0047 迁移和配置独立稳定密钥，历史照片不能回填，详见 [验证与部署边界](requirements-acceptance-2026-10-29/face-canonical-replay-2026-11-01.md)。

**2026-11-01 本地复测**：在当前工作区的 Python 虚拟环境、模型和公开样例上重新运行 `pytest services/face-verifier/tests -q`，结果为 24 passed、1 条依赖弃用警告，日志见 `work/business-journey-20261029/face-verifier-recheck-20261101.log`。这验证识别服务的测试范围，不证明当前部署已启用活体，也不等于 Android 摄像头、网络、围栏或真实员工业务链路的端到端验收。已复现 JPEG 重编码静态图片仍可能被接受，详见上面的重放记录；生产使用前仍需真实设备、授权样本及攻击样本评估。

**2026-11-01 打卡点服务端复测**：`tests/hr-attendance-site-access.test.ts` 使用合成公司、人员和坐标，在隔离 SQLite 与本地 D1 分别通过 24/24。覆盖打卡点访问、位置缺失/过期/模拟定位信号、围栏边界和提交时并发权限变化；日志分别为 `work/business-journey-20261029/site-access-recheck-sqlite-20261101.log` 和 `site-access-recheck-d1-20261101.log`。这是服务端规则测试，不证明真机 GPS 精度、防伪定位或人脸打卡端到端通过。

## 已完成的能力

本机 Python 服务已经真实执行 YuNet 人脸检测、SFace 128 维特征提取与 1:1 比对，并能启用 MiniVision MiniFASNet CPU 被动活体推理。服务端持有模型；手机不持有服务密钥或员工模板。没有向云供应商上传人脸，没有模拟“识别成功”或把比对相似度充当活体分数。

```mermaid
sequenceDiagram
    participant A as Android 摄像头
    participant H as HR 业务后端
    participant F as 本机识别服务
    participant D as HR 私有数据库
    A->>H: 员工登录态、会话与当前照片
    H->>D: 校验公司/员工/登记状态，取出加密模板
    H->>F: 专用 Bearer、照片、参考模板、要求活体
    F->>F: 限额解码 → 单脸检测 → 对齐 → SFace 特征
    F->>F: Cosine 比对 + 独立 MiniFASNet 活体推理
    F-->>H: matched、accepted、质量、模型版本、活体状态
    H->>H: 校验一次性会话、登记审批、工地选择与派工范围
    H->>D: 写入业务结果与有限审计信息
    H-->>A: 打卡结果/可操作的失败原因
```

识别服务没有人员业务库，也不自行决定考勤是否成立。登记时它还返回人脸裁切缩略图（JPEG、最长边不超过 320、字节不超过 60 KiB），由后端加密、限权提供给 HR 审核，审批完成后删除。如何绑定人员、批准登记、注销模板和保存打卡结果属于 HR 后端。

## 原理与代码对应

| 阶段                   | 本项目代码                         | 原理/输出                                                                                               |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 后端调用认证与输入限制 | `services/face-verifier/app.py`    | 恒定时间 Bearer 比较；认证先于读取图片；请求体上限包含 chunked 请求                                     |
| 安全解码与归一化       | `engine.py:decode_image`           | JPEG/PNG、EXIF 方向、原图字节/像素上限、推理最长边 1280                                                 |
| 单脸检测               | `engine.py:FaceEngine.analyze`     | YuNet 输出边界框、5 个关键点、检测置信度；拒绝无脸、多脸、过小及截断的人脸                              |
| 对齐与模板             | 同上                               | SFace 根据关键点对齐人脸，提取并归一化 128 维向量；模板非照片，仍属于应保护的生物特征数据               |
| 1:1 验证               | `engine.py:FaceEngine.verify`      | 当前向量与后台参考向量作 cosine 点积；仅比较该员工，不做全库身份搜索                                    |
| 被动活体               | `pad.py:PassivePAD.evaluate`       | 归一化至最长边 1280 后的图像上做 2.7/4.0 上下文裁切，80×80 BGR 输入两套 MiniFASNet，平均 softmax 类概率 |
| 模型完整性             | `models.py`、`model-manifest.json` | 启动时校验固定文件大小与完整 SHA-256；跨 SFace 模型版本的模板拒绝比较                                   |

输入上限为原图 4 MiB、1200 万像素、单请求 6 MiB；图片最短边至少 64，推理图中的人脸最短边至少 60。检测置信阈值 0.9。质量门槛可避免明显无效输入，但本轮没有加入模糊度、姿态或遮挡专项模型，不应把输出的 `quality` 理解为完整的注册质量认证。

默认 cosine 阈值 `0.363` 来自 OpenCV 的 SFace 教程参考值，是初始配置，不能直接解释为本产品的错误率。实际阈值需要用同意参与测试的真实摄像头样本校准，观察漏识和误识的取舍。[OpenCV 官方教程](https://docs.opencv.org/4.13.0/d0/dd4/tutorial_dnn_face.html)

## 免费与许可依据

这套实现无需购买 SDK 授权、云账号或按次计费 API。仍需要承担自己的机器/服务器、维护、实机场景评测和运营成本；它没有商业厂商的服务保证。固定上游许可原文保存在 `services/face-verifier/licenses/`，来源说明在 `THIRD_PARTY_NOTICES.md`。

| 组件                          | 固定版本与许可依据                                                                                     | 本项目用途           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------- |
| YuNet                         | OpenCV Zoo `48b10fa505aeb51fbd127fc60a5c660040e823b7`，模型目录明确全部文件 MIT                        | 检测与 5 点关键点    |
| SFace                         | 同一 OpenCV Zoo 固定版本，模型目录明确全部文件 Apache 2.0                                              | 128 维身份特征与比对 |
| MiniFASNetV2 + MiniFASNetV1SE | MiniVision `b6d5f04ad78778917853b25c778acef6d5626d15`，仓库 Apache 2.0，所检查模型目录没有额外权重条款 | 可选 CPU 被动活体    |

依据：[YuNet 目录及许可](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet)、[SFace 目录及许可](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface)、[MiniVision 固定仓库](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing/tree/b6d5f04ad78778917853b25c778acef6d5626d15)。MiniVision 的结论记录的是上游代码和所分发权重的许可信息，没有推导出训练数据的额外授权或适用任何场景的保证。本项目没有采用 InsightFace 权重，也没有引入上游随附的 RetinaFace 检测器。

## 固定模型与复现

| 文件                                  | 原始字节 | SHA-256                                                            |
| ------------------------------------- | -------: | ------------------------------------------------------------------ |
| `face_detection_yunet_2023mar.onnx`   |   232589 | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` |
| `face_recognition_sface_2021dec.onnx` | 38696353 | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |
| `2.7_80x80_MiniFASNetV2.pth`          |  1849453 | `a5eb02e1843f19b5386b953cc4c9f011c3f985d0ee2bb9819eea9a142099bec0` |
| `4_0_0_80x80_MiniFASNetV1SE.pth`      |  1856130 | `84ee1d37d96894d5e82de5a57df044ef80a58be2b218b5ed7cdfd875ec2f5990` |

SFace 模板版本为 `sface-2021dec:0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79`。活体版本为 `minifasnet-v2-v1se:33920d77a7bcc05e60c4c57f5de2ea9da4589935d9bed4de2e5565c30cbd6c09`，后者由两个权重哈希组合生成。模型权重未加入 Git；`download_models.py --pad` 从固定官方路径下载并校验，无需手工寻找网盘文件。

MiniVision 的适配保留了上游预处理：BGR 像素转 float，**不除以 255**；两次上下文裁切和 softmax 平均；类别 1 为 real。只装载固定哈希且 `weights_only=True` 的 CPU 权重，不接受调用方提交模型路径或 pickle。相比上游，使用 YuNet 的边界框，所以最终效果仍需在目标手机采集条件下重新验证。[上游预处理源码](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing/blob/b6d5f04ad78778917853b25c778acef6d5626d15/src/data_io/functional.py)

## 本机实际测试结果

环境：Windows、独立 Python 3.12.10 venv、OpenCV 4.13.0.92、PyTorch 2.14.1、CPU 推理；未使用 GPU 或远程人脸 API。2026-10-26 执行 `pytest services/face-verifier/tests -q`：**22 passed**（2.54 秒，另有一条上游 TestClient 使用 httpx 的弃用警告）。

| 实际样例/验证                                      | 结果                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| 同一公开样例的两次 SFace 推理                      | cosine `1.000000`，匹配通过                                             |
| 两个不同人的公开样例                               | cosine `0.156497`，低于 `0.363`，拒绝匹配                               |
| 登记审核缩略图                                     | JPEG `8515` 字节，最长边 ≤320                                           |
| MiniVision 官方 `image_T1.jpg`                     | 活体类 `0.999883`，通过（阈值 `0.8`）                                   |
| MiniVision 官方 `image_F1.jpg`                     | 活体类 `0.221175`，拒绝                                                 |
| MiniVision 官方 `image_F2.jpg`                     | 活体类 `0.002217`，拒绝                                                 |
| 灰色空图、拼接双人脸、小脸、无效编码               | 分别返回 `NO_FACE`、`MULTIPLE_FACES`、`FACE_TOO_SMALL`、`INVALID_IMAGE` |
| 无认证、错误认证、超字节/像素/请求体、chunked 超限 | 拒绝，错误消息不回显输入                                                |
| 损坏/缺失模型、模板版本不符、NaN 模板              | 拒绝，不以默认分数继续                                                  |
| PAD 缺失或推理异常，但身份完全匹配                 | `matched=true`，`accepted=false`，活体 `unavailable`                    |
| 实际 Uvicorn → localhost HTTP 调用                 | `/health` ready、活体可用、官方 T1 登记实际通过；测试进程退出后端口关闭 |

前两项用了 OpenCV 固定版本的公开样例。不同人的原始样例是全身图，脸只有约 31 像素，原图按质量规则被拒绝；为单独验证身份推理管线，测试脚本对其人脸区域裁切放大。放大不能增加真实细节，此结果不能用于衡量识别准确率。PAD 样例来自 MiniVision 固定版本的三张示例图。下载地址、图片哈希和变换写在 `test-samples.json`、`tests/conftest.py`；测试照片只存在于 `work/`。

这些测试证明模型真实执行和接口行为正确，**不是**准确率、误识率、误拒率、APCER/BPCER 或实机抗攻击评测。两个人和三个 PAD 样例也不能代表不同肤色、年龄、姿态、光照、摄像头、屏幕和打印介质。

## 活体限制与业务处理

我们也对一张普通网络人像样例实测，被动活体得到了约 `0.9977` 的高分。这明确说明“模型输出通过”不能证明拍摄者现在就在手机前。被动活体通过的是图像内容分类；静态上传本身没有可信的采集时间或设备来源。

本轮将真实身份比对和被动活体作为两项独立结果暴露。`/v1/verify` 默认要求活体；PAD 未启用、缺权重、加载失败、推理失败均是 `unavailable`，整体 `accepted=false`。即使接口返回 200，HR 后端仍必须核对 `accepted`、员工绑定、登记审批和会话状态。

下一阶段应在已有短期一次性会话和重放保护之上，增加服务端随机动作/多帧时序验证、可信摄像头采集路径及设备完整性信号，并用实际打印/屏幕/视频攻击验证。随机动作和设备信号本身也需要真实执行与评测，不能仅在请求里加入一个客户端声明的“已活体”字段。对普通课程项目，这一版可用于学习和受控试点；不能把它表述为已达到商业活体认证或具备可靠防伪造能力。

## 交付与尚未实测的部分

本地模型和运行环境已备好；标准服务端口建议为 `8092`。详细启动、请求字段、环境配置和错误边界见 `services/face-verifier/README.md`。测试代码、固定模型下载器、独立 PAD 模块、许可证和 Dockerfile/Compose 均已交付。

Docker Compose 配置校验已通过，官方 PyTorch CPU 索引存在对应 Linux/Python 3.12 轮子。本机 Docker daemon 未运行，因此没有声称容器构建或运行已经通过；WSL/Linux 的执行方法已写出，但这轮实际推理测试运行在 Windows。

整合负责人已完成真实本地 `Node :3108 → Python :8092` 链路：官方 T1 样例登记、HR 网页批准、签到和签退，以及 F1 攻击样例拒绝和完成会话重放检查。另有 `tests/hr-face.test.ts` 的 13 项隔离数据库业务测试，验证同意、加密、禁止自审、公司/身份隔离、撤销与验证并发、重试幂等、跨午夜派工和手工工时保护；其中识别端使用 HTTP stub，不能替代上述真实模型联调。

这仍不是“真人在 Android 手机上拍摄并通过”的验收。当前公开静态样例只能证明模型与业务接口实际连通；还需在目标手机测试拍摄、弱光、侧脸、失败重拍、屏幕/打印/视频攻击及误识误拒表现。手机只选择工地，尚无 GPS/地理围栏验证，不能据此声称已验证人在现场。
