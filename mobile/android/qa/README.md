# 本地 Android 验收

正式15个`run-*.ps1`入口统一使用 [严格仪器结果解析器](instrumentation-result.ps1)。运行 `./mobile/android/qa/test-instrumentation-result.ps1` 可验证17个合成输出场景及15个selector适配；修复后的真实C3只读验证和独立输入归属见 [脚本判定修复验收](../../../docs/ui-polish-2026-10-28/android-harness/README.md)。旧归档脚本与历史日志保持原字节。

最新0.14.1的[实际验收矩阵与归档](../../../docs/ui-polish-2026-10-28/android/README.md)单独记录最终main04与旧候选。冻结的脚本源在该归档runner-inputs目录；复现时放回对应work/ui-polish/android路径并准备本地私有参数。run-live-v3拒绝0 tests、JUnit -3/-4跳过；新流程保留App数据，不清空未知请求日志。请假多语言写入必须串行或各用不同员工/额度账户，不共享余额并行断言。相机测试仅验证权限、预览和本地照片，不上传虚拟图作为身份。

从仓库根目录运行。此工具只连接 `http://127.0.0.1:3108`，创建名称带 `QA Android` 的隔离公司与 `example.test` 样例账号；不删除已有数据，不调用付款渠道，不提交相机画面作为身份。需先启动本地服务、应用数据库迁移、配置精确可信 Origin，并用本项目 SDK/AVD 或自己的 Android 模拟器。

```powershell
node mobile/android/qa/seed-local.mjs
```

原认证保护为注册/登录每 10 秒最多 3 次。若建第 4 个账号返回 429，等待至少 11 秒后重新运行；脚本会读取进度继续。账号、随机密码、Cookie 只写入已 gitignore 的 `work/qa-2026-10-26/android-private-state.json`，不要分享这个文件。请保留状态文件以避免重复新建公司。

在 `mobile/android` 编译，并将 debug App 与测试 APK 安装到 `emulator-5554`：

```powershell
./gradlew.bat assembleDebug assembleDebugAndroidTest assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease --no-daemon --console=plain --max-workers=4
adb -s emulator-5554 install -r app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
```

回到仓库根目录，设置 `ANDROID_SDK_ROOT` 或传 `-AdbPath`。每场景默认只清空测试 App 数据；后端 QA 记录保留。请勿在测试期间另行执行 `uiautomator dump`，它会抢占仪器测试的 UiAutomation 服务。

```powershell
foreach ($case in @('LiveRolesQaTest','LiveTimeQaTest','LiveLeaveSmokeTest','LiveInboxQaTest','LiveCameraSmokeTest','ConnectionErrorSmokeTest')) {
  ./mobile/android/qa/run-local.ps1 -Class $case
}
./mobile/android/qa/run-local.ps1 -Class 'LiveSessionPersistenceQaTest#prepareSession'
./mobile/android/qa/run-local.ps1 -Class 'LiveSessionPersistenceQaTest#restoreAfterProcessRestart' -KeepData
./mobile/android/qa/run-local.ps1 -Class 'LiveSessionPersistenceQaTest#signedOutAfterProcessRestart' -KeepData
./mobile/android/qa/run-local.ps1 -Class 'LiveSessionPersistenceQaTest#prepareServerRevokedSession'
./mobile/android/qa/run-local.ps1 -Class 'LiveSessionPersistenceQaTest#revokedCookieAfterProcessRestartShowsExpiryAndClearsSession' -KeepData
./mobile/android/qa/run-local.ps1 -Class LiveEmployeeSmokeTest -Locale en-US
```

`-KeepData` 会杀掉 App 进程后开启新的 instrumentation，验证真实进程重启而非只重建 Activity。输出在 `work/qa-2026-10-26/android/`，含每次运行的日志、截图与 `results.ndjson`。测试通过必须由严格解析器确认：预期class/method确实开始并以status 0完成，正数执行数与汇总一致，且没有-3/-4跳过、失败或中止；单独出现`OK (1 test)`不能作为通过依据，不能只看 adb 返回码。请假日期按测试时刻选择未来的隔离范围，重跑时需要避开已批准/待审核日期；长期重复验收建议用新状态文件创建新 QA 公司。工时场景会选择本月尚无记录的日期。

release 产物为未签名 APK，只验证编译与压缩，不可直接作为正式发布包。模拟器结果不代表实体手机摄像头、真人识别或防伪验收。

## M3B2a 工资更正

`run-m3b2-local.ps1` 与 `LivePayrollAdjustmentsQaTest` 使用明确的隔离公司案例和私有账号参数，分别记录实际主包/仪器包、案例字节哈希和服务候选。允许的本机服务端口为3208/3218/3228，App内地址保持127.0.0.1:3108以便验证同身份升级。`lose`须由真实上游成功后截断响应的本机代理执行，`recover`在下一进程中使用原加密请求；不要清除App数据。`legacy_recover`对应真实旧0.13未知请求升级，`legacy_receipt`只读核对之后服务候选仍返回同一个旧回执，不再次提交。

这不是自动造数工具，私有fixture及登录参数不随仓库发布；测试只使用合成数据。完整候选边界、37阶段执行、98截图和失败记录见 [M3B2 Android验收](../../../docs/hr-m3b2-2026-10-28/android/README.md)。
