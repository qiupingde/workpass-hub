# M3B2a Android 0.14 验收

本批交付原生 Kotlin 工资更正的读取、已阅与恢复，版本 **0.14.0 / code15**。主包固定为 Android `candidate04`；基线为 `39858ca03480ae9c22618f618a4bbc94e9f4acb2`。本报告只覆盖 M3B2a，不能替代全部 HR、M3B2 后续范围或全 App 视觉验收。

## 功能与边界

- 工资单独立进入工资更正列表，按入账月筛选、真实服务端分页；员工只见本人已发布记录。增加、减少、零差额分别展示方向与非负金额。
- 单笔更正冻结差额与原工资及更正的当前结算分开。例：本次保存增加 SGD200，后续更正后当前仅待付 SGD100。结算不可披露时各金融字段和版本全为 null，界面只显示通用“不可用”。
- 明确实际覆盖日期、冻结原单时区、入账月、计划付款日；按生效日期展开精确分数、费率与舍入依据。分段读取携带当前 calculationId，不能拼接不同计算版本。
- 原工资入口重新授权，原单隐藏时不暴露其 ID 或假链接；财务可读原补付记录与当前剩余，工资、实际退款及其冲回只读，手机没有管理写入入口。
- 主动已阅绑定独立发布 ID、版本与完整内容版本；文案明确不代表收款、同意退款或抵扣。新更正请求使用独立 Keystore 加密日志，旧工资日志、原载荷和回执保持兼容；未知结果不会换键或改载荷。
- 原工资 API 明确 opt-in `settlementRepresentation=adjustments_v3`，新更正 API 为 `payroll_adjustments_v3`。旧 0.13 对受影响记录收到升级门禁；其既有成功已阅仍可恢复。

契约见 [HR-M3B2-CONTRACT](../../HR-M3B2-CONTRACT.md)。数字与各次执行明细见 [results.json](results.json) 和 [native/ui-attempts.ndjson](native/ui-attempts.ndjson)。

## 安装包与输入

| 产物 | SHA-256 |
| --- | --- |
| 最终 debug 主包 candidate04 | `a0bd67f10bc3fb93cf450e47b39a6c45de68c1688eae21f1570734d87c296814` |
| 编译通过的 release unsigned 包 | `4e9f75e4c018e4bbfe2fe825eca3691e17742ec9cc443301772e01dffb7ee48a` |
| 最后仪器包 native03 | `4f518404044c55d0d8f8c1c0ccc75aedfeedd569e66d59c4e0506917a3dd9b29` |
| 前期仪器包（首次完整双语批次） | `f9d45db98e2edc32fbdc4ec5c94a7f0e75dcddbe5895de77dcbc90b927687651` |
| native02（补充窄屏日期/费率截图） | `a2602832a3070b7f90f8012a27207a7b9e537eade357d38f62873c64971227ee` |
| 真实旧 0.13 主包 | `81f51b4ade9d5941f7792399db2cb397eca4d41f1a734b5a857e9652da2795b5` |

主包源文件在实际联调期间没有变化；native02/native03 只增加测试截图与后续服务的原回执只读核对。输入清单分别为 [110 个运行输入](compiled-inputs.json)、[27 个 JVM 输入](jvm-inputs.json)、[35 个最终仪器输入](instrumentation-inputs.json)。各旧测试包使用自己的冻结清单，不能套用最终仪器包哈希。构建报告、源码变化前副本、lint 和实际日志位于 [builds](builds)。

## 已执行验证

| 层次 | 实际结果 |
| --- | --- |
| 最终主包 JVM | 340 个不同用例，debug、release 各执行一次；各 0 失败、0 错误。不是 680 个不同用例。 |
| 构建与 lint | debug/release/仪器包构建成功；lint debug 0 错误35警告，release 0 错误36警告。native02/native03 测试包单独重建与 debug lint 通过。 |
| 最终主包真实 Keystore | 新更正与旧工资日志共 8 个测试通过。早期主包上的同类重复测试单独保留，不叠加为新用例。 |
| 服务 C1 / 3208 | 5 个中文前期阶段通过，14 张截图。没有把这些归为 C2/C3。 |
| 服务 C2 / 3218 | 9 方法×中英=18 阶段全部通过；另补窄屏证据2阶段、真实旧包丢响应1阶段、同数据升级恢复1阶段、旧包中英门禁2阶段，共24阶段。 |
| 最终服务 C3 / 3228 | 中英读取、分页及原工资 V3、财务当前余额、原成功回执再次读取，4方法×2语言=8阶段通过。此为敏感读取修复后的针对复验，不是重跑 C2 全矩阵。 |

合计 **37 个实际原生阶段通过，98 张实际截图，原生阶段失败0**。环境为 Android36 x86_64 模拟器；窄屏测试为320dp、字体1.3，结束后恢复原显示设置。记录见 [device.txt](native/device.txt)。服务 C1/C2/C3 是服务构建名称，与 Android candidate01/03/04 主包编号不同；所有新客户端业务阶段均使用 candidate04 主包，旧版阶段另有明确旧包哈希。

C2 的9种方法覆盖正/负/零差额、不可用金融数据、真实22条第二页、独立原工资权限、窄屏分段费率、明确已阅、真实 TCP 中断、成员暂停/恢复、服务端成功响应被截断后的进程重启恢复，以及财务只读退款/冲回/应付款。

## 回执、数据与可视证据

数据来自同一隔离合成公司的真实 HTTP 命令与独立批准，不直接把结果注入 ViewModel 或 UI。初始33笔更正包含实际22条分页记录；C2另建4笔独立已阅场景，旧版本场景在成功已阅后再批准更正。服务 C2/C3 使用同一数据库并保留原记录。

[HTTP 最终读回](http/readback-c3-final.json)独立核对冻结增加20000分、当前待付10000分，减少10000分对应当前待回收10000分，零差额仍显示当前待付10000分；隐藏结算全数值 null，第二页实际2条，分段费率2组。HTTP 辅助核对与原生执行分开标记。

本机代理先把原请求转发给真实服务，确认上游成功后才截断响应；只记录请求键、载荷和回执 ID 的哈希。中英恢复及旧包升级都逐一匹配这些哈希，英文在恢复前撤回发布后仍隐藏详情。C3只读再次核对同一个旧回执，既不重新提交，也不制造新请求。证明文件在 [native/proofs](native/proofs)，原生与旧包日志在 [native/logs](native/logs)。

- [C3 冻结差额与当前余额](native/screenshots/qa-m3b2-reads-zh-20261028-132936-positive-frozen-effect-and-current-state.png)
- [C3 不可用结算](native/screenshots/qa-m3b2-reads-zh-20261028-132936-generic-unavailable-without-hidden-metadata.png)
- [窄屏实际日期](native/screenshots/qa-m3b2-density-zh-20261028-131629-expanded-effective-date-segment-2.png)、[精确费率](native/screenshots/qa-m3b2-density-zh-20261028-131629-expanded-exact-rate-segment-2.png)
- [财务冻结200与当前待付100](native/screenshots/qa-m3b2-management-zh-20261028-133031-finance-current-available-to-pay.png)
- [旧0.13原请求升级恢复](native/screenshots/qa-m3b2-legacy_recover-zh-20261028-132643-original013-ack-recovered-on014-without-envelope-change.png)

## 保留的开发与辅助失败

1. 初次 Kotlin 编译对 nullable 数值使用运算符失败；修正后重新完整构建。早期 Android candidate01、03 的通过记录属于开发候选，最终依据是 candidate04。
2. Android candidate02 仅产生部分输入快照，UTF-8 辅助读取失败后没有构建，也没有 APK 或测试通过声明。
3. 合成数据辅助脚本把旧付款方法写为 bank_transfer、把实际退款日期写在未来，服务分别正确拒绝400。原失败请求保留，使用新的更正后请求键继续；没有把未知结果改载荷重试。
4. 撤权编排的预检未携带 workspace 的 V2/V3 opt-in，正确返回409，原生测试尚未启动、成员尚未暂停。补齐辅助查询后中英真实撤权均通过。
5. 初次辅助 HTTP 报告把 Buffer JSON 哈希标成文件哈希；该字段已标注作废，最终 C1/C2/C3读回及原生 Get-FileHash 记录使用正确文件字节哈希。

原始失败输出和说明在 [history](history)；candidate02 的 NOT-BUILT 说明和各候选报告一并保留。没有删除失败、改写旧候选记录或把模拟响应计为真实 UI 证据。

## 限制与复现

本批是本地真实服务＋合成人员数据＋模拟器验收。未测试实体手机、真实相机/人脸/GPS链路、生产银行转账、真实工资发放、应用商店签名发布和全 App 性能/视觉。财务管理操作仍在桌面端；跨原单、数量/来源纠错、已批准更正取消等后续范围按主契约推进。release 仅编译为 unsigned；交付安装包仍是 debug 开发签名。

原生测试位于 `mobile/android/app/src/androidTest`；[运行脚本](../../../mobile/android/qa/run-m3b2-local.ps1)仅接受明确本机候选端口和隔离案例文件。实际分候选脚本快照见 [runner-inputs](runner-inputs)。Cookie、密码、私有 fixture 和原请求键均未归档。C3原回执只读测试使用的合成键只在测试 APK 写入的目标 App 私有 QA 文件中保存，正式主包没有该逻辑；公开证明只含哈希。公开文件经过精确私密值扫描，结果见 `privacy-scan.json`，文件清单见 `evidence-manifest.json`。
