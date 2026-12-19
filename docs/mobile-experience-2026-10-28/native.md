# Android 公司工号登录与阅读体验：原生联调记录

本轮在 `emulator-5554`（Android API 36）共执行 **8 次 instrumentation：6 次通过、2 次失败**。两个失败都保留原始结果和脱敏日志，未覆盖成通过；对应问题处理后有真实复测。所有场景使用实际 Kotlin 界面与本地 HTTP 服务，未注入登录态、公司数据或工资数据。

最终通过场景连接后端 `3298`。主应用始终为 **v0.15.0 / versionCode 17 的 r6 APK**；测试 APK 因诊断与增加测试场景从 r6 演进为 r7、r9。最终首次改密、加入其他公司、小屏测试均使用 r9。常规尺寸的登录/主题与工资/请假测试使用 r7，通过后没有将它们标记为 r9 的执行结果。

## 执行矩阵

常规尺寸为 1080×2400 px、420 dpi、字体 1.0，约 411dp 宽；小屏为 840×1890 px、420 dpi、字体 1.3，即 320dp 宽。所有测试均使用应用语言 `zh-CN`。

| 尝试 | 场景 | 测试 APK | 服务 | 尺寸 | 结果 |
|---|---|---|---|---|---|
| [192244-182](native/attempt01/result.json) | 搜公司、工号登录、主题、退出记忆 | r6 | 3268 | 常规 | **失败**：测试环境缺少原生 Origin 信任配置，退出等待超时 |
| [193722-527](native/attempt02/result.json) | 搜公司、工号登录、主题、退出记忆 | r7 | 3298 | 常规 | **通过** |
| [193834-928](native/attempt03/result.json) | 首次改密与取消后清空密码 | r7 | 3298 | 常规 | **失败**：测试等待条件未等待 busy 结束，过早断言仍需改密 |
| [193958-842](native/attempt04/result.json) | 工资、假期余额浅/深主题与展开 | r7 | 3298 | 常规 | **通过** |
| [194614-438](native/attempt05/result.json) | 新独立员工的完整首次改密流程 | r9 | 3298 | 常规 | **通过** |
| [194648-900](native/attempt06/result.json) | 加入其他公司：取消、确认退出、重新搜索登录 | r9 | 3298 | 常规 | **通过** |
| [194727-260](native/attempt07/result.json) | 搜公司、工号登录、主题、退出记忆 | r9 | 3298 | 320dp / 1.3 | **通过** |
| [194758-165](native/attempt08/result.json) | 工资、假期余额浅/深主题与展开 | r9 | 3298 | 320dp / 1.3 | **通过** |

汇总数据见 [summary.json](native/summary.json)，文件摘要见 [manifest.json](native/manifest.json)。目录共保留 **75 张真实设备截图**，包括失败执行中已得到的截图；不能把失败运行中已完成的部分步骤算成整项通过。

为兼容 Windows 路径长度限制，公开归档使用 `attempt01` 至 `attempt08`，截图文件去掉重复的时间戳前缀，步骤报告命名为 `steps.json`。`manifest.json` 的 `sourcePath` 与 `originalArchivePath` 分别记录原始来源及缩名前的归档路径，`path` 是当前相对路径。所有原始证据字节与 SHA-256 保持不变；汇总仅更新链接，更新前的原始字节另存为 [summary-original.json](native/source/summary-original.json)。本归档最长完整路径为 175 字符，低于 245。

## 实际验证内容

- **公司和员工登录**：通过公司代码/名称搜索真实公司，选中后只显示工号与密码输入。对可编辑控件断言不存在邮箱和服务器地址字段，不会误把个人资料里的邮箱当成登录入口。
- **公司记忆**：普通退出保留选中公司的名称与 ID，清理活动工作区会话；重新创建 Activity 后保留公司与主题。再次登录不要求重新搜索。
- **公司账号管理**：实际打开“我的→公司与账号”，进入“加入其他公司”确认。取消保留当前工作区；确认执行服务端退出，随后工作区、选中公司及会话公司键均为空，显示公司搜索。再搜索同一已授权公司并用其工号登录成功。此场景验证退出与重新选择，不声称仅凭搜索即可加入陌生公司或取得权限。
- **首次改密**：初始密码登录后，工作区仍不可进入；填写一组未提交的新密码/确认密码后退出，再用初始密码登录，断言两个字段均为空。随后真实提交改密、退出、用新密码重新登录成功。
- **外观**：真实点击浅色、深色、跟随系统三个选项，断言选中状态、持久化值和系统栏图标明暗一致，截图记录首页与个人页。系统跟随测试基于本次设备当前系统主题；更广的系统模式与 API 26 验证见主交付中的主题构建报告。
- **工资和假期**：选择实际工资月份，打开有权限的工资单，检查摘要并展开记录/覆盖信息；打开假期余额并展开额度构成。浅色和深色分别执行；小屏大字体再执行一次。
- **视觉人工复核**：检查了常规深色工资摘要/假期展开、小屏登录/首页/工资摘要/工资展开/假期展开，以及加入公司确认框。关键文字正常换行；小屏标签和数值转纵排。长页面通过滚动访问，截图边缘显示下一部分不代表内容消失。

## 两次失败如何处理

第一次失败的服务 `3268` 未包含应用内默认 `http://127.0.0.1:3108` 的受信任 Origin；登录成功后服务端拒绝退出。最终服务 `3298` 配置精确允许应用入口和服务入口，后端额外验证了带该 Origin 的登录、会话、退出及未知 Origin 拒绝，再执行原生完整流程通过。主应用没有为此绕过退出错误。

第二次失败发生在测试 `waitForWorkspace`：它看到旧的 `passwordChangeRequired` 状态就返回，没有同时等待请求完成。后端只读核验原员工的 `requiresPasswordChange=0`，证实该次改密已经提交成功；因此没有重置或重用原员工的初始密码。通过 HR 业务服务新发放一位独立合成员工，修正测试等待 `loading/busy=false` 后，用新账号完整复测通过。r8 只完成测试包编译，未用于设备执行；新增“加入其他公司”测试后的 r9 才用于后续执行。

## 候选包与证据完整性

| 文件 | SHA-256 |
|---|---|
| 主应用 `app-debug-r6.apk` | `9fb960eb6d21c7c8c3f2efce0a01707e1654bd4615c51a521fe1c7e3b7aa744e` |
| 测试 `app-debug-androidTest-r6.apk` | `288574209551776404cd38e5f30e93e7d074ada4ad8bf4f94768d64b26efadd7` |
| 测试 `app-debug-androidTest-r7.apk` | `434c5be9aa79b64582a23bbc7de9b4806adaaeb17ce45dacfc9d5807c8618d8b` |
| 测试 `app-debug-androidTest-r9.apk` | `2b9d723b409abc005164985ac15d04749b10de47ce439cd19d64a86bdc407694` |

每次执行前同时核对所选本地包与设备已安装包的 SHA-256。`result.json` 记录两者摘要、执行时间、测试方法、真实服务、显示设置和 runner 摘要。测试解析器拒绝零测试、跳过及错误方法的结果。成功运行包含非敏感的步骤 JSON；失败运行不生成伪造的完成步骤报告。

归档仅包含截图、脱敏 instrumentation 日志、结果、步骤 JSON、执行脚本和测试源码快照。私有账号 fixture、原始私有日志和凭证命令不归档。已对归档全部文本扫描已知 fixture 密码，未发现凭证值。

最终测试源码：[LiveTenantLoginQaTest-r9.kt](native/source/LiveTenantLoginQaTest-r9.kt)。它对应仓库 `mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveTenantLoginQaTest.kt`。执行脚本三版分别保留为 [r1](native/source/run-tenant-native-r1.ps1)、[r2](native/source/run-tenant-native-r2.ps1)、[最终版](native/source/run-tenant-native.ps1)；这是执行来源快照，不能直接在归档位置运行，因为脚本相对路径按原 `work/employee-login` 目录解析。

## 复现与设备恢复

从仓库根目录运行 `work/employee-login/run-tenant-native.ps1`，指定 `-Phase`、主包、测试包、私有 fixture、`-TargetPort 3298`。Phase 与实际方法如下：

| Phase | 方法 |
|---|---|
| `standard` | `liveCompanyEmployeeLoginThemeAndRememberedCompany` |
| `firstPasswordChange` | `firstPasswordChangeThenEmployeeLogin` |
| `densePages` | `liveDensePayrollAndLeaveDisclosures` |
| `joinOtherCompany` | `liveJoinOtherCompanyReturnsToSearch` |

首次安装增加 `-Install`；工资场景增加 `-PayrollId`、`-PayrollMonth`、`-LeavePolicyId`。私有参数从本地 fixture 读取，不在日志中输出。首次改密场景会真实修改测试账号密码，必须使用独立、尚未完成激活的测试员工；本次两个首次员工均已完成改密，不能再拿初始密码重复运行。

测试结束后将 `emulator-5554` 恢复到原 1080×2400、420 dpi、字体 1.0、应用语言 en-US。恢复后的四个值逐项与 [baseline.json](native/device/baseline.json) 比较一致，证据见 [restored.json](native/device/restored.json)。保留 `tcp:3108 → tcp:3298` 转发以使用最终测试服务。未操作其他模拟器，也未清空应用数据来伪造退出或公司记忆结果。

这些原生测试覆盖本轮员工登录与阅读体验；不替代所有角色、跨公司权限、完整请假审批、工资更正、人脸识别或线下真机测试。首页截图中的人脸功能不可用是本测试 fixture 的实际状态，本轮没有将其计为人脸联调成功。
