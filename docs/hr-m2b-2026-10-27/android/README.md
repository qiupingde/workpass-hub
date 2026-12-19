# M2-B Android 0.4.0 验收记录

日期：2026-10-27，Asia/Singapore。基线 `66afe34`；Kotlin / Compose，versionCode 5。本批只在任务专用 Android 36 x86_64 无窗口模拟器验收，未声称实体手机、真人防伪或生产环境验收。

## 最终结果

| 层次             | 实际结果                                                                          | 直接证据                                                                       |
| ---------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 构建             | debug APK、AndroidTest APK、release unsigned APK 均成功                           | [最终构建日志](logs/build-final.txt)                                           |
| JVM              | 83 个不同用例，debug/release 各执行 83，合计 166 通过                             | [逐用例结果](evidence/jvm-results.json)                                        |
| lint             | debug/release 均 0 errors、29 warnings                                            | [debug](logs/lint-results-debug.txt)、[release](logs/lint-results-release.txt) |
| Android 基础仪器 | 最终业务 APK 上 11/11 通过，4.594 秒；使用真实 Keystore / SQLite 及 loopback HTTP | [最终仪器日志](logs/foundation-instrument-final.txt)                           |
| 实际业务 UI      | 3 个测试方法分阶段运行，选定最终 11 个阶段通过；中文 5 阶段、英文 6 阶段          | [阶段与实际断言](ui-cases.json)、[全部尝试](evidence/ui-attempts.ndjson)       |
| 审查             | 本轮手机 diff 人工安全审查；固定协议字段、会话代际竞态已修                        | [人工审查](security-review.md)                                                 |

全部业务 UI 历史共 19 次阶段尝试：14 次通过、5 次失败。最终接受的 11 个阶段是修复后的中文 prepare-next / offline-start / offline-restart / recover / corrections，以及英文 prepare-language / offline-start / offline-restart / recover / corrections / gps。其余通过只是首轮准备或随后被服务端拒收那一轮的本机存储阶段，不能累加成完整同步成功。

公开截图 34 张，仅辅助观察；通过结论来自用例断言与实际服务端读回，不从截图数量推断。中文轮连接 `build-verified`，最终英文轮连接根任务冻结的 `build-acceptance`，后者含日来源指纹及 `sourceCurrent` 修复。两轮均使用同一隔离 Android QA 公司；未操作 Web 公司或真实人员资料。

## 实际验证内容

1. **断网、强停、恢复（中英）**：App 正常登录获取本人最小上下文；移除 adb reverse，关闭模拟器 Wi-Fi / 移动数据；通过原生界面拒绝定位并记录签到、开始休息。强制停止进程后仍能离线启动和恢复休息中状态，再记录结束休息、签退。恢复网络后重新鉴权上传，新的四条记录均有持久化服务端回执；事件 ID、原始采集时间和载荷 SHA256 均不变。服务端来源为 `offline_manual`，定位为 `denied`，`faceVerified=false`。回执允许 accepted 或 review_required；不把“服务器收到”混为计薪批准。
2. **精确详情与身份隔离（中英）**：从回执精确打开原始／有效证据；切换另一公司后清空当前控制器和队列呈现；回到原公司只见原作用域数据。退出清除可离线恢复的身份，保留加密原始队列，不以另一身份补传。早期协议失败的四条记录始终保持 BLOCKED，原载荷、ID、时间未重写或删除。
3. **补卡申请与附件（中英）**：本人在独立空白日期提出 09:00 / 12:00 / 13:00 / 18:00 四项更正，撤回待审申请，再以系统文件选择器选择本地生成的 32×32 单色 PNG 并在线上传新申请。员工没有审批按钮；独立 HR 账号填写理由批准。私有附件下载大小限制及 SHA256 核对通过。员工能查已批准历史，不能撤回已批准申请。中文日期为 10-24、英文为 10-23；没有修改 10-26 的预置合成原始事件。
4. **真实证据计算（中英）**：四项批准更正进入有效视图；服务端 calculation `sourceKind=attendance_evidence`、status=ready、normalMinutes=480，返回 4 个有效 eventId 和该 correctionId。它们是批准的人工更正声明，不是设备现场采集记录。
5. **保存与草稿（最终英文）**：保存计算，明确显示“保存时结果／来源证据仍有效”，实际 `sourceCurrent=true`；生成 1 条 480 分钟工时草稿，读回 status=draft，未自动提交、审批或计薪。模型对 `sourceCurrent=false` 和旧服务缺字段的处理由 JVM 单独验证，不使用 canCreateDrafts=false 推断来源失效。
6. **合成 GPS（最终英文）**：仅在专用模拟器通过 Android test provider 注入 `(1.3, 103.8)`、精度 5m。前台单次采集保留 `mockReported=true`、年龄 555ms、设备采集时间及不同的服务器接收时间，逐字段精确读回一致。当前 advisory 围栏的考勤回执为 accepted；定位评估仍保留 `location_mock_reported` 与复核提示，且 `faceVerified=false`。随后正常在线签退闭段，移除 test provider 并退出账号。[脱敏合成定位证据](evidence/synthetic-gps.json)。本用例没有证明 required 政策会接纳 mock，也没有采集真实用户位置。

基础仪器另覆盖：加密 SQLite 重新打开、损坏与 AAD 隔离；四维身份切换取消旧任务；改绑阻止旧队列；401 原身份重登；HTTP 拒绝回执不当 accepted；online 请求无回执后重开 DB，保持 event.record、原 ID / 时间 / payload 重试；旧 CookieJar 不能写入或清除新账号 Cookie，迟到 HTTP Set-Cookie 与正文被丢弃。它们使用 loopback 模拟服务，不能替代上面的真实 3108 业务验收。

## 保留的失败与修复

| 失败尝试                        | 原因                                                                                              | 修复及复测                                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 中文 offline-start 14:19、14:23 | 第二次 Android 定位拒绝按钮变为 deny-and-dont-ask-again，测试只定位首种按钮；持久化动作未完整执行 | 测试识别两种系统按钮并等待 SQLite 条目，不依赖短暂提示框；中文和英文新轮通过                                |
| 中文 recover 14:27              | **真实 App 协议缺陷**：encodeDefaults=false 省略服务端必需的 device.platform，四条被拒收          | fields() 显式输出 platform；新增实际 HTTP wire 全部必需字段断言；旧四条留存 BLOCKED，不计入后续八条成功同步 |
| 中文 corrections 14:44          | 测试误选系统 DocumentsUI 的“预览该文件”描述，打开预览而未选中文件                                 | 精确 filename 文本向上找到 item_root；中文 14:48 复测通过                                                   |
| 英文 corrections 14:57          | 英文动作 chip 超出横向可视范围，测试直接点击未滚入的控件                                          | 真实滚入可视区域，并逐操作断言数量和类型；最终英文 15:00 通过；此修改只影响测试 APK                         |

完整失败日志保留在 logs/，没有覆盖成后续通过。首轮被拒记录的 ID、时间、载荷哈希及 platform 缺失证据见 [rejected-protocol-round.json](evidence/rejected-protocol-round.json)。

## lint 说明

相对 M2-A 的每变体 25 项，当前每变体 29 项，新增 4 项：WorkManager runtime / testing 固定 2.10.5 的新版本提示 2 项；AndroidTest MockWebServer 的新版本提示 1 项；显式 SharedPreferences.edit 的 KTX 风格提示 1 项。显式同步 commit 用于身份与队列上下文持久化。既有 25 项包括依赖版本提示、英语 unread 复数建议、未使用资源和 KTX 风格建议。无 lint 错误；没有把升级所有依赖扩入本次交付。

## 复现与交付

需要 JDK 17/21、SDK 36 和仓库固定 Gradle wrapper。使用明确合成的隔离公司及账号，勿使用生产人员：

```powershell
.\mobile\android\gradlew.bat -p mobile/android assembleDebug assembleDebugAndroidTest assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease --no-daemon --console=plain
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb install -r mobile/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -r -e class com.workpasshub.android.AttendancePersistenceTest,com.workpasshub.android.AttendanceSyncPersistenceTest,com.workpasshub.android.SessionEpochTest com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner
```

真实 UI 由 `mobile/android/qa/run-m2b-local.ps1 -ParamsPath <私有参数文件> -AdbPath <adb.exe> -Phase <阶段> -Locale zh-CN|en-US` 运行。脚本只允许显式启用的 localhost3108 和 qemu 模拟器，不回显账号命令。首轮 `prepare` 会清空测试 App；需要保留故障队列的后续语言轮必须使用 `prepare-language`，不可重复 prepare。参数只包含 server / attendance=true / 隔离角色邮箱 / password / companyId / companyName / personId / correctionDate，不纳入公开证据。

- Debug APK：工作区 outputs 下 `WorkPassHub-Android-0.4.0-debug.apk`，与源构建包 SHA256 均为 `98ff4655d64f9ffcceb25f75f08cd7a0f825d626b1e9f53db8fd66271a21f476`。
- Release unsigned APK：`mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk`，SHA256 `9543c000c795551f0f309c4a0677b5debef7e470bf85d45b8889f4f150604602`。它没有正式发行签名，不能直接作为商店发布包。
- 旧 0.2.x / 0.3.0 APK 与报告保持不变。源文件哈希见 source-manifest.json，公开证据哈希见 manifest.json（不对自身求哈希）。

## 本轮边界

未验收实体设备的 GPS / 相机差异、长时间系统休眠或厂商省电策略、真实真人活体／身份核验、生产网络与正式签名。M2-B 没有使用模拟器照片假冒真人验证成功；人脸与考勤回执分离由 DTO / HTTP 测试覆盖。required 围栏、跨日 CAS、失效历史来源等后端负面场景以根任务独立后端/网页报告为准，不冒充手机真实 UI 已逐一触发。没有离线存储脸图、附件或工时审批；离线队列只保存原始考勤证据。
