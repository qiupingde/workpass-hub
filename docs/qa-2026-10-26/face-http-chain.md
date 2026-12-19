# 真实 Node → Python HTTP 闭环复验

2026-10-26，在既有 `localhost:3108` 后端和 `127.0.0.1:8092` Python 服务上执行完成，脚本退出码 0。没有重启服务、修改人脸阈值或绕过活体配置。使用旧学习账号的既有 Cookie，新建独立 QA 公司、员工绑定和工地；已比对账号与 Android QA 账号不重叠，没有新登录请求。

逐步骤时间、样例 SHA-256、模型版本和脱敏结果见 [face-http-chain.json](face-http-chain.json)。执行脚本和控制台日志保存在本地 `work/qa-2026-10-26/face-http-chain.mjs`、`face-http-chain.log`。不记录 Cookie、密钥、照片或人脸模板。

| 实际步骤                            | 结果                                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| Python `/health`，Node 人脸能力读取 | 识别模型和被动活体均可用，Node 要求活体                                              |
| T1 公开样例登记                     | 真实特征提取，状态为 pending；HR 可查看审核缩略图，接口未暴露模板密文                |
| 独立 HR 身份确认与批准              | 状态 active，审核缩略图删除                                                          |
| F1 公开负样例签到                   | accepted=false；身份分数约 0.194、不匹配，活体分数约 0.229、failed；成功打卡数仍为 0 |
| T1 公开样例签到及同会话重试         | accepted=true；同会话返回原打卡，未重复写入                                          |
| 真实等待后 T1 签退及同会话重试      | 生成 1 分钟待审核工时草稿；同会话返回原打卡与原草稿                                  |
| 最终业务状态                        | 2 条成功打卡，无未签退记录；草稿仍为 draft，未自动审批或计算工资                     |

该测试使用此前已授权的 MiniVision 上游固定公开 `image_T1.jpg`、`image_F1.jpg`，不是现场真人采集，也不是具有统计代表性的攻击集。相同静态 T1 图片经 HTTP 多次提交被接受，证明真实推理和业务链路可运行，**不能证明照片是刚拍摄、来自可信摄像头或当前用户本人**。

F1 同时不满足身份匹配和活体条件，因此本次拒绝更不能被解释为单独测出了 PAD 防御效果。未测试或认证打印、屏幕翻拍、视频重放、面具、客户端图像注入、设备完整性、GPS、不同人群与光照，也没有测量误识率、误拒率或 APCER/BPCER。服务端一次性会话与幂等写入只能说明重复提交不会增加业务记录。

旧链路证据位于 `work/local-smoke.mjs`、`docs/HR-VALIDATION-2026-10-26.md`、`docs/HR-FACE-RESEARCH.md` 及 `services/face-verifier/test-results/`。本轮 Python 22 项测试的具体范围见 [face-model-results.md](face-model-results.md)；后端 HTTP stub 的 14 项人脸业务测试另见 [backend-results.md](backend-results.md)。这三类证据分别验证模型、真实服务联调、业务边界，不相互替代。
