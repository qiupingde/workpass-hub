# M2-C3A Android 0.7.0 验收

本批原生 Kotlin 工时上限与例外功能已完成。最终 debug APK 为 **0.7.0 / versionCode 8**，SHA256 `2c9120ae7a577875351cc84fddf2d5db6cf73618ac5b92abd382b093dbb7eb33`。安装包已复制到仓库外的 `outputs/WorkPassHub-Android-0.7.0-debug.apk`，保留原 0.6.0 包。手机可读取本人/有权单据的累计、显式保存评估与申请例外、撤回、查询独立审批结果，并明确执行被冻结的原操作；政策维护与例外审批仍在桌面端。

## 验证结果与计数

| 层次                   | 实际结果                                                                                          | 原始证据                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 构建                   | 最后共享锁修复后 debug、release unsigned、test APK 全部构建成功                                   | [构建日志](logs/build-final.txt)、[APK 元数据](apk.json)                       |
| JVM                    | **152 个不同用例 × debug/release = 304 次**；0 failure/error/skip。旧 C2 123 + 新上限 28 + 批次 1 | [计数](build-results.json)、[debug XML](jvm/debug)、[release XML](jvm/release) |
| 真实 Android Keystore  | **4/4**；第四项内部包含 12 轮双实例并发，不能计为 12 个额外独立用例                               | [仪器日志](logs/keystore-final.txt)                                            |
| 实际业务 UI            | **28/28 阶段，0 失败**，涉及 11 个不同 instrumentation 方法；包含旧 0.6.0 的两阶段                | [逐次结果/版本](ui-attempts.json)、[断言与截图对应](ui-cases.json)             |
| 最终修复 APK 的业务 UI | **7/7 阶段**，均配对 candidate4；未把早期候选的 21 阶段当成最后 APK 重跑                          | UI-22–UI-28，见下表                                                            |
| 额外只读 HTTP 回查     | **13/13**：精确授权、无权工地与跨公司拒绝、员工无批次管理权、已审批申请均已消费                   | [回查](proofs/final-scope-readback.json)，不是原生 UI 用例                     |
| Lint                   | debug/release 各 **0 errors / 29 warnings**                                                       | [debug](lint/lint-results-debug.xml)、[release](lint/lint-results-release.xml) |

29 项 lint warning 的 ID/数量与 C2 相同：AndroidGradlePluginVersion 1、GradleDependency 11、NewerVersionAvailable 4、PluralsCandidate 1、UnusedResources 6、UseKtx 6。本批没有以更新依赖消除提示而扩大范围。构建日志的 UP-TO-DATE 表示 Gradle 按未变化输入复用了相应任务结果；最后新增锁的仪器测试在最终安装包实际执行。

## 实际流程

共有 66 张按阶段选择的截图；完整断言、尝试 ID、方法、配对服务和 APK 修订标记在 [ui-cases.json](ui-cases.json) 与 [ui-attempts.json](ui-attempts.json)。截图数量不用于推算场景通过数。

| Case   | 直接观察与结果                                                                                 | 版本/阶段边界                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| C3-A01 | 中英文旧包提交被新服务上限拒绝，精确原单仍草稿                                                 | UI-01–02；旧 0.6.0 + candidate1                                                                           |
| C3-A02 | 员工周累计 420/450；未配置显示未知而非零；无申请入口；公司切换清空旧详情                       | UI-03、04、18、28；英文未配置为最终 APK，旧 C2 样例仅只读                                                 |
| C3-A03 | 原提交阻止后明确预览 420→480、保存评估、从列表重开、申请；中文撤回；独立 HR 批准后申请人执行   | UI-05–07、10–11、22；最终新样例为已超额 540→600 仍阻止                                                    |
| C3-A04 | 上游真实提交成功后截断响应；不报成功；强停重启恢复同一请求；精确原单 submitted                 | UI-08–09 早期中文，UI-23–24 最终英文；[最终哈希对照](proofs/lost-response-proof-check-final-recover.json) |
| C3-A05 | 十人单元 HTTP 200 blocked 不当成功；重新读取已推进版本后评估完整单元；批准后全部十条 submitted | UI-14–17，中英文各一组，candidate2 早期 0.7.0                                                             |
| C3-A06 | 保存计算 420 超过日限 400；原计算保留；HR 申请、另一个 admin 批准；明确执行仅生成 draft        | UI-12–13 英文 candidate2；UI-19–20 独立中文日期 candidate4；均早于最后锁修复                              |
| C3-A07 | 已执行的周加班 0→5 警告显示为成功提示；无 pending；不重试；精确结果 submitted                  | UI-21 英文早期、UI-25 中文最终，均 candidate4                                                             |
| C3-A08 | 关闭真实已有 TCP 连接后刷新报错并清旧累计；恢复后同 ID 读回一致；代理关闭和端口转发恢复        | UI-26–27，中英文最终 APK + candidate4                                                                     |

例外审批由测试辅助脚本以**另一有权账号调用真实 HTTP API**完成，日志在 `proofs/api-review-*.json`。普通申请由 HR 审；HR 的考勤草稿申请由 admin 审。这里不宣称 Android 具备审批入口，也不把这一步当作本报告的桌面 UI 实操。

## 最终修复与恢复证据

审查发现并修复两项恢复边界：解析失败的错误响应（例如非预期 409 正文）不能作为明确业务拒绝删除原信封；多个 Activity/ViewModel 的 journal 实例不能各用自己的锁完成相互竞争的检查与写入。

现在只对合法业务 400/409/422 的明确未提交结果清理本次信封；网络、5xx、无法解析的响应继续保留原请求。401/403 隐藏旧请求但不以新身份重放。`EncryptedLimitJournal` 使用同一进程共享 monitor 覆盖读、检查、写入和精确清理，仍保留 AES-GCM、AAD 身份绑定与 AtomicFile。4 项 Keystore 实测覆盖不可见明文、跨身份/改绑不可读取、密文损坏不变成成功，以及两个不同实例 12 轮竞争恰一胜/错误清理拒绝。当前 App 没有独立 `android:process` 写入者；这不是跨进程文件锁。

最后修复后重新构建并安装的 APK 单独跑 UI-22–28。新的 `final-recover` 单据先超限、申请、由独立 HR 批准，再经仅本机代理发送冻结原操作。代理记录上游 200 后截断的请求键 SHA、完整原 body SHA 与目标 ID SHA；重启后恢复信封与最终精确记录三者一致。没有因响应丢失更换 ID/载荷/幂等键，也没有仅凭 consumed 状态推断成功。原始代理与脱敏 proof 均归档，不包含 Cookie、密码或请求 body。

中英文读断网使用透明代理关闭既有 keep-alive 连接，实际断言错误出现和旧 usage 清空，再恢复相同结果。仅移除 adb reverse 不作为成功标准。最终 `adb reverse` 已恢复 `tcp:3108 → tcp:3108`，本次代理进程均已停止；服务 3108 保持运行。

## 服务与样例边界

candidate1 仅用于旧 APK 兼容。candidate2 用于早期 0.7.0 主链。candidate3 未部署。最终 candidate4 的服务构建 SHA 为 `7ffc99210e1df1cd9c9535e49834ab6d64aadf4a90f21bf0588be370640cf1f2`；UI-19–28 配对此服务，只有 UI-22–28 配对最后共享锁 APK。最终 152×2 JVM、4 项 Keystore 与所有构建均针对最后源码。

全部业务数据为独立本机合成人员/公司。考勤原始事件和保存计算通过真实 HTTP 预置，之后移动端真正触发受阻、申请及执行；不能把这些 fixture 称为手机真人打卡。未配置策略用例只读此前 C2 的合成公司原单，没有修改旧数据、报告或 APK。中英文写链采用独立日期/单据，重复统计按实际阶段列出，没有把重复运行当不同业务场景。

## 复现与证据核验

从仓库根运行（JDK 17/21，SDK 36，按 Android README 设置本机 SDK 和私有 QA 参数；不把凭据写入命令示例）：

```powershell
mobile/android/gradlew.bat -p mobile/android :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb install -r mobile/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -r -e class com.workpasshub.android.WorkLimitJournalTest com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner
```

[本机业务脚本](../../../mobile/android/qa/run-c3-local.ps1) 接收 `ParamsPath`、`CasesPath`、`AdbPath`、`Phase`、`Scenario`、`Locale`。可选阶段包括 `usage`、`single-request`、`cancel`、`execute`、`lose-response`、`recover`、`unit-request`、`attendance-request`、`warning`、`network`、`legacy`。需使用独立新样例；已经消费的例外和已提交单据不能原样重做写入场景。私有账号、参数和 fixture 未纳入公共归档。旧包测试独立断言安装版本为 0.6.0。

最终 [源码清单](source-manifest.json) 覆盖所有非忽略 Android 文件；[证据清单](manifest.json) 覆盖本目录文件，排除自身。三份 APK 的大小与完整 SHA 在 [apk.json](apk.json)。确定性安全扫描与逐文件手工范围见 [安全复核](security-review.md)。

另保留不可随清单刷新而重算的 [编译输入快照](compiled-inputs.json)：118 个 Kotlin、Gradle、Manifest、资源及相关构建文件。它在最后构建后、源码冻结时记录，不冒称构建前快照。随后 [编译输入核验](logs/compile-input-verification.txt) 的 debug/release/AndroidTest 三项 Kotlin 编译及依赖共 48 任务全部 UP-TO-DATE，表明当前编译输入仍匹配已构建缓存；没有重新打包，三份 APK SHA 保持不变。只重算文件清单本身不作为编译对应的证明。

## 未验收项和已知显示边界

- 本轮使用 Android 36 x86_64 headless 模拟器，未做实体机、商店发行签名、真实雇员或实际工资支付验收。release 产物未签名，不能发布。
- 最终 APK 没有机械重跑早期候选所有原生阶段；最后修改集中在 journal 并发锁及回归测试，已对恢复主链重新实测。旧模块完整端到端验收引用各自历史报告，不在这里重复声称。
- 当前真实 UI 覆盖周/日策略、单条提交、十人单元提交、考勤派生草稿；月界与全部保存/批准组合、源变化/撤权/错误形态由 JVM 和服务端测试覆盖，不能称每个组合均经手机实操。
- 考勤派生工时的既有 `remark` 包含结构化来源 JSON，精确结果卡按纯文本展示，信息正确但可读性一般；本批没有改写后端已保存备注。没有把此字段当 HTML 或可执行指令。
