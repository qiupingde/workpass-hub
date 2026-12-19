# Android M2-C2 验收记录

**0.6.0 / versionCode 7 已通过本机 Android 36 模拟器与最终 candidate5 服务的六组中英文验收。** 原生 Kotlin / Jetpack Compose；0.5.0 APK 和 C1 证据保持原样。此报告不代表实体手机、生产网络或商店发行验收。

## 结果与证据

| 验证层           | 实际结果                                                                                                          | 证据                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 构建             | debug、release unsigned、instrumentation APK 均编译成功；最终构建 29 秒通过，使用已验证任务缓存                   | [最终构建](logs/build-acceptance.txt)、[主 APK 最后变更完整构建](logs/build-ui-wording.txt) |
| JVM              | 既有 100 + 本批 23 = **123 个不同用例**；debug / release 各 123，共 **246 次执行**，0 failures / errors / skipped | [各测试名称和计数](jvm-results.json)、jvm/ 原始 XML                                         |
| Lint             | 两变体各 **0 errors / 29 warnings**，数量与类别均为既有项                                                         | [分类](lint-results.json)、lint/ 原始报告                                                   |
| Android 基础仪器 | **5 项通过**：3 项真实 Keystore 请求信封持久化 + 2 项会话 epoch / Cookie 隔离                                     | [基础仪器日志](logs/keystore-instrument.txt)                                                |
| 本地真实业务 UI  | employee / foreman / network × 中文 / 英文，最终 candidate5 **6 / 6 通过**                                        | [逐项断言](ui-cases.json)、[全部尝试](ui-attempts.json)                                     |
| 尝试留痕         | 总 **12 次阶段尝试：9 通过、3 失败**；3 个方法按语言和重试执行，不能算成 12 个独立用例                            | [完整记录与失败原因](ui-attempts.json)                                                      |
| 截图             | 最终六组共 **50 张原始 PNG**，每种语言 25 张                                                                      | [截图清单](screenshots.json)                                                                |

Lint 警告分类为 AndroidGradlePluginVersion 1、GradleDependency 11、NewerVersionAvailable 4、PluralsCandidate 1、UnusedResources 6、UseKtx 6。没有为消除旧警告扩大本批依赖升级。

## 实际界面覆盖

| Case   | 最终中英文实际观察                                                                                                                                                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C2-A01 | 本人 11/02 工地、11/03 团队、11/04 个人、11/05 日例外来源及规则与服务端 fixture 一致；进入精确 ID 详情，员工不收到 HR 理由。                                                                |
| C2-A02 | 明确不安排与未配置来源分开，均没有伪造规则；未安排日仍展示日期锁，员工无解除能力；过去日期已提交工时展示关联保护。                                                                          |
| C2-A03 | 22 条历史服务端分页为 20 + 2，第二页精确打开旧 site 模拟，返回保留页码；最新 person 模拟与旧记录分开。                                                                                      |
| C2-A04 | team 手工模拟使用服务端有效规则。10/23 从考勤日重开最新实际计算，当前 team 来源有效，旧 site 来源已变；员工无生成草稿能力。实际证据与手工模拟的服务端排班来源和规则一致，保留各自证据标签。 |
| C2-A05 | 工头对第二人 10/31 新夜班缺少 11/01 权限，当前日精确读取返回 404，月页隐藏规则与当前来源/模拟入口；独立历史入口仍能读取授权旧白天的 480 分钟记录。                                          |
| C2-A06 | 授权夜班 22:00 至次日 06:00、跨日休息和 11/01 公假可见，模拟计划 450 分钟且有公假分钟；切换公司及切回均清旧来源和班次状态。                                                                 |
| C2-A07 | 停止仅本任务的透明 TCP 代理，关闭已建立连接；真实请求失败后显示错误并清空快照，恢复后重读相同精确 ID。结束恢复直接 adb reverse 并关闭代理，3108 全程运行。                                  |

具体状态、断言和对应图片在 [ui-cases.json](ui-cases.json)。本批页面只读来源与历史，没有新增手机团队/计划 CRUD；现有 M2-A 模拟、M2-B 计算保存/生成工时草稿及 C1 批量能力保留，未把它们全部重新执行算入 C2 UI 通过。

## 失败与修正

1. 工头首轮测试只接受 403，服务采用隐藏记录策略返回 404。调整为严格接受 403 / 404 拒绝，未改变权限规则。
2. 网络首轮的主机阶段标记带换行，仪器未 trim，在实际刷新前超时。修正测试标记读取。
3. 下一轮仅删除 adb reverse，已有 HTTP keep-alive 连接仍可读取，不能证明断网。改用本机透明 TCP 代理并停止自有进程关闭连接；中英文都观察到真实错误和恢复后的精确结果。[中文连接证据](logs/network-transport-zh-CN-181444.txt)、[英文连接证据](logs/network-transport-en-US-181955.txt)。

以上失败日志全部保留，不计为成功验收。界面检查另修正了未安排日期的标题：没有规则时显示“此日期检查涉及的实际日期”，避免声称已有选中规则。最终六组使用该修复后的同一主 APK；随后仅测试网络脚本变化。

## 产物与来源

主 APK SHA256：`9ff953cafee27dcc39d6e2af4daf9415664931379aca3cb7631e7a2f3c47cb5b`。

测试 APK SHA256：`23458887bc3d9773b83c3a1435e3d94baa61c8db47cbfc54064b4ba20655c874`。

复制产物位于输出目录 `WorkPassHub-Android-0.6.0-debug.apk`，与构建目录源 APK 哈希一致。[apk.json](apk.json) 记录大小、全部三种 APK 哈希、环境和旧 0.5.0 文件不变验证。release unsigned 只是编译产物，没有正式签名，不可直接发布。来源清单与公开证据清单分别为 [source-manifest.json](source-manifest.json)、[manifest.json](manifest.json)，在最终文档格式化后生成；APK 未因文档或测试代理格式化而重打包。

## 复现与安全

```powershell
.\mobile\android\gradlew.bat -p mobile/android :app:assembleDebug :app:assembleDebugAndroidTest :app:assembleRelease :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease

.\mobile\android\qa\run-c2-local.ps1 -ParamsPath <private-args.json> -CasesPath <android-cases.json> -AdbPath <adb.exe> -Phase employee -Locale zh-CN
```

对 employee、foreman、network 分别使用 zh-CN / en-US。运行器 [run-c2-local.ps1](../../../mobile/android/qa/run-c2-local.ps1) 限定本机服务、显式 `roster=true`、独立模拟器和同一合成公司；账号参数不打印、不提交。测试不清 App 数据，不修改旧证据。代理只监听 127.0.0.1，固定转发 3108，不解析或记录请求字节；端口已占用就另选，只有脚本自己启动的进程可被停止，finally 恢复直连。[安全复核](security-review.md) 包含本批全部 19 个移动文件。

实际考勤案例是过去的 2026-10-23 合成补卡，经独立 HR 通过真实本机 API 批准；不是现场人员打卡。未来日期仅用于排班读取与手工模拟。截图只含合成姓名/公司/ID，没有真实员工照片或财务数据。发布冲突的拒绝由服务端另行验收；Android 的 conflict 投影、撤权、迟到响应及旧 DTO 兼容由 JVM 负测覆盖，没有伪称合法发布了冲突安排。

尚未验收实体手机差异、生产网络、大规模负载、正式签名及商店发布。此批没有重跑真人完整人脸/活体、真实 GPS 或新增手机排班维护。历史实际计算中的既有未知提示代码仍显示安全的通用本地化提示，不显示内部代码，也不改变计算结果或权限。
