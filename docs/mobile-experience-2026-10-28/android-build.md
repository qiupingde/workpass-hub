# Android 构建与主题验证记录 · 2026-10-28

本批最终生产代码对应 **r6、版本 0.15.0（17）**：Debug、Release 各 **349 / 349** 项 JVM 测试通过，均无失败、错误或跳过；两种变体 lint 均为 **0 错误、0 NewApi**。API26 模拟器上另有 **5 项主题原生测试通过**。这证明本批构建和列明的主题行为，不代表全部 HR 功能已经完成验收。

## 最终构建与证据边界

| 证据 | 结果 | 原始记录 |
| --- | --- | --- |
| r6 双变体构建 | Debug / Release / AndroidTest APK 生成成功 | [完整日志](android-build/final-r6/android-all-build-r6.txt)、[结果 JSON](android-build/final-r6/all-result-r6.json) |
| r6 源码输入 | 构建前后各 192 项，路径和 SHA256 均一致 | [构建前](android-build/final-r6/build-inputs-before-r6.json)、[构建后](android-build/final-r6/build-inputs-after-r6.json) |
| Debug JVM | 349 通过，0 失败 / 错误 / 跳过 | [27 份 JUnit XML](android-build/final-r6/junit-debug/) |
| Release JVM | 349 通过，0 失败 / 错误 / 跳过 | [27 份 JUnit XML](android-build/final-r6/junit-release/) |
| Debug lint | 0 错误，48 警告，0 NewApi | [原始 XML](android-build/final-r6/r6-lint-debug.xml) |
| Release lint | 0 错误，51 警告，0 NewApi | [原始 XML](android-build/final-r6/r6-lint-release.xml) |
| r7 仅更新测试 APK | 成功；主 APK 的前后 SHA256 不变 | [日志](android-build/test-refresh-r7/android-test-build-r7.txt)、[结果](android-build/test-refresh-r7/native-build-r7.json) |
| r8 仅更新测试 APK | 成功；主 APK 的前后 SHA256 不变 | [日志](android-build/test-refresh-r8/android-test-build-r8.txt)、[结果](android-build/test-refresh-r8/native-build-r8.json) |
| r9 仅更新测试 APK | 成功；主 APK 的前后 SHA256 不变 | [日志](android-build/test-refresh-r9/android-test-build-r9.txt)、[结果](android-build/test-refresh-r9/native-build-r9.json) |

原始 r6 命令为：

```text
gradlew.bat :app:testDebugUnitTest :app:testReleaseUnitTest :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :app:lintDebug :app:lintRelease
```

构建使用 JDK 21，源码/字节码目标 Java 17；最低 Android 8.0（API26），编译及目标 API36。上述 192 项是保存的 Android 源码、资源与 Gradle 配置清单，并非操作系统、SDK、缓存及全部依赖的可复现构建封装。警告保留在原始 lint 文件中，没有将“无错误”写成“无警告”。

Debug 使用构建时默认开发地址 `http://127.0.0.1:3108`，界面不要求员工填写地址。本批 Release 未配置正式服务地址、未签名，仅验证编译、lint 和 JVM 测试，不作为可直接发布的正式安装包。

## APK 身份

APK 二进制保留在本地 `work/mobile-native-v15/`，不复制到公开文档目录。文件大小按字节记录，SHA256 为完整值。

| 文件 | 字节 | SHA256 |
| --- | ---: | --- |
| app-debug-r6.apk | 20,416,720 | `9fb960eb6d21c7c8c3f2efce0a01707e1654bd4615c51a521fe1c7e3b7aa744e` |
| app-release-unsigned-r6.apk | 5,465,742 | `15bf58c1d6d8b59752afa5800d242d8356a6718b1c432e7beffb8d85422ab9f1` |
| app-debug-androidTest-r6.apk | 1,878,158 | `288574209551776404cd38e5f30e93e7d074ada4ad8bf4f94768d64b26efadd7` |
| app-debug-androidTest-r7.apk | 1,878,158 | `434c5be9aa79b64582a23bbc7de9b4806adaaeb17ce45dacfc9d5807c8618d8b` |
| app-debug-androidTest-r8.apk | 1,878,158 | `7e6f1671994ed65f382180d701dd84e46ad61169e2764170b17140d44e121940` |
| app-debug-androidTest-r9.apk | 1,878,158 | `2b9d723b409abc005164985ac15d04749b10de47ce439cd19d64a86bdc407694` |

r7 增加真实登录测试的失败诊断；r8 修正首次改密测试等待条件，等网络加载结束后再检查工作区状态；r9 新增“加入其他公司”的取消、确认退出及重选公司测试。它们只更新 instrumentation 测试包。最新测试包是 r9；下文主题测试和九张截图实际使用 **r6 主包 + r6 测试包**，没有将后续测试 APK 的编译成功当成原生测试通过。真实服务登录、首次改密和业务页面联调结果由本批其他报告单独记录。

## API26 主题原生测试

环境为 `emulator-5558`、API26、英文界面、1080 × 2220；属于模拟器验证。安装使用 `adb install -r`，没有清空应用数据。主题测试只临时调整外观偏好，并恢复原偏好；不登录员工账号。

| 测试 | 证实的行为 |
| --- | --- |
| `selectedModePersistsWhenTheSettingsStoreIsRecreated` | 三种模式保存后，重新创建偏好存储实例仍可读回 |
| `settingsOfferThreeAccessibleChoicesAndApplyImmediately` | 浅色 / 深色 / 跟随系统可选择，选中语义与调色板立即变化 |
| `followingSystemRespondsToConfigurationAndExplicitChoiceStaysFixed` | 注入不同夜间 Configuration 后，跟随系统响应变化；手动模式覆盖系统设置 |
| `nativeDateAndTimePickersFollowTheSelectedThemeAndKeepActivityContext` | 真正显示日期和时间原生弹窗；浅 / 深背景正确；Context 保留 Activity、applicationContext 与 locale |
| `loginThemeChoicesApplyAndSurviveActivityRecreation` | 真实登录 Activity 的外观入口生效；状态栏图标跟随；Activity 重建后保留选择；System 与实际配置一致 |

原始输出：[设置 4 项](android-build/final-r6/api26/api26-appearance-settings-r6.txt)、[真实登录 Activity 1 项](android-build/final-r6/api26/api26-appearance-login-r6.txt)、[汇总及安装包身份](android-build/final-r6/api26/theme-api26-result-r6.json)。校验器逐项核对 runner 的开始、结束、类名和方法状态，不能仅靠 `OK` 文本把跳过算作通过。

系统模式的双向切换采用测试内的 Configuration 注入，没有全局改变模拟器夜间设置。日期 / 时间弹窗来自使用同一 `WorkPassTheme` 的测试宿主，不是提交业务表单的截图。

九张截图均为未编辑原图，其 SHA256 记录在汇总与 manifest 中：

| 场景 | 浅色 | 深色 | 跟随系统 |
| --- | --- | --- | --- |
| 登录首页 | [原图](android-build/final-r6/api26/screenshots/login-light.png) | [原图](android-build/final-r6/api26/screenshots/login-dark.png) | — |
| 外观三选项 | [原图](android-build/final-r6/api26/screenshots/options-light.png) | [原图](android-build/final-r6/api26/screenshots/options-dark.png) | [原图](android-build/final-r6/api26/screenshots/options-system.png) |
| 日期弹窗 | [原图](android-build/final-r6/api26/screenshots/date-light.png) | [原图](android-build/final-r6/api26/screenshots/date-dark.png) | — |
| 时间弹窗 | [原图](android-build/final-r6/api26/screenshots/time-light.png) | [原图](android-build/final-r6/api26/screenshots/time-dark.png) | — |

## r4 真实进程重启证据的有限复用

r4 在原生界面选择深色后，执行 `am force-stop`，确认进程消失，再启动应用。记录的 PID 为 `15510 → 无进程 → 15642`，新进程仍读取 `theme_mode=dark`，之后通过界面恢复 System。证据是[当时保存的观察记录](android-build/reused-r4/process-restart-proof.json)、[重启后的 UI 树](android-build/reused-r4/persistence-restarted.xml)与[未编辑截图](android-build/reused-r4/persistence-restarted-keyboard-closed.png)，不是额外一项 JUnit 测试；图片沿用原文件名，仍可见系统输入法画面。

复用范围仅为 **ThemeMode.kt 与 ThemePreferences.kt 的持久化逻辑**：r4、r6 输入清单中这两个文件 SHA256 相同，由本目录校验器核对。r6 的 WorkPassTheme 增加了原生弹窗 Context 包装，不能称为全部主题源码未变；该新增部分已由 r6 弹窗原生测试覆盖。r6 重新执行了 Activity 重建测试，未重复执行 force-stop；本报告明确区分两者。

## 候选、失败与修正记录

| 批次 | 当时结果 | 后续处理 |
| --- | --- | --- |
| r1 | [Java 本机 loopback 环境失败](android-build/candidates/failures/android-debug-build.txt) | 使用 `jdk.net.unixdomain.tmpdir` 的进程级配置后恢复构建 |
| r2 | [Payroll Int / String 编译错误](android-build/candidates/failures/android-debug-build-r2.txt) | 将显示版本号转为字符串 |
| r3 | [349 项中 4 项失败](android-build/candidates/failures/android-debug-build-r3.txt)，保留[失败类原始 XML](android-build/candidates/failures/r3-EmployeeLoginContractTest.xml) | MockWebServer 的 HTTP 测试地址改用允许的 127.0.0.1，保留生产 HTTPS 限制 |
| r4 | [Debug 349 项通过](android-build/reused-r4/debug-result-r4.json) | 后续被 r6 替代，仅有限复用上述进程持久化证据 |
| r5 | [任务完成](android-build/candidates/r5/android-all-build-r5.txt)，但构建前后 5 个源码文件变化 | 判为非最终候选；保留[前](android-build/candidates/r5/build-inputs-before-r5.json) / [后](android-build/candidates/r5/build-inputs-after-r5.json)输入清单；全部冻结后执行 r6 |

本目录采用新增归档，未重写旧报告或工作区原始记录。原始失败按必要范围保存，没有复制其全部缓存或重复成功 XML。

## 完整性复核

[final-manifest.json](android-build/final-manifest.json) 记录 r6 最终证据与 r7 / r8 / r9 测试包更新历史；[candidate-manifest.json](android-build/candidate-manifest.json) 记录失败、被替代构建及 r4 有限复用证据。每个复制文件都有来源路径、字节数、来源 SHA256 与归档 SHA256。所有复制文件均字节一致，**未脱敏改写日志**；保留其中的构建机路径和主机名。未复制密码、Cookie、认证存储、私有 fixture 或数据库。

13 份已检查的公开构建、安装和测试原文，以同名 `.txt` 文档归档，**仅转换归档文件扩展名，不修改任何内容**；manifest 的 `source` 仍指向工作区原始 `.log`，原件保持不动，来源与归档 SHA256 相同。原先针对 `.log` 的子目录 Git 白名单已删除，安全扫描器及其规则未修改。`.gitattributes` 继续禁止换行转换，防止归档字节在提交或检出时变化。

[SHA256SUMS.txt](android-build/SHA256SUMS.txt) 覆盖本小节、manifest 和证据文件（不含校验清单自身）。在 PowerShell 中执行：

```powershell
./docs/mobile-experience-2026-10-28/android-build/verify-evidence.ps1
```

这会重新解析归档 XML、runner 输出、输入清单、图片和文件摘要，输出复核结果；不会重新运行 Gradle 或模拟器测试。[本次归档复核结果](android-build/archive-verification.json) 为 PASS。
