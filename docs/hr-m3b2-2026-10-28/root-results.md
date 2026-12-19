# M3B2a 根任务验证 / Root verification

日期：2026-10-28；启动基线 `39858ca03480ae9c22618f618a4bbc94e9f4acb2`。本报告只汇总已执行的根任务验证。归档阶段未重跑测试、未部署生产、未复制数据库或凭据。最终 C3 全 HR **1042/1042 通过，0 失败、0 跳过**；范围仍是单原工资费率重估与资金闭环，不能据此签收未采用来源补发、手工差额、多人批次或全部 HR 需求。

## 最终结果 / Final results

| 验证                          | 实际结果与证据                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C3 全 HR                      | [最终日志](root/candidate3/regression/hr-candidate3-final.txt)：1042/1042，0 skip，382200 ms。执行前后 [1131 个生产及测试输入一致](root/candidate3/regression/hr-candidate3-final-inputs-verified.json)，对应 [完整输入哈希](root/candidate3/regression/hr-candidate3-final-inputs-before.json)。                                                                                                                     |
| C3 root 真实 local workerd D1 | [AL01–AL16](root/candidate3/d1/root-d1-candidate3.txt)：16/16，0 skip；覆盖旧付款约束、预支固定、现金退回/冲回、银行预留/结算/重开、并发首次采用、尾部故障回滚及不同原单不抵销。生产输入 996 个、[测试传递依赖 7 个](root/candidate3/d1/root-d1-candidate3-test-imports-verified.json)均前后冻结。是隔离合成数据上的真实 service/DB 执行，不是银行生产验收。                                                          |
| C3 构建及类型                 | [生产构建](root/candidate3/build-candidate3.txt)成功，[996 个输入](root/candidate3/build-candidate3-inputs-verified.json)前后相同。迁移测试修正后另做 [最终 TSC](root/candidate3/regression/tsc-candidate3-final-execution.json)：`--noEmit --incremental false` 明确 exitCode 0，[1131 个输入冻结一致](root/candidate3/regression/tsc-candidate3-final-inputs-verified.json)。零字节诊断日志与明确退出记录一起保留。 |
| 其他非 HR 测试                | [独立日志](root/candidate3/regression/other-candidate3.txt)：61 项中 59 pass、0 fail、2 skip。两项是 Windows 不支持 POSIX owner-only mode bits 的检查；不据此认证 Windows ACL，也不混入 1042 项 HR 的零跳过结论。                                                                                                                                                                                                     |
| 最终迁移                      | [SQLite attempt03](root/migration/sqlite-attempt-03.json)与 [真实 D1 attempt3](root/migration/d1-attempt-3.json)均使用最终 24 语句迁移，保留 128 个旧表及原有列/数据，新增引用为 null，尾部失败整体回滚、重复迁移拒绝、FK/integrity 通过。D1 从 schema-only B1 前驱加合成记录建立，未复制应用业务数据。                                                                                                               |

## 候选归属 / Candidate provenance

三次构建分别保留日志、产物清单、源码清单、输入冻结、D1 日志及数据库复用证明，不把早期结果改标为 C3。

| 候选 | 本地端口 | 构建产物清单 SHA-256                                               | 根 D1                                              |
| ---- | -------- | ------------------------------------------------------------------ | -------------------------------------------------- |
| C1   | 3208     | `fd3f6605fabdcec6e77c09dcfed3f29d74fb62266e321bb2eeb60fcb4038ac0f` | [16/16](root/candidate1/d1/root-d1-candidate1.txt) |
| C2   | 3218     | `3391e196987753a4ffc03d94db6113b7fd37244a7bfa129214b74a66f77f7cf2` | [16/16](root/candidate2/d1/root-d1-candidate2.txt) |
| C3   | 3228     | `4bb42519252fbe5982ada6ddabb8bd148cf68ca283d4fc3ad36367adf1e6ab45` | [16/16](root/candidate3/d1/root-d1-candidate3.txt) |

C1 从已验证的 SQLite attempt03 副本建立本地候选；[C2](root/candidate2/migration-candidate2.json)、[C3](root/candidate3/migration-candidate3.json)继续同一个候选数据库，未重置业务记录或再次迁移。这里的构建清单哈希是产物标识，不能与输入冻结清单哈希混用。最终迁移源码 SHA-256 为 `99365037531888ff0f643423d36d3981602b6edbc2ad534e508fb2ad82f93040`，可核对 [SQL 原字节副本](root/migration/0015_payroll_adjustments.sql.txt)。

## 保留的失败与修复 / Retained failures

- C3 [全 HR 首轮](root/candidate3/regression/hr-candidate3.txt)为 1041/1042，失败在旧迁移链测试未纳入 `0015_payroll_adjustments.sql`，期望无 schema 差异却发现新增表。单项复现 [first](root/candidate3/regression/migration-chain-first.txt)与修正后 [3/3](root/candidate3/regression/migration-chain-fixed.txt)均保留；最终 1042/1042 是修正后的完整重跑，不是删掉失败项。
- C3 [TSC 首次](root/candidate3/regression/tsc-candidate3.txt)误把 `work/m3b2/format-before-final` 保存的 `.ts` 源码证据纳入编译。改存 `.txt` 后第二次无诊断；该空日志不单独证明退出状态。随后最终显式 TSC 提供 exitCode 0 与输入冻结记录。公共源码证明统一保存 `.ts.txt`、`.mjs.txt`、`.py.txt`。
- D1 [迁移 attempt1](root/migration/d1-migration-attempt1.txt)在非法日期拒绝断言出现 `Missing expected rejection`；[attempt2](root/migration/d1-migration-attempt2.txt)有通过记录但显示 `statements:1`，且迁移哈希不同。最终 attempt3 才是上表采用的 **24 语句**版本。三个 SQLite 结果各保留自己的迁移哈希，不把早期成功改写成最终版本验证。
- 较早实现阶段的 [root integration 首轮](root/history/root-integration-first.txt)5 项因测试夹具 pageSize 超限失败，修正后 [5/5](root/history/root-integration-second.txt)；[B1 回归首轮](root/history/b1-regression-first.txt)25/26，WB07 的造损坏步骤触发新增外键，适配后 [26/26](root/history/b1-regression-second.txt)。两类都保留为早期历史，不冒充 C3 冻结结果。既有 bank 回归 SQLite 与 D1 各 19/19 也保留在 `root/history/`。

## HTTP、数学与图像证据 / Separate evidence layers

根任务的真实 HTTP 探针只针对 **C1**：匿名/角色/跨公司权限、Origin/跨站拒绝、输入边界与 `private, no-store`。[attempt1](root/candidate1/http/root-http-boundaries-candidate1.json)记录 12 项期望状态，包括超过 1 MiB 得到 413，随后 [ECONNRESET](root/candidate1/http/root-http-boundaries-candidate1.txt)中断；[attempt2](root/candidate1/http/root-http-boundaries-candidate1-attempt2.json)记录 11 项后也 [连接重置](root/candidate1/http/root-http-boundaries-candidate1-attempt2.txt)。两轮整体 `passed:false` 原样保留。[attempt3](root/candidate1/http/root-http-boundaries-candidate1-attempt3.json)仅跑 body-limit 之后的四项，4/4。合计有 16 个不同检查点的状态证据，**不是一次完整 16/16 稳定通过**；请求体超限附近的传输重置仍是记录中的限制。此探针没有成功业务写入，不代替 Web 代理的真实角色/资金流程或页面操作验收。

[独立 Python oracle](root/oracle/obligation-oracle-result.json)验证单原单守恒模型：20 个定向场景、76 条命令、12256 个穷举转换（5163 接受、7093 拒绝）。它不导入应用、不访问 DB/HTTP/身份/银行，**不计入产品测试数**。第一与第二轮仅修正一个场景显示名；[完整向量哈希一致的复核](root/oracle/obligation-oracle-verification.json)保留。归档包含原脚本、定向输出、首轮与复核结果，不复制 7 MB 完整 vectors；向量大小和 SHA-256 仍在结果中可核对。

根任务 [静态观察](root/observations/root-android-visual-review-candidate2.json)只覆盖 C2 两张中文模拟器详情截图：[冻结增加 SGD200、当前待付 SGD100](root/observations/qa-m3b2-reads-zh-20261028-130940-positive-frozen-effect-and-current-state.png)，以及 [当前结算不可用、无金额回退](root/observations/qa-m3b2-reads-zh-20261028-130940-generic-unavailable-without-hidden-metadata.png)。[设备记录](root/observations/root-emulator-inventory.json)确认 Android 16 / API36 / sdk_gphone64_x86_64 模拟器；这不是实体手机、完整滚动流程或桌面 Web 页面测试。Android 实际运行结果在独立 Android 归档中，根任务不重复计数。

[APK 交付哈希记录](root/delivery/delivery-apk-verification.json)确认 0.14.0 / versionCode15 调试包副本一致，17,506,194 字节，SHA-256 `a0bd67f10bc3fb93cf450e47b39a6c45de68c1688eae21f1570734d87c296814`。此处只归档 manifest，不复制 APK，也不称为生产签名发布。

## 归档完整性 / Archive integrity

[source-integrity.json](root/source-integrity.json)逐文件记录原路径、原 SHA-256、公共副本 SHA-256 和字节数；选中日志及证明原字节一致。归档时再次只读核对 C3 的 996 个生产输入、最终 HR 1131 个输入、root D1 的 7 个测试依赖和最终 TSC 的 1131 个输入，未改变执行结果。[public-manifest.json](root/public-manifest.json)列出全部公共根文件及本报告，清单自身因自引用除外。

[隐私扫描](root/privacy-scan.json)核对私有夹具中密码/cookie/token/email 的实际值及编码形式，并扫描常见密钥形状；两张图只显示合成资料。数据库、私有夹具/凭据、环境文件、APK 和完整 vectors 未复制。该扫描不是一般安全审计；归档脚本亦以 [文本证明](root/proofs/assemble-public.mjs.txt)保存。
