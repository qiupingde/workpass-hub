# C3C Android 0.9.0 验收

2026-10-27 开始，2026-10-28 完成。原生 Kotlin / Compose 的“个人计划预测”只读入口已实现并连接真实本地服务验收。员工看本人当前计划、已发布个人投影及精确来源；主管须拥有完整人员、日期、工地和跨夜权限。手机不提供 HR 技能维护、候选建议、审阅或发布入口。

交付为 `WorkPassHub-Android-0.9.0-debug.apk`，versionCode 10，17,102,406 字节，SHA256 `7a8d9434582d5c3dcfa74b4fac4c18b09b38b660bbc4cf2a37f967b39c30115b`。父 outputs 副本与构建产物相同，使用开发签名。release unsigned 只证明可编译，不能直接发行。[三份 APK 元数据](apk.json) 分别记录主包、未签名 release 和最后实际执行的 test APK。旧 0.8.0 APK SHA256 仍为 `67fca41397ff423ee4595c6e784a41582ab731c0312b1b26234d641e40d5bd4a`，C3B 档案未改。

## 结果与统计口径

| 层次     | 实际结果                                                                                            | 证据                                                                                                                                                                                           |
| -------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JVM      | 206 个不同用例＝178 既有＋28 新增；debug/release 共 412 次执行，0 failure/error/skip                | [构建结果](build-results.json)、[debug XML](jvm/debug/TEST-com.workpasshub.android.PlanningContractTest.xml)、[release XML](jvm/release/TEST-com.workpasshub.android.PlanningContractTest.xml) |
| 构建     | debug、release unsigned、instrumentation APK 均通过                                                 | [最终完整构建](logs/build-candidate4.txt)、[最后仅测试包构建](logs/build-night-assertion-fix-test-only.txt)                                                                                    |
| lint     | 两变体各 0 errors / 29 既有 warnings；类别、消息和文件与 0.8.0 一致，忽略移动行号                   | [debug](lint/debug.xml)、[release](lint/release.xml)、[比较](lint/comparison.json)                                                                                                             |
| 原生 UI  | 5 个不同方法；中英文原始 10 阶段及最终服务 6 次复测/补充，共 17 次尝试、16 次通过、1 次测试断言失败 | [逐次执行](ui-attempts.json)、[需求分组](ui-cases.json)                                                                                                                                        |
| 截图     | 64 张按轮次归档的真实模拟器 PNG；截图数和需求分组不增加测试数                                       | [截图](screenshots)                                                                                                                                                                            |
| 运行来源 | 87 项运行输入在主包构建前后 SHA256 一致，最终仍匹配                                                 | [固定构建前输入](compiled-inputs.json)、[构建结果](build-results.json)                                                                                                                         |
| 撤权     | 外部管理员真实 HTTP 两轮停用/恢复新公司 reviewer，最后 active=true / version5                       | [控制证明](membership-control.json)                                                                                                                                                            |

设备是 Android API 36 x86_64 的 WorkPassTest 模拟器，不是实体手机。所有人员、公司、资格、需求、日期与工时均为独立合成数据。HR 配置、生成、明确审阅及发布通过真实 HTTP 建立，属于前置数据，不是手机管理 UI 操作。APK/test APK 没有管理员凭据。

## 服务与测试包版本

前 10 阶段在服务 candidate1 上通过，包括两语完整主管、真实 TCP 中断和成员撤权。最终 candidate3 包含旧 C2 来源授权修复，重新执行两语 employee、restricted 和独立 night，共 6 阶段；没有把此前网络/撤权结果说成最终服务重跑。最终服务 artifact manifest SHA256 为 `ecbfe5ed154d409ca1846c64dd890b2382a5c4d7109f358f75fb43e7dce7d8bb`，由 root 管理配对。

主 APK 自 Android candidate4 完整构建后未改变。之后只调整 instrumentation：夜班逐日可见数值、实际 95 分钟可见数值、旧 C2 精确来源 API 辅助负例，并单独编译 test APK。完整构建结果中的初始 test APK 与最终 test APK 哈希不同；最终实际执行的包以 [apk.json](apk.json) 为准，逐轮版本以 [ui-attempts.json](ui-attempts.json) 为准。不是重新打包主 APK 后沿用旧截图。

最终 26 项 instrumentation 源码另有[固定输入清单](instrumentation-inputs.json)：最后测试包构建后捕获，并再次执行 Gradle，52 项任务全部 UP-TO-DATE，输入和 APK 哈希前后不变，见[输入缓存核验日志](logs/build-final-test-input-check.txt)。这是构建后的输入缓存核验，不是构建前快照；主运行 87 项清单则确实在完整构建前捕获。

## 实际覆盖

| ID      | 观察与断言                                                                                                                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C3C-A01 | 本人 11 月 30 天当前计划 10,560 分钟；22 份已发布个人投影服务端分页 20＋2；精确打开 11/22 与旧 11/01 记录。                                                                                                                    |
| C3C-A02 | 当前计划 10,560、冻结单日计划 480 与当前实际参考 95 分列，不相加。实际参考显示读取时点、执行阶段 save、计入 draft/submitted/approved；冻结约束显示最短班间休息 600、日 480、周 3360、月未启用。当前未指定约束的阈值保持 null。 |
| C3C-A03 | 原生按钮打开精确 plan_item 来源后返回原单；来源管理原因 null，无整份 HR 计划入口。旧 sourceCurrent=false 仍保留冻结计划值。                                                                                                    |
| C3C-A04 | 完整 A＋B 主管可读个人投影，只有 A 的主管完整 forecast 被拒且清空；精确 publishedRun 辅助 API 403/404。最终服务额外用后者账号对员工真实返回的 plan_item、person、date 请求旧 C2 source，断言 404，属于 API 辅助负例。          |
| C3C-A05 | 本人实际切另一已授权公司再返回，controller 均清空；阶段结束真实注销。迟到响应、账号/成员/权限变化、401/403/404 等另有 JVM 回归。                                                                                               |
| C3C-A06 | 关闭本任务透明 loopback TCP 代理，真正关闭既有连接；错误时旧 run/forecast 清空。恢复代理后刷新相同精确 ID，冻结计划不变，实际读取时点更新。finally 恢复直接 reverse，3108 未停止。                                             |
| C3C-A07 | 独立管理员 HTTP 停用成员，手机刷新后列表、单据、预测清空；恢复后精确重读。两语两轮均通过，不把管理员辅助操作说成手机管理动作。                                                                                                 |
| C3C-A08 | 独立夜班两语补充：12/15 22:00–次日06:00，次日02:00–02:30班内休息。当前两天450＝120＋330逐日在屏断言；发布run仅覆盖首日，冻结自身期间120。完整跨夜规则和最短班间休息600分开展示。                                               |

分组复用 5 个方法，不另计 8 个测试；夜班复用 employee 方法，以独立数据各重复一次。已直接查看中英文当前/冻结计划、分页、实际参考、来源、网络/撤权清空和夜班截图，原 PNG 未重绘。

## 数据解释与未验收项

- 11/22 的 95 分钟是明确标注的未来手工工时草稿，用于验证策略在“保存”阶段时的 C3A 计入状态。它不是已发生考勤、不是已批准工时、不是工资。真实 HTTP 断言新增该草稿不会自动使冻结计划来源失效。[前置证明](fixture-proof.ndjson)、[期望主样例](expected-plans.json)、[最终权限样例](expected-final-plans.json)。
- 独立夜班当前两天总量 450 与冻结发布期间首日 120 的范围不同，不能混为同一值。[夜班样例](expected-night.json)。本页使用公司当地时钟分钟，不证明 UTC 实际经过时长、真实休息或法律合规。
- 源冲突未知不补 0、withheld 与未配置不混同、旧 optional 字段兼容、年份边缘计算窗口、跨人响应拒绝等由新增 JVM 用例验证；未宣称这些状态都用真实 UI 逐一制造。旧 APK 本批未重新跑 UI。
- 本轮不把手机只读能力写成 HR 技能、资格、约束维护或自动建议管理。计划加班、计划与实际混合总量、工资金额均未生成；排班预测不改变真实工时。
- 本批无新 Keystore、离线队列或敏感持久化，不重复计入旧基础仪器。只读断网恢复不代表写命令丢响应恢复。正式签名、商店发布、实体 Android 手机、生产网络与全品牌兼容尚未验收。
- 原始安全扫描在 Windows 默认 GBK 解码失败，不算通过；UTF8 重跑通过。早期构建计数 203/205 是开发中间状态，最终采用 206；最终完整构建、JVM 与最终所需 16 阶段通过；另有 1 次夜班测试断言失败保留。首次夜班界面已显示“120 分钟”，测试却对“120”使用默认完整文本匹配；改为完整本地化文本等值后重试，不改主包，不计失败为通过。详见 [安全复核](security-review.md)。

## 复现

既定 JDK21、SDK36 环境，在 `mobile/android` 执行：

```powershell
.\gradlew.bat :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease
```

[本机 runner](../../../mobile/android/qa/run-c3c-local.ps1) 需要独立私有参数 JSON：server 固定本机 `http://127.0.0.1:3108`、planning=true、employeeEmail/reviewerEmail/restrictedEmail/password/companyId/companyName。凭据不提交、不进入日志。使用公开期望样例结构，但其中记录 ID 只适用于本机独立测试数据库。

```powershell
& mobile/android/qa/run-c3c-local.ps1 -ParamsPath <private-args.json> -CasesPath <android-final-cases.json> -AdbPath <adb.exe> -Phase employee -Locale zh-CN -ServerCandidate candidate3
```

phase 为 employee/foreman/restricted/network/revoke；locale 为 zh-CN/en-US。夜班使用独立夜班 cases 和 employee 方法。revoke 必须由外部管理员对明确隔离公司真实停用/恢复后再写 marker，不能只改 marker。network 只管理本任务创建的 loopback 代理，固定目的3108，不记录请求内容，finally 恢复直接转发。源码、公开证据及 APK 最终哈希见 [source-manifest.json](source-manifest.json) 和 [manifest.json](manifest.json)。
