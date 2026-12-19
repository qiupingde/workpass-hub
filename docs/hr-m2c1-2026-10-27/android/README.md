# M2-C1 Android 0.5.0 验收

2026-10-27，原生 Kotlin / Jetpack Compose，versionCode 6。测试使用本任务的 Android 36 x86_64 `WorkPassTest` 模拟器及真实本机 `build-acceptance` 服务；不是实体手机验收。全部人员、公司、工地和冲突为独立合成资料，没有真实员工或金融数据。

本轮实现公司、工地、日期固定的服务端批次、跨页选择、统一模板与逐人覆盖、服务端持久草稿、整批预览、最多 10 个固定槽位的原子执行单元、独立保存和提交、未知结果恢复、精确原单查看与刷新。没有批量批准入口；最终 51 张工时单为 submitted，不是 approved 或已发薪。

## 实际结果

| 层次             | 结果与范围                                                                                     | 证据                                            |
| ---------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 构建             | debug、release unsigned 编译通过                                                               | `logs/final-build-test-lint-2.txt`              |
| JVM              | 既有 83 + 本批新增 17 = 100 个不同用例，在 debug/release 共执行 200 次，0 失败、0 跳过         | `jvm-cases.json`、`jvm/`                        |
| Lint             | 两变体均 0 errors / 29 warnings，本批没有新增 warning                                          | `lint-findings.json`、`logs/lint-results-*.xml` |
| Android 系统组件 | 3 项真实 Keystore / AtomicFile 仪器用例最终通过                                                | `logs/journal-instrument-final.txt`             |
| 真实业务 UI      | 共 11 次阶段尝试，7 次通过、4 次失败；中文链路分段完成并最终回读，英文修复布局后完整恢复链通过 | `ui-attempts.json`、`ui-cases.json`             |
| 证据             | 37 张 PNG，包含英文布局失败现场；中英文两组 3 项恢复哈希全部一致                               | `screenshots/`、`recovery-proof.json`           |

Lint 29 项为既有：AGP 版本 1、依赖更新 11、更新版本提示 4、复数资源候选 1、未用资源 6、KTX 建议 6。本批没有调整依赖版本，未通过删检查降低计数。

## 真实服务链路

中文日期 2026-10-27：第一页 20 人、第二页 6 人，使用全匹配选择，跨页取消与重选后固定 26 人；创建批次后排除 1 人。英文日期 2026-10-28：跨两页逐个选择 26 人。两批在同一个独立 Android QA 公司，不修改 Web QA 公司。

两轮通过界面保存统一模板 09:00–18:00、休息 60 分钟、正常 480 分钟、加班 0 分钟。人员 A 覆盖为正常 420、加班 60；人员 B 覆盖为休息 90、正常 450。再次修改统一模板备注，覆盖值保持；真实强停重开后从服务端恢复这些输入，此时尚未生成工时单。

服务端整批预览完成后，第一单元实际提交 `unit.save`。本机透明代理转发原请求及认证，等真实服务端返回 committed 10 张目标单，再截断手机收到的响应。App 显示结果未知并保存加密原请求，没有显示成功。再次强停重开、恢复直连后，界面查询真实 receipt，原幂等键 SHA256、原请求体 SHA256、10 项目标 ID/版本 SHA256 全部与代理观察一致。不是 MockWebServer 或伪造成功响应。`recovery-proof.json` 保存一致性检查，代理日志仅有哈希、合成 ID、计数和状态，不含 Cookie 或原请求体。

第二单元保存前，测试程序经正常 API 为该单元一人建立明确标记的迟到冲突。界面保存得到 blocked：该单元 10 项 target 全为空，第一单元 10 个 ID 不变。测试程序经正常 API 作废这张隔离冲突单，界面重新预览再生成剩余单元，中文累计 25 个 draft、英文 26 个 draft。冲突的建立和作废是 **API 测试准备**，并非声称通过本轮批次界面操作。

随后通过批次中的精确原单入口打开已保存工时、使用既有原生工时表单修改备注。批次保存的旧目标版本提交被 blocked，所有目标仍为 draft；明确刷新目标版本、重新预览后，三个单元分别提交。中文 25、英文 26 项均 submitted，第一单元 ID 没有改变。中文已生成单元内的原排除槽位 `canEdit/canExclude` 均为 false。HR 能重开服务端批次；员工无批量入口，返回工时行均属于当前绑定本人。

中文最终使用修正后的 APK 再次只读核对 completed / 25 submitted。英文完整恢复与提交使用修正后的 APK。公司切换/在途取消、其他账号不能恢复旧请求、401 清会话保留原请求、403 隐藏敏感视图、无回执时原载荷重试等边界由 JVM/真实 Keystore 用例验证；本轮未把这些模拟 HTTP 用例宣称为生产撤权实操。

## 保留的失败与修复

| 尝试                             | 原因及处理                                                                                                       | 数据影响                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 首轮 JVM 6 个控制器用例失败      | MockWebServer 生成的主机名未满足既有 debug HTTP 地址限制；改测试地址为明确 127.0.0.1，未放宽 App 安全规则        | 无真实业务写入                                             |
| 首轮 AndroidTest 编译失败        | 测试代码直接访问 nullable membership；增加显式非空断言后编译通过                                                 | 未运行业务                                                 |
| 首次 Keystore 仪器类未找到       | 前述编译失败后安装的是旧测试 APK；重新构建安装，随后 3/3 通过并最终复验                                          | 无业务写入                                                 |
| 中文 resume 失败                 | 已完成回执恢复及 25 张 draft；原单编辑后的 LazyColumn 返回按钮尚未组成，测试不能直接按文字点击；改为真实滚动定位 | 保留原批，resume-tail 从同批继续通过，不重新生成旧 ID      |
| 英文 lose-response 连续 3 次失败 | 长按钮位于嵌套横向滚动行，目标被裁剪；加入 ScrollTo 仍会把竖向列表滚回顶部。截图确认后改为纵向操作组             | 三次都未发出 unit.save；代理只有 ready，修复后同批继续通过 |
| 首轮安全扫描异常                 | Windows Python 使用 GBK 解码 UTF-8 diff；仅为该进程启用 UTF-8 重跑                                               | 不把异常运行计作扫描通过                                   |

原始阶段日志全部保留于 `logs/`。公开日志只替换本地绝对路径，原始文件 SHA256 记录于 `log-provenance.json`，没有删改失败结论。UI 阶段计数不等于独立测试方法数，也不按截图数量推断通过。

## 复现

先安装 JDK 17/21、项目所需 Android SDK，填写 gitignored `mobile/android/local.properties`。在仓库根目录执行：

```powershell
.\mobile\android\gradlew.bat -p mobile/android :app:assembleDebug :app:assembleRelease :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease :app:assembleDebugAndroidTest
adb -s emulator-5554 install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 install -r mobile/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s emulator-5554 shell am instrument -w -r -e class com.workpasshub.android.BatchJournalPersistenceTest com.workpasshub.android.debug.test/androidx.test.runner.AndroidJUnitRunner
```

真实 UI 需要新建专用测试公司、26 位已派工人员、工头/HR/绑定员工账号；两个自然日期覆盖有效派工，初始无冲突。不在已有最终批次上重新运行 prepare/resume，也不以生产账号执行。当前测试使用工号登录：私有参数文件填写 `server=http://127.0.0.1:3108`、`batch=true`、`reviewerNumber`、`employeeNumber`、`hrNumber`、`companySearch`、`password`、`companyId`、`companyName`、`siteId`、`batchDate` 和 `selectionMode`（`all_matching` 或 `explicit`），不提交该文件；三个账号须具备所需角色和同一合成测试密码。

```powershell
.\mobile\android\qa\run-c1-local.ps1 -ParamsPath <private-params.json> -AdbPath <adb.exe> -Phase prepare -Locale zh-CN
.\mobile\android\qa\run-c1-local.ps1 -ParamsPath <private-params.json> -AdbPath <adb.exe> -Phase lose-response -Locale zh-CN
.\mobile\android\qa\run-c1-local.ps1 -ParamsPath <private-params.json> -AdbPath <adb.exe> -Phase resume -Locale zh-CN
```

英文使用新的无冲突日期和 `en-US`。脚本仅允许指定 emulator、127.0.0.1:3108，代理只监听 127.0.0.1:3112；`finally` 停止自己创建的代理并恢复 adb reverse。最终确认端口 3112 无监听、`tcp:3108 -> tcp:3108`。不清空 App 数据，不重启后端。

## 产物与限制

交付 `WorkPassHub-Android-0.5.0-debug.apk`，SHA256：

`4db040d1a423c1ae2ac37a2d8b3d4249d304264292c547c4626fe51e2beba968`

复制产物与构建目录 debug APK 哈希一致。release unsigned 只证明构建通过，不能直接发布。大小、release 哈希和配对环境见 `apk.json`；源码和公开证据校验见 `source-manifest.json`、`manifest.json`。旧 0.4.0 产物与验收归档保持不变。

未验收：实体设备、弱网运营商环境、商店签名发布、大规模 1000 人真实 UI。106 人三页预览是本批 JVM 模拟 HTTP 测试；真实手机 UI 为 26 人，服务端大批量及事务测试由后端报告单独说明。未知请求恢复只重放已在线发出的原请求，不是离线批量审批；批次不产生自动批准、发薪或会计结果。
