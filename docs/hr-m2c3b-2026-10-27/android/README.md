# C3B Android 0.8.0 验收

2026-10-27，版本 0.8.0 / versionCode 9。原生 Kotlin / Compose 的“计量与津贴”只读入口已完成实现、构建与真实本地服务验收。员工看本人曾确认单据及冻结费率；主管须有整单冻结来源的完整权限，费率不披露。手机没有政策维护、计量确认、替代、取消或工资采用入口。

最终主 APK：`WorkPassHub-Android-0.8.0-debug.apk`，SHA256 `67fca41397ff423ee4595c6e784a41582ab731c0312b1b26234d641e40d5bd4a`，16,423,982 字节。复制到父 outputs 的交付包与构建产物相同；使用开发签名。release unsigned 仅证明可编译，不能直接发行。三份 APK 元数据见 [apk.json](apk.json)。原 0.7.0 包仍为 `2c9120ae7a577875351cc84fddf2d5db6cf73618ac5b92abd382b093dbb7eb33`，C3A 归档未改。

## 实际结果和统计口径

| 层次        | 实际结果                                                                                             | 证据                                                                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JVM         | 178 个不同用例＝152 既有＋26 新增；debug/release 共 356 次执行，0 failure/error/skip                 | [build-results.json](build-results.json)、[debug XML](jvm/debug/TEST-com.workpasshub.android.WorkQuantityContractTest.xml)、[release XML](jvm/release/TEST-com.workpasshub.android.WorkQuantityContractTest.xml) |
| 构建        | debug、release unsigned、instrumentation APK 均通过                                                  | [完整构建日志](logs/build-candidate-3.txt)                                                                                                                                                                       |
| lint        | 两变体各 0 errors / 29 既有 warnings；没有新依赖或新权限                                             | [debug](lint/debug.xml)、[release](lint/release.xml)                                                                                                                                                             |
| 真实原生 UI | 5 个不同 instrumentation 方法，各执行中文/英文，最终 10/10 阶段通过；总尝试 11，1 次测试导航失败保留 | [逐次结果](ui-attempts.json)、[8 个需求分组](ui-cases.json)                                                                                                                                                      |
| 截图        | 48 张真实模拟器截图，分组与日志关联；数量不等于测试数量                                              | [截图目录](screenshots)                                                                                                                                                                                          |
| 运行来源    | 83 项运行输入在最终主包构建前后 SHA256 一致                                                          | [固定构建前输入](compiled-inputs.json)、[构建结果](build-results.json)                                                                                                                                           |
| 权限变更    | 新公司 reviewer 成员实际停用/恢复两轮，最后 active=true/version5                                     | [外部管理员 HTTP 控制证据](membership-control.json)                                                                                                                                                              |

设备是 Android API 36 x86_64 的 WorkPassTest 模拟器，不是实体手机。所有人员、公司、费率和事件都是独立合成样例。业务单据、政策及 23 条曾确认历史由真实 HTTP 建立，属于测试前置，不是手机管理 UI 操作。手机验证始终为读取；撤权控制由外部管理员 HTTP 辅助，APK/test APK 不持有管理员凭据。

所有通过阶段连接最终服务 candidate2，服务构建 SHA256 `a5cd3c00304f9b438c3d8c0cf8c7ad80e55aebd0b7f6e8dcd9ac411b70b0604f`。早期 candidate1 只有首轮公司导航失败，没有将其计作成功业务验收。主 APK 自最终候选3构建后没有再改；之后只调整测试的可见公司项滚动、精确公司 ID 等待及负例范围断言，再编译 test APK。`build-results.json` 中的初始 test APK 是该次完整构建产物，最终实际执行的 test APK 以 [apk.json](apk.json) 为准，不能混用两个哈希。

## 对应场景

详细断言、每轮日志与截图见 [ui-cases.json](ui-cases.json)。分组复用 5 个实际方法，不另计 8 个测试。

| ID      | 已实际观察与断言                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C3B-A01 | 本人服务端 all + confirmedOnly 分页，23 条历史，进入第 2 页；精确主单及 immediate superseded 历史，旧 sourceCurrent=false。                                     |
| C3B-A02 | 两日保存基础正常395＋延后加班60，剩余395＋30，分配调整30、未分配0；展开分段步骤。只显示服务端解释，不写实际工时。                                               |
| C3B-A03 | 四单位、11条津贴逐行核对；小时19/12、日19/96及91/96、固定月15/31和16/31；期中冻结费率各自显示，全部金额未计算且 null。                                          |
| C3B-A04 | 从主单精确打开规范工时及保存考勤计算，再返回相同主单；Sep24手工95分钟记录的 richDays=[] 明确为缺少详细来源，未知不等于0。                                       |
| C3B-A05 | 完整主管读取同一数量，rate=null/withheld、reason=null；部分范围主管的分页列表不含主单及旧主单，精确主单 GET 403/404（API 辅助负例）。其他合法可读单据允许出现。 |
| C3B-A06 | 员工实际切另一已授权公司再返回，计量控制器均清空；每阶段注销，无跨身份旧结果。                                                                                  |
| C3B-A07 | 停止本任务透明 TCP 代理，确实关闭既有连接；读取错误时旧单据和费率清空；恢复后刷新精确相同结果。服务3108持续运行。                                               |
| C3B-A08 | 先读授权单，再实际停用 membership；刷新后全部明细/费率/列表/来源清空。恢复后重新获取列表和精确同单，两语都通过。                                                |

抽样直接看图核验了中文小时分数与费率、无详细来源提示、主管 withheld，以及英文固定周期拆分、断网错误与撤权清空。图像保持原 PNG 字节，不是重绘 UI。

## 失败与未验收边界

- 首次中文 employee 在开始业务验收前发现 controller 仍指向旧已授权公司，目标公司 ID 断言失败。测试没有保证长公司下拉项可见和切换落定；改为真实滚动后点击并等待精确 ID，再执行中英全部流程通过。主包未因此改动。[失败日志](logs/ui-employee-zh-CN-215122.txt) 保留，不计成功。
- JVM 开发期间两处测试括号语法错误已修复，失败编译记录保留；最终两变体各178全通过。Windows 初次安全扫描因 GBK 解码失败不算通过，UTF8 重跑 clean，详见 [安全复核](security-review.md)。
- 本轮真实 UI 采用分段调整样例，不把它说成所有抵消公式或所有极端计算都经手机实测。计算本身由服务端负责；本端新增 JVM 验证 DTO、精确整数、费率权限、失效与迟到响应等边界。
- 单据尚未采用进工资，不计算付款或净薪；独立公假权益抵扣未实现。已确认不是已发薪。手机不接管 HR 政策配置/发布/确认。
- 无新敏感持久化或 Keystore 代码，本批没有把旧 Keystore 仪器结果重复计数。只读断网恢复不代表写命令丢响应恢复；后者属于旧 C3A/C1 的单独档案。
- 正式签名/商店发行、实体 Android 手机、生产网络、真实人员及全品牌设备兼容不在此验收范围；旧0.7 APK本轮未重新跑 UI，既有152个JVM纳入回归。

## 复现

在 `mobile/android` 用既定 JDK21/SDK36 构建：

```powershell
.\gradlew.bat :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease
```

使用 [run-c3b-local.ps1](../../../mobile/android/qa/run-c3b-local.ps1) 和独立、仅本机的参数 JSON（server、workQuantities=true、employeeEmail、reviewerEmail、restrictedEmail、password、companyId、companyName）及无凭据的 [期望样例](expected-quantities.json)。不要把账号参数提交；已有样例 ID 只适用于本机测试数据库。

```powershell
& mobile/android/qa/run-c3b-local.ps1 -ParamsPath <private-args.json> -CasesPath <android-cases.json> -AdbPath <adb.exe> -Phase employee -Locale zh-CN
```

phase 为 employee/foreman/restricted/network/revoke，语言为 zh-CN/en-US。revoke 阶段明确需要外部管理员在独立公司做停用/恢复并写 marker；不能伪造 marker 当作服务状态。network runner 只绑定 loopback、固定转发3108，不记录请求 bytes，finally 恢复直接 reverse；最终已核对无 QA 代理残留。源码和公开材料最终哈希见 [source-manifest.json](source-manifest.json) 与 [manifest.json](manifest.json)。
