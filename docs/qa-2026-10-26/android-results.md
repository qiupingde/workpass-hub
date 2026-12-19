# Android 验收结果 · 2026-10-26

本轮以 `3c964a0` 为起点，完成 Android debug/release 编译、24 项 JVM 用例在两个构建变体中的执行，以及 12 个 instrumentation 方法/阶段。最终结果均通过。12 项包含两个会话准备阶段，不应解读为 12 个独立业务模块。

人工复核截图发现并修复一项问题：用户主动退出后，App 重启仍调用 bootstrap，误报“登录状态已失效”。修复后仅在存在 Cookie 时尝试恢复；服务端 401 的提示与清理机制保留。最终 APK 上重测了正常会话恢复、主动退出、服务端撤销三条路径及英文登录回归。A01–A06 业务流程在这项窄启动修复前通过，A07–A12 在最终 APK 上通过；没有把修复前的业务结果说成全部在最终 APK 重跑。

## 环境与数据

- Windows，JDK 21；AGP 8.13.2、Gradle 8.13、Kotlin 2.2.21、Compose BOM 2025.10.01；compile/target SDK 36，min SDK 26。
- Android 36 Google APIs x86_64 **模拟器**，WHPX，headless，前摄为 `emulated`；不是实体手机验收。
- 本地 Node 生产预览服务 `http://127.0.0.1:3108`，`adb reverse tcp:3108 tcp:3108`；人脸服务在本机 8092。未降低服务认证、公司权限或限流。
- 独立 QA 公司 A/B、admin/hr/foreman/employee/finance/caseworker 六种角色。员工在两家公司各绑定不同本人记录；A 公司另有隔离员工乙。
- 所有记录通过 API 创建，仅使用明确标注的虚构姓名、`example.test` 账号及虚构金额，无真实人员照片、银行资料或外部付款/邮件/通知。
- [公开 fixture 摘要](android-evidence/fixture-public.json) 不含密码或 Cookie。私密状态文件留在已忽略的 `work/qa-2026-10-26/android-private-state.json`，不纳入交付证据。

## 构建与静态验证

| 项目                                        | 实际结果                              | 证据                                                                                             |
| ------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `assembleDebug`、`assembleDebugAndroidTest` | 成功；最终 App 与测试 APK 已安装      | [最终 Gradle 日志](android-evidence/logs/gradle-final.txt)                                       |
| `assembleRelease`                           | R8 压缩及未签名 release APK 生成成功  | 同上                                                                                             |
| `testDebugUnitTest`                         | 24 tests，0 failures，0 errors        | [结构化结果](android-evidence/results.json)                                                      |
| `testReleaseUnitTest`                       | 同一组 24 tests，0 failures，0 errors | 同上；两变体共 48 次执行，不是 48 个独立用例                                                     |
| `lintDebug` / `lintRelease`                 | 各 0 errors、26 warnings              | [debug](android-evidence/logs/lint-debug.txt)、[release](android-evidence/logs/lint-release.txt) |
| `git diff --check -- mobile/android`        | 通过                                  | 无空白错误                                                                                       |

26 项 lint 警告为版本升级建议 13 项、复数资源建议 1 项、未使用资源 7 项、KTX 风格建议 5 项。未把警告描述成“零问题”。新增 JVM 用例证实：Cookie 仅允许尝试恢复，收到服务端 401 仍抛出 `ApiException(401)`。

## 原生 UI 与真实服务结果

下列耗时来自 JUnit 日志，包含为遵守真实认证限流而安排的等待，不能作为性能指标。测试不是 Mock UI；除 A04 的专用通知源由 API 创建、A10 的撤销故障由 API 注入外，业务操作均经原生界面执行，并用真实 API 检查持久化结果。

| 编号 | 场景与实际断言                                                                                                                                                                                                                                    | 结果 / JUnit 秒数 | 日志                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------ |
| A01  | 六角色登录、本人资料邮箱、角色匹配、退出；employee 无人员导航/录工时入口。本人批准工资只有 1 条，UI 应发 3456.78、扣款 123.45、净额 3333.33、已付 1111.11、待付 2222.22 与服务端一致。切 B 公司显示空工资且无 A 公司金额；Activity 重建仍选择 B。 | PASS / 87.378     | [A01](android-evidence/logs/A01.txt) |
| A02  | 工头选择日期/员工/工地，08:00–17:00、休息 60 分钟、正常 480 分钟保存 draft；提交 submitted；HR 填原因退回 rejected；工头编辑重存 draft、重提；HR 批准 approved；员工可见本人记录且没有编辑/批准按钮。                                             | PASS / 88.547     | [A02](android-evidence/logs/A02.txt) |
| A03  | 员工使用原生日期选择器和原因提交请假；撤回后 API 为 cancelled；第二张单由独立 HR 经界面批准，员工重新登录后能看到，API 为 approved。                                                                                                              | PASS / 49.245     | [A03](android-evidence/logs/A03.txt) |
| A04  | 专用 pending 请假产生主管站内通知；UI 标读后 readAt 非空、未读数减 1，而请假仍 pending。通知入口重新进入请假列表，主管 UI 填原因驳回；员工收到结果通知、打开本人申请，无批准按钮，API 为 rejected。                                               | PASS / 46.998     | [A04](android-evidence/logs/A04.txt) |
| A05  | 登记相机界面→实际系统拒绝按钮→无拍摄入口；授予权限后前摄预览 STREAMING 才启用拍摄；拍照预览、未勾同意时提交禁用、重拍、返回。虚拟画面没有提交。                                                                                                   | PASS / 20.321     | [A05](android-evidence/logs/A05.txt) |
| A06  | 连接 127.0.0.1:1 不可达服务，显示友好错误；关闭错误后登录按钮可用，改为本地真实服务后能登录并退出。                                                                                                                                               | PASS / 19.816     | [A06](android-evidence/logs/A06.txt) |
| A07  | 会话准备：真实登录，选择 B 公司；检查持久化 preference 值不含明文密码、服务地址或 `session_token`。                                                                                                                                               | PASS / 16.934     | [A07](android-evidence/logs/A07.txt) |
| A08  | `am force-stop` 后以新 instrumentation 进程启动；无需再输入密码即可恢复 B 公司与本人资料，API 身份正确；然后主动退出。                                                                                                                            | PASS / 5.128      | [A08](android-evidence/logs/A08.txt) |
| A09  | 主动退出后再次 `am force-stop` 和新进程启动；停留登录页、无主页导航、**没有错误弹窗**。                                                                                                                                                           | PASS / 3.279      | [A09](android-evidence/logs/A09.txt) |
| A10  | 失效准备：真实登录后，用临时 Cookie 副本在服务端注销，故意保留 App 原 Cookie；确认本地仍有 Cookie，模拟服务端失效。                                                                                                                               | PASS / 16.085     | [A10](android-evidence/logs/A10.txt) |
| A11  | A10 后杀进程重启，正确显示 session_expired；确认后留在登录页，清除本地 Cookie，没有主页导航。                                                                                                                                                     | PASS / 3.761      | [A11](android-evidence/logs/A11.txt) |
| A12  | `en-US` 原生员工登录、本人考勤列表、资料、角色、退出回归；没有工头录入和人员入口。                                                                                                                                                                | PASS / 6.189      | [A12](android-evidence/logs/A12.txt) |

逐次结果、精确时间、截图清单与最终 APK 哈希见 [results.json](android-evidence/results.json)。会话测试每步均是单独进程；A08/A09/A11 没有清除 App 数据，避免把清空数据误当作会话恢复测试。

## 截图证据

- [本人批准工资金额](android-evidence/screenshots/A01-qa-employee-payroll-authoritative.png)、[切换公司后的空工资](android-evidence/screenshots/A01-qa-company-b-empty-payroll.png)
- [工时退回](android-evidence/screenshots/A02-qa-time-returned.png)、[员工看到已批准工时](android-evidence/screenshots/A02-qa-employee-approved-time.png)
- [HR 请假批准](android-evidence/screenshots/A03-smoke-leave-approved-hr.png)、[通知标读但没有审批](android-evidence/screenshots/A04-qa-inbox-read-without-approval.png)、[员工从通知打开原申请](android-evidence/screenshots/A04-qa-employee-notification-source.png)
- [相机拒绝后界面](android-evidence/screenshots/A05-smoke-camera-denied.png)、[生成色块的拍照预览及同意门槛](android-evidence/screenshots/A05-smoke-camera-photo.png)
- [不可达服务错误](android-evidence/screenshots/A06-qa-unreachable-service.png)、[恢复连接后工作台](android-evidence/screenshots/A06-qa-service-recovered-home.png)
- [主动退出重启的修复前误报](android-evidence/screenshots/logout-before-fix.png)、[修复后直接登录页](android-evidence/screenshots/A09-qa-signed-out-after-process-restart.png)、[服务端实际撤销后仍正确报失效](android-evidence/screenshots/A11-qa-server-revoked-session-error.png)

## 发现与处理

1. **已修复：主动退出重启误报失效。** `WorkPassViewModel` 启动时通过 `WorkPassApi.hasStoredCookies()` 判断是否有恢复线索；没有 Cookie 不发恢复请求。没有改变权限、Cookie 加密或 401 清理。A09、A11 和新增 JVM 用例回归通过。
2. **测试工具问题已修复。** 初次 adb 参数含空格时远端被拆分，且 locale 命令缺少显式 user；runner 改为逐参数引用并使用 `--user 0`，未修改 App 业务。
3. **预期认证保护。** 多角色快速切换触发 better-auth 3 次/10 秒限流，UI 正确显示 429 消息。测试按 11 秒节奏重跑成功，没有调高服务限流。早期未通过的尝试保留在 JSON；没有以 adb 的进程退出码替代 JUnit `OK (1 test)`。

## 复现

可复用工具：[本地验收说明](../../mobile/android/qa/README.md)、[API 建立隔离 fixture](../../mobile/android/qa/seed-local.mjs)、[Windows 原生 UI runner](../../mobile/android/qa/run-local.ps1)。需要仓库本地服务可用；fixture 的私密状态文件不会进 Git。runner 的 `-KeepData` 表示强停后重启，并不清除 App 数据。

构建命令（在 `mobile/android`）：

```powershell
./gradlew.bat assembleDebug assembleDebugAndroidTest assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease --no-daemon --console=plain --max-workers=4
```

本机使用的 SDK 为工作区 `work/android-sdk`，Gradle cache 为工作区 `work/gradle-cache`。Windows MSIX 临时目录限制通过仅当前进程设置 `JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=<工作区>/work/java-tmp` 处理，未改全局环境。

## 产物与边界

- 最终开发 APK：工作区 `outputs/WorkPassHub-Android-debug.apk`，15,261,504 bytes，SHA256 `de45209cefeca27c740e0c3134c14256e3d410badc3639f4d75c09e4c315824c`。
- release 未签名 APK：`mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk`，2,997,391 bytes，SHA256 `7a85771d80072cfe74c8e8125e78ef2f53bc0346a0998f818dbadef672a37639`。只验证编译/压缩，不能作为正式发布包。
- **未验收：** 实体 Android 手机与不同厂商/系统版本、真机前摄质量、真实人员的登记→HR 审核→核验签到/签退完整链路、真人/照片/屏幕攻击准确率和误拒率、正式签名与商店发布、长期并发/弱网/续航性能。本轮没有把模拟器色块上传，不能声称相机 UI 测试证明了身份或活体准确性。
- 离线工时队列、推送、后台定位、报销、假额和自动计薪等未实现模块不计为通过。服务器人脸模型与 API 安全测试由本轮其他报告负责。
