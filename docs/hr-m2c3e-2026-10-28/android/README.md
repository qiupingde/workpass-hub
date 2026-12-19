# C3E Android 0.11.0 验收

原生 Kotlin / Compose，versionCode 12。主包 main03 的 6 个仪器方法分别执行中文、英文，**12/12 完整业务阶段通过**。最终交付 main04 仅改四处中文日期名称，另完成 **2/2 中英文只读复验**；全部 UI 尝试 **15 次，14 通过、1 失败**，不将 main03 的写入、断网、撤权及恢复证据倒归 main04。首轮失败来自固定顶部返回按钮的测试滚动定位，原日志、截图和测试源码均保留。

- [交付 APK 元数据](apk.json)：最终 main04 主包 SHA256 `0783c2f76c6fe3a534b4e42e8a7f08ea288c80df5364682a97c2d25414dce132`，父输出目录 `WorkPassHub-Android-0.11.0-debug.apk`。这是 debug 开发签名包；release 仅验证可编译，产物未签名，不能视为发布包。
- [逐场景断言和证据](ui-cases.json)、[全部尝试](ui-attempts.json)。使用 WorkPassTest Android 36 x86_64 模拟器，不是实体手机验收。
- 服务端全部阶段对应 **candidate1，主机 3158**；应用设置 `127.0.0.1:3108`，通过 `adb reverse tcp:3108 tcp:3158` 连接。本批没有访问旧 3108/3138 服务来冒充 C3E 验收。

## 原生业务验收（main03 完整 12 阶段）

| ID      | 中英文均实际执行的内容                                                                                  | 结果 |
| ------- | ------------------------------------------------------------------------------------------------------- | ---- |
| C3E-A01 | 原日期与跨月适用日分别显示；服务端 22 条历史翻到第 2 页；精确打开旧替代记录，保存事实与当前来源状态分开 | 通过 |
| C3E-A02 | legacy minute managed 政策预览 540 分钟、逐日计入/排除；原生提交并比较保存依据；撤回待审申请            | 通过 |
| C3E-A03 | 关闭专属代理的真实连接；错误后清详情、日历及历史；恢复连接后重新读取同一精确记录                        | 通过 |
| C3E-A04 | 暂停本公司合成员工会员；公假资料和 M1 敏感列表清空；恢复原角色/人员绑定后可读                           | 通过 |
| C3E-A05 | 服务端真实提交成功后代理截断响应；手机显示未知并保留加密原请求及预览指纹                                | 通过 |
| C3E-A06 | force-stop 后重开；查询原回执，原请求键/载荷/目标三项哈希匹配；确认原单后才清 journal                   | 通过 |

main04 只读复验沿用 A01，中文 attempt `20261028-043248`、英文 `20261028-043332` 均通过。已目视[中文“个人适用日”详情](screenshots/qa-c3e-reads-zh-20261028-043248-exact-personal-record.png)及[原日期移转说明](screenshots/qa-c3e-reads-zh-20261028-043248-original-holiday-moved.png)；[逐场景记录](ui-cases.json)将两次复验单独放在 `main04ReadonlyRechecks`。共 38 张原始截图，含首轮失败的 2 张。

双语写入使用四组独立日期。资金 `funding` 为 null/缺省，不伪造 lot，也不向未知请求追加 `fundingFingerprint`。本批真实恢复覆盖“新 managed 预览指纹 + 非 lot 政策”的原信封路径；已有未知重试拒绝、旧载荷不追加字段等分支另由 JVM 测试覆盖，不声称本次手机逐一制造了所有服务端错误。

[最终独立 GET 读回](proofs/final-api-readback.json)确认恰好 4 张单：2 张已撤回、2 张恢复后仍待审，无重复；显式测试余额 10800 分钟，预占 1080，已用 0，可用 9720。测试未把请求批准、工资支付或假额折天作为成功条件。会员最终已恢复 active、版本 5，原绑定保留；两语代理均在 finally 关闭并恢复直接映射。

## 建数与验证分层

1. [HTTP 建数读回](proofs/fixture-readback.json)和[员工权限原始 GET](proofs/fixture-employee-raw-readback.json)：全新合成公司，真实接口配置日历、分钟余额、HR 流程和 25 次个人公假确认，其中主发生项有 22 条替代历史。日期和额度是明确测试配置，不代表法定默认；这些 API 辅助操作不计作原生 UI 点击。
2. [JVM / lint / Keystore 统计](verification.json)：**260 不同 JVM 用例 = 240 原有 + 20 新增**，debug/release 各 260，通过共 520 次，失败/错误/跳过均 0；最终 main04 的 [debug XML](junit-main04/debug/)与 [release XML](junit-main04/release/)保留，旧 main03 的 [debug XML](junit/debug/)与 [release XML](junit/release/)另存。两轮各 520 执行不增加不同用例数。最终 debug/release/test APK 构建成功，测试 APK 输入和字节未变。
3. [最终 main04 lint XML](reports/lint-results-debug-main04.xml)（[main03 原结果](reports/lint-results-debug.xml)保留）：0 error、29 既有 warning，分类为 AGP 版本 1、GradleDependency 11、NewerVersionAvailable 4、PluralsCandidate 1、UnusedResources 6、UseKtx 6。本批没有通过调低规则消除问题。
4. [4 项真实 Keystore 测试](logs/keystore-candidate03.txt)使用 main03 与候选 03 测试 APK；后来的 UI 点击 helper 和四处中文显示文字均不改变 Keystore 代码，未在 main04 重跑这四项。它们不是 HR 接口或实体设备验收。

## 版本与失败记录

- main03 的 **96 个原编译输入**保留在 [compiled-inputs-main03.json](compiled-inputs-main03.json)，[原构建日志](logs/build-validation-03.txt)及 [APK 元数据](apk-main03.json)未改。原主包 SHA `d3bc21af8ebc3080cdef395a021009bac2dbafdb8c8dcbf3b55d81e4020dfcad` 另保留在本机 ignored work；旧 0.10.0 APK、C3D 报告均未改变。
- main04 只将 `HolidayScreen.kt` 四处中文“观察日”替换为“适用日”，英文和所有业务行为未改。[原字节与精确替换证明](wording-only-proof.json)以及[旧源码](executed-qa/HolidayScreen-main03.kt.txt)可核对。main04 的 [96 个构建前输入](compiled-inputs.json)在[最终构建](logs/build-validation-candidate04.txt)后逐个相等；其余 95 个运行输入、17 个 JVM 输入及 29 个仪器输入与 main03/test04 保持一致。最终安装 APK 与测试 APK 的真实设备哈希见[安装核验](proofs/installed-main04-apk-and-upstream.json)。
- 首轮 UI attempt `20261028-041005` 在读取当前详情后，于固定顶部按钮 `performScrollTo` 失败：[日志](logs/ui-reads-zh-CN-20261028-041005.txt)。原测试 APK SHA `e0df53c39782acb032a2c3196c70a0b19067ca8b3207e55931d2dc522974a54c` 保留在本机 ignored work；[原测试源码](executed-qa/LiveHolidayQaTest-before-scroll-fix.kt.txt)和[原输入清单](early-instrumentation-inputs.json)可核对。
- 修复后仅重建测试 APK，SHA `8ff6653b580fd649ba311c822c88f7454762026670c832c5a82519c1c4fbc398`。main03 的 12 个通过阶段和 main04 的 2 个只读复验均使用它；[测试包构建日志](logs/test-build-candidate04.txt)、[29 个最终仪器输入](instrumentation-inputs.json)和[单文件差异证明](proofs/test-candidate04-proof.json)对应。后者是构建后清单，不冒称构建前捕获。
- 更早的编译验证遇到 Windows Java Unix socket 临时目录、Kotlin 局部引用和 Compose StateFlow lint 错误，均已修复；原始失败日志以 `logs/early-` 开头保留，不算成功次数。
- 两个 QA 代理在 main03 全部 12 阶段完成后才做 Prettier 正规化。[格式证明](qa-formatting-proof.json)逐项验证原执行字节与原审查 SHA 一致、原文经当前 Prettier 恰等最终文件、两个版本均可由 `vm.Script` 解析。原执行源以 `.cjs.txt` 保留，未倒填原哈希；代理格式化未触发主包重建，之后 main04 的重建仅由中文术语修正引起。两次 main04 reads 不调用这些代理。

## 重现与边界

在独立测试账号/公司和同版服务下，使用 `mobile/android/qa/run-c3e-local.ps1`，传入 ignored `ParamsPath`、`CasesPath`、ADB 路径、`HostPort=3158`、`ServerCandidate=candidate1`，分别选择 6 个 phase 与 `zh-CN`/`en-US`。凭据不在公开归档；原生测试必须收到 `holidays=true` 与真实建数的 `seeded-by-real-http` 标记。重跑写阶段须准备独立日期，不能把已存在成功单当成新成功。

排班/月历/预测对新增可选日型字段的展示、旧 payload 缺字段不补当前事实、来源冲突不补 false，已实现并由 DTO/JVM 覆盖；本批 12 阶段未逐个原生打开这些既有模块，不扩张为全应用 UI 回归。手机没有公假管理写入口。实体机、OEM 后台行为、生产部署、应用商店签名和真实人员数据均未验收。

[安全复核](security-review.md)、[逐文件清单](security-review-files.json)、[当前源码清单](source-manifest.json)及[公开证据哈希](manifest.json)独立记录；最后暂存扫描由根任务执行。
