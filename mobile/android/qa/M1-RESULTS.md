# M1 Android 请假增强验收记录

日期：2026-10-27。范围仅原生 Android，请假管理 API 由同仓库服务端实现。

## 实现范围

- 新端点 `/api/hr/leave-management` 的 configuration、balances、calendar、preview；保留原 `/api/hr/mobile/leave` 的申请、审批及撤回契约。
- 公司政策选择、整日／半日／小时申请；服务端预览扣减分钟、可用余额、逐日时段及冻结审批路径。修改申请会使预览失效；提交仍由服务端重新验证。
- 本人年度余额及变动记录，逐项显示授予、累计、调整、待入账累计、预占、已用、可用量。可用余额直接采用服务器结果。
- 多级审批当前阶段、会签／或签说明、审批人决定与历史；审批入口使用服务端 `canReview`，逐条操作使用 `canReview/canCancel`。
- 团队月历按服务端授权投影，仅姓名、假别、状态、日期和时间段；模型不保存原因字段。
- 未配置政策的公司仍使用原整日申请，不制造余额；旧申请不补造多级历史。

## 本机验证结果

最终 Android 源码于 2026-10-27 冻结，版本 `0.2.0`（versionCode 2）。debug APK、仪器 APK、R8 release 未签名 APK 均构建成功。33 个不同 JVM 测试在 debug 和 release 中各执行一次，合计 66 次执行，均 0 失败、0 错误。两套 lint 各 0 错误、26 警告；与既有基线数量一致，分类为依赖升级提示 13、UnusedResources 7、UseKtx 5、PluralsCandidate 1，没有为通过而添加 lint 忽略。57 个新增资源键在中英文中对应。

新增 9 个 JVM 测试覆盖：部分日与 24:00 终点边界、预览 URL 不带原因、旧请求字段保持、预览真实 HTTP 路径与公司范围、任意指定角色的服务端审批能力、余额和日历本人范围、阶段仍待审批、余额采用服务器结果、月历只按计费时段且模型不保存原因。测试中的 MockWebServer 仅用于请求契约；下述仪器流程连接真实本机 HTTP 和 SQLite 服务。

| 执行         | 日期／语言         | 结果                     | 具体范围                                                                                                               |
| ------------ | ------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| M1 首轮      | 11-02／中文        | 失败，保留证据           | 半日撤回、两级批准及余额/历史断言已通过；最终月历对未组合的 LazyColumn 行直接 `performScrollTo()` 失败。不是整轮通过。 |
| M1 复测      | 11-03／中文        | 通过，1 方法，100.520 秒 | 改为先校验 API 月历含记录，再从列表 `performScrollToNode` 定位行；以下完整断言全部执行。                               |
| 旧公司兼容   | 12-08～12-09／中文 | 通过，1 方法，57.357 秒  | 已先确认 managed=false、无政策；员工整日申请/撤回，新整日申请经独立 HR 单级批准，员工重新登录看到 approved。           |
| 最终服务配对 | 11-04／英文        | 通过，1 方法，87.635 秒  | 主任务切换至源码冻结的 build-final 服务后，使用相同 APK 重跑 M1 全部断言。                                             |

M1 完整方法的实际断言依次为：

1. 当前公司政策启用三单位，读取本人当时余额作为基线；余额页面存在该政策。
2. 整日预览后可提交；改半日立即使旧预览失效、禁用提交；再次预览后提交 pending，预占增加服务端 durationMinutes。
3. 本人撤回后 cancelled，可用余额恢复，不删除测试单据。
4. 小时申请初始有两级、currentStep=1；提交未提前增加 used。
5. finance 指定审批人从首页真实审批入口进入；批准后仍 pending、currentStep=2，used 未变。
6. HR 完成第二级后 approved，used 增加该单时长，reserved 回到基线；员工可读一级审批说明。
7. 月历 GET 含已批准记录；界面选择相应月份和日期后可滚动定位记录；申请原因文字不存在。
8. 最终余额页面读取服务器新值，退出登录。每一级均使用 UI 操作和重新 GET 断言，没有通过数据库直接更改状态。

首轮和中文复测各批准了 60 分钟，英文又批准 60 分钟；最终 M1 独立 Android 公司调整量 4800、used 180、reserved 0、available 4620 分钟。旧公司记录不进入此政策账本。各轮从当时余额重新计算基线，避免把前轮保留记录误当重复扣减。4 次仪器执行共 3 次通过、1 次首轮定位失败；只有 2 个不同仪器方法，不将语言和重跑次数当作新增测试。中文与英文关键余额、预览、审批历史及月历截图已逐图查看。

公开脱敏日志、逐轮 NDJSON 和截图在 [M1 Android 证据目录](../../../docs/hr-m1-2026-10-27/android/)。账号、密码、私有参数不复制到该目录。

仪器用例：`LiveManagedLeaveQaTest#policyPreviewWithdrawalStagesBalancesAndPrivateCalendar`。需通过 instrumentation 参数提供 `managedLeave=true`、`allowWrites=true`、`managedPolicyName`、`managedLeaveDate`、`firstReviewerEmail`、`hrEmail` 和通用本地账号／公司参数。首级审批人可为被指定的 employee/finance 成员。测试要求政策允许三种单位、余额充足、所选日期为工作日且没有工时冲突、小时申请有两级审批。

## 可复现构建

在 `mobile/android` 中使用本项目 JDK 与 Android SDK：

```powershell
./gradlew.bat assembleDebug assembleDebugAndroidTest assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease --no-daemon --console=plain --max-workers=3
```

从仓库根目录运行真实本机仪器测试（私有参数须由本机专用样例提供）：

```powershell
./mobile/android/qa/run-managed-local.ps1 -ParamsPath work/hr-m1-2026-10-27/android-instrument-args.json -AdbPath <SDK>/platform-tools/adb.exe
./mobile/android/qa/run-managed-local.ps1 -Class LiveLeaveSmokeTest -ParamsPath work/hr-m1-2026-10-27/android-legacy-args.json -AdbPath <SDK>/platform-tools/adb.exe
./mobile/android/qa/run-managed-local.ps1 -Locale en-US -ParamsPath work/hr-m1-2026-10-27/android-instrument-en-args.json -AdbPath <SDK>/platform-tools/adb.exe
```

脚本限定 `http://127.0.0.1:3108`，仅清空本任务 debug App 数据，使用 adb reverse；通过稳定幂等键和版本写入明确的样例记录。审批登录间隔遵守现有认证限流，不放宽服务限制。

## 产物与边界

- Debug：`mobile/android/app/build/outputs/apk/debug/app-debug.apk`，SHA256 `E58BAD4A3A1CEDD9FF724A8FEB23BBAEEA7FC6C996DDB19478E2768F83C84DEA`。
- Release 未签名：`mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk`，SHA256 `C3358B6BCCBED27B220839036AA1E4C0C55E97DB7F049E94000F3626A62AB10C`。仅证明 release 可编译，不可直接发布。
- 没有覆盖旧交付 APK。没有生产账号、金融明细或真实人员照片进入本轮样例。

仅本任务模拟器 `WorkPassTest`（Android 36 x86_64，headless）用于交互验证。模拟器结果不能代表实体手机或真人活体验收。M1 手机 UI 没有覆盖工作流编辑/额度维护（在桌面端）、新多级拒绝的完整 UI 操作、所有会签/或签并发、审批中撤权和低版本实体设备；相关后台规则验证由服务端报告单列。旧有考勤、工资、人脸的完整回归属于上一轮，不能由这次请假流程推断已重新验收。
