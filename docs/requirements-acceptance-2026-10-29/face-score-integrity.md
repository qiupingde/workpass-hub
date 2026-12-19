# 人脸服务结果一致性检查（2026-11-02）

隔离桩模拟 `liveness.status=passed` 但活体分数低于返回阈值；修复前登记未拒绝，[失败记录](evidence/face-invalid-scores-first.log.txt)。后端现要求活体分数在 0–1、阈值在本项目服务支持的 0.5–1 范围；通过状态必须同时包含分数和阈值且分数不低于阈值。1:1 余弦分数限于 -1–1、比对阈值必须大于 0 且小于 1。缺失或不一致响应视为服务不可用，不建立人脸资料或打卡；旧版供应商若声称通过但未返回分数及阈值，将被拒绝，升级前应检查兼容性。

[SQLite](evidence/face-invalid-scores-sqlite.log.txt) 与 [本地 D1](evidence/face-invalid-scores-d1.log.txt) 的桩业务全套各 37 项通过，包括登记及打卡的矛盾、缺失、越界分数拒绝和恢复后的正常请求；TypeScript 与网页生产构建通过。另用固定公开样例运行 [真实 YuNet/SFace/MiniFASNet 与本地业务服务联调](evidence/face-invalid-scores-real.log.txt)，[脚本快照](evidence/face-invalid-scores-real.mts.txt)需要本机模型和公开样本，不是生产操作脚本。此次仍观察到同一静态图重新编码后被接受，不能声称防重放、摄像头可信、真人活体或准确率已获验证。未做手机摄像头、网页、真实用户、工地环境或生产部署测试。

在 `FACE_REQUIRE_LIVENESS=false` 的隔离桩中，又复现供应商同时返回 `accepted=true` 和 `liveness.status=failed` 时旧登记逻辑仍保存待审人脸资料；[修复前失败记录](evidence/face-optional-failed-first.log.txt)。现登记与打卡一致地拒绝明确失败，并记录失败；明确返回 `not_requested` 时仍按未强制活体配置处理。SQLite 与本地 D1 人脸业务桩全套各 38 项通过（[SQLite](evidence/face-optional-failed-sqlite.log.txt)、[D1](evidence/face-optional-failed-d1.log.txt)）。项目自建服务在未请求活体时通常返回 `not_requested`，该矛盾结果是模拟异常供应商响应，不是真实模型攻击试验；未强制活体时仍无法确认真人在场，已知重编码静态图风险不变。
