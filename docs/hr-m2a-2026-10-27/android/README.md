# Android M2-A 验收：0.3.0（versionCode 4）

日期：2026-10-27。修改基线：`b3046c6`。这是原生 Kotlin / Jetpack Compose 客户端验收；设备是本任务的 **Android 36 x86_64 headless 模拟器 WorkPassTest**，不是实体手机。

## 交付与接口

首页新增“班次与规则”。员工查看本人完整业务月；有 `configuration.canReadTeam` 的主管可分页搜索授权人员并查看逐日范围。页面显示规则版本、安排版本、公司时区/日历版本、工作/休息/非工作日、公假、跨夜实际日期和固定休息。未安排、冲突、范围外与缺失数据分别显示。

计算页由用户明确输入示例出勤/休息，可主动将计划用作示例；默认观察为空。服务端返回原计划、扣假后的应工作量、观察并集、扣休息后分钟、取整前后各桶与有符号差额。确认早到/延后只改变模拟输入，不执行审批或计薪。

真实调用只有 `/api/hr/scheduling` 的 GET `configuration`、`people`、`month` 与 POST `action=preview`。沿用 Cookie、Origin、`X-Hr-Locale` 和既有 HTTPS 规则。Android 不创建、发布或修改班次，不保存计算快照，不从历史 `canSaveSnapshot` 生成写入口，不将预览写入工时或工资。服务端配对为本机 `work/m2a/build-final/server/index.mjs`，测试公司与网页公司独立；测试没有修改班次、假期、工时、工资或快照。

核心文件：`data/Scheduling.kt`、`data/WorkPassApi.kt`、`ui/ScheduleController.kt`、`ui/ScheduleScreen.kt`、`ui/ScheduleSimulation.kt`、`ui/SchedulePreviewCard.kt`。公司、月份、人员、日期或输入变化时清理旧结果；请求世代与取消防止晚到响应恢复旧数据；403/404 清除人员、月数据、输入与预览，401 沿用全局退出清理。

## 实际构建结果

- `assembleDebug`、`assembleDebugAndroidTest`、`assembleRelease`：通过。
- JVM：**59 个不同测试，Debug 59 + Release 59 = 118 次执行**，0 failure、0 error、0 skipped。其中本批新增 `SchedulingContractTest` 14 项。
- `lintDebug`、`lintRelease`：均 **0 error / 25 warning**；警告类别为依赖版本提示 13、已有资源/复数候选 7、UseKtx 5。没有豁免或降低 lint 阈值。
- 完整构建耗时 2m 53s；在此之前首次 Kotlin 编译、首轮含新增 12 项的 Debug JVM 也通过。没有构建或仪器失败轮。
- Debug APK：`app/build/outputs/apk/debug/app-debug.apk`，SHA-256 **A6A1301EC3CC8941A38DD13C8B8304249CFB1740599F32D5DFA1BC9A1B493C7E**。
- Release：`app/build/outputs/apk/release/app-release-unsigned.apk`。只证明 release 编译/混淆可完成；未配置正式发布签名，不是商店发布包。

## 真实 UI 断言

`LiveSchedulingQaTest.ownVersionsCrossNightSimulationAndForemanScope` 是一个串行端到端测试，分别执行中文和英文，共 **2 次测试执行**。下表是其中的观察点，不把观察点数量冒充独立测试数量。中文 JUnit 70.401s，英文 49.593s；runner 总耗时分别 82.00s / 51.39s，含启动与命令开销。两轮均首轮 PASS，每轮 9 张截图。

| 观察点              | 实际断言与结果                                                                                                                                | 截图后缀                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| A01 本人入口/版本   | 员工没有团队选择；2026-11-03 仍显示 Learning day shift 规则版本 1，未漂移到已发布的版本 2                                                     | day-version-one                 |
| A02 缺观察          | 空示例点击计算，显示受阻和缺少观察提示；原计划存在，但观察、净量和取整差额为“未计算”，没有正常分钟桶                                          | empty-blocked                   |
| A03 原始/取整       | 原生日期与时间选择器输入 08:44–18:16，确认提前/延后模拟；normal 480，提前/延后原始各 16、取整后各 15；差额 -2。截图同时可见观察 572、净量 512 | day-rounding                    |
| A04 输入失效/未确认 | 取消延后确认后旧预览立刻消失；重算已确认延后 0、未确认延后 16，不自动成为 OT                                                                  | unconfirmed-late                |
| A05 日期类型        | 11-07 显示明确配置的公假，保留规则的工作日和 09:00–13:00；11-08 显示规则指定的休息日                                                          | holiday-day（11-08 由断言核验） |
| A06 跨夜与休息      | 11-16 显示 22:00 至 11-17 06:00；固定休息为 23:30–次日00:00 与次日02:00–02:15                                                                 | night-dates                     |
| A07 跨日公假分类    | 主动将计划用于示例，服务端显示正常 90、公假 345、休息扣减 45；原计划/净量 435，差额 0                                                         | night-holiday-split             |
| A08 月切换/未安排   | 下一月 12 月显示未安排，计算入口不存在；上一月返回 11 月，旧预览不残留                                                                        | unassigned                      |
| A09 公司/会话       | 关闭排班回到首页，切换另一个已授权学习公司后无旧预览，再切回、注销；用主管登录进入其当前公司                                                  | 无单独截图，串行断言            |
| A10 主管逐日范围    | 主管从真实分页授权人员列表选员工；11-15 可预览，11-16 显示范围外、无预览按钮、无夜班时段；API 回读同日 rule=null                              | foreman-scope                   |

本目录保存脱敏后的构建日志、JUnit XML、lint XML、instrumentation 日志、两轮结果与 18 张原始截图。`manifest.json` 对归档文件逐项记录 SHA-256；`source-manifest.json` 对构建源文件记录 SHA-256。截图未经图像编辑，文本日志仅替换本机路径，JUnit XML 另移除本机主机名。没有公开账号、密码、Cookie 或私有参数文件。

## 新增 JVM 的独立边界

14 项测试覆盖：跨夜/1440/2880 实际日期；空输入与可重叠并集输入/16段限制/非法区间；权威 raw 与 rounded 不重算且支持 ceil 正差和负差；null 不转零以及私密假期字段丢弃；团队查询携带公司、月、搜索与分页；preview POST 白名单且无 snapshot/save；无团队权限不发请求及默认无伪出勤；授权人员必须明确选择且 outside_scope 不生成模拟；预览 403 清空旧详情并禁止重试；公司/会话清理后晚到响应无效；输入变化后晚到预览无效；返回错误 personId 不展示；503 时清旧月、重试恢复；换月立即丢弃旧输入。

这些是 MockWebServer + 纯控制器 JVM 测试。503/撤权/晚到响应测试不是模拟器断网或真实服务端撤权操作；真实服务端授权负例另由后台报告证明。

## 复现

从仓库根目录运行；环境变量只作用于当前进程。JDK 为本机 `[local-jdk]`，SDK、Gradle cache、临时目录位于任务 workspace 的 `work/`。`local.properties` 不提交。

```powershell
$env:JAVA_HOME='[local-jdk]'
$env:GRADLE_USER_HOME='<workspace>/work/gradle-cache'
$env:JAVA_TOOL_OPTIONS='-Djdk.net.unixdomain.tmpdir=<workspace>/work/java-tmp'
.\mobile\android\gradlew.bat -p mobile/android assembleDebug assembleDebugAndroidTest assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease --no-daemon --console=plain --max-workers=3
```

本机 3108 必须已运行本批配对 API，独立 fixture 已准备（不能对真实公司运行）；私有 JSON 包含 server、employeeEmail、reviewerEmail、password、companyId、companyName、personId、scheduling=true。runner 只接受 `http://127.0.0.1:3108`，不打印含凭据的 instrumentation 命令。

```powershell
$adb='<workspace>/work/android-sdk/platform-tools/adb.exe'
& $adb -s emulator-5554 install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
& $adb -s emulator-5554 install -r mobile/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
./mobile/android/qa/run-m2a-local.ps1 -ParamsPath work/m2a/android-args.json -AdbPath $adb -Locale zh-CN
./mobile/android/qa/run-m2a-local.ps1 -ParamsPath work/m2a/android-args.json -AdbPath $adb -Locale en-US
```

## 未验收与范围边界

本批没有实体手机、API 26 低版本设备、横屏/极端字体、TalkBack、物理断网恢复、进程杀死后的模拟草稿恢复或 DST 真实时间戳验收；跨夜计算采用契约规定的本地时钟分钟。实际休息编辑与重叠并集的数据边界由 JVM/后台核验，未逐项点完所有 16 段原生 UI。当前手机没有历史快照入口或 HR 规则配置/发布入口；其维护与历史核验属于桌面端范围。M2-B 的设备采集、离线、GPS，M2-C 的自动排班与审批计薪均不在本批。旧版请假、人脸、工资、银行导出的全部 UI 没有因本批通过而自动算作重新验收。

## 本目录证据索引

- `build.txt`：完整构建输出，源码路径改为占位符。
- `jvm/`、`jvm-results.json`：两个构建变体的 16 份 JUnit XML 和汇总。
- `lint/`、`lint-results.json`：两份 lint XML 和严重度/类别统计，文件位置改为仓库相对路径。
- `instrumentation/`、`results.ndjson`：中英文各一次真实 UI 测试日志。
- `screenshots/zh-CN/`、`screenshots/en-US/`：每种语言 9 张截图，已全部人工查看。
- `apk-hashes.json`：Debug、unsigned Release、instrumentation APK 路径与 SHA-256。
- `source-manifest.json`：79 个 Android 项目文件的构建后哈希；后续格式化若修改文件，须重新核验并说明。
- `manifest.json`：归档内容的哈希清单，不包含清单自身。
