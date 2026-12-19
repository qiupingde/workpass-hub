# M3A 后端人工安全复审（candidate3）

本报告覆盖 mobile_backend 拥有的新增/修改段，不代替 root 提交前统一扫描、全 HR、实际 HTTP/Web/Android 验收。基线 3fef1c7132964fe6d4de23ce8de60de7952388dd。按仓库 `.claude/skills/security-scan/references/checklist.md` 的注入、权限、业务状态、数据泄露与 CSRF 类别复审；没有调用扫描器，也没有提交代码。

结论：当前复审范围未留已确认未修复的 HIGH/MEDIUM 问题。下列已发现的实际问题已修复并保留初始证据：结束日期未知被当持续就业、津贴改名/等价费率拆开舍入、合法跨月非收费日本月被误拒、source批准快照异常退回live金额、旧财务成功回执被可变前置条件阻挡、完整rich来源次日无实际工作片段时采用范围遗漏、C2同日无薪行错误借用人工缺勤说明及跨日组件只取首日说明。最后一项在 C1 构建后发现，C1 仅为前一候选证据，不能冒称完整通过；C2 新增 PA20 验证。

## 原子与安全边界

- 新 API 读写都先认证、取得真实公司membership；写请求要求现有CSRF认证、JSON且≤1MiB。服务层按权限而非角色名称授权，管理金额保持finance/payroll权限，本人必须self.read绑定与当前发布门禁。
- draft/approve/void/reopen/publication/ack全部复用atomic。公司/人员/人月链/完整来源集合、源版本、claims、付款及银行占用按相关操作重验；幂等回执和敏感审计与业务同一次提交，失败无部分行。唯一索引另防0→1竞争。
- source稳定claim键不含政策版本，跨月组共享完整分配fingerprint。C2冻结wholeSourceDates为savedCalculationDates真实计算跨度，而completeActualDates仍仅有工作片段的日期；旧预发行rich claim缺字段时保守保护下一日，不回填旧JSON，不伪造分钟。释放claim及void后才可处理来源。
- 员工仅当前已发布source工资和旧legacy approved；明确void但仍发布的历史可读，不应付及原净额分列。撤回隐藏内容，旧ack仅允许原本人最小receipt恢复，不表示同意金额或已付款。来源按钮另按当前原源权限核验。
- 金额与自动规则均为显式公司配置。服务不将日/分钟权益换算，不推定法定默认，不自动提交银行文件/支付。通用付款冲回不能绕过已有银行批次占用/关联约束。

## 实测与证据边界

- C1 格式后主链真实本地 D1：19/19，`service-d1-candidate1-final.txt`；受影响旧链D1：74/74，`affected-d1-candidate1.txt`。
- 原缺陷隔离复现：`adoption-next-day-probe.ts` + `adoption-next-day-probe-first.txt`。真实修正/计算/批准工时/批准工资后，次日新假可使sourceCurrent true→false；此日志是缺陷证据，不是验收成功。
- C2 PA20：SQLite 1/1及真实本地D1 1/1，`service-sqlite-candidate2-pa20.txt` / `service-d1-candidate2-pa20.txt`。涵盖次日无片段、leave/time拒绝、旧字段缺失兼容、void后释放及正常日班次日不误锁。
- C2 SQLite主链20/20：`service-sqlite-candidate2-final.txt`。C2最终主D1 20/20通过（`service-d1-candidate2-final.txt`）；受影响旧功能D1 80/80通过（`affected-d1-candidate2-final.txt`），不借C1结果替代。
- 容量独立由product_audit负责，1000工时/250合法金额组件及1001/251拒绝的两库实测独立引用其报告。root负责0013迁移、math/政策/审批假额快照/旧mobile与HTML人工审阅，未纳入本报告owned完整覆盖声明。
- 调用量为本机真实workerd binding服务层测量，公开calls、batch和SQL statement数量；不宣称整HTTP/生产CPU/套餐每日额度验证。公共31日仍是每个C3B窗口，内部union不是对外93日功能。

- C3主D1 20/20、PA10定向SQLite 1/1、bank/operations SQLite30/30与真实D130/30通过。银行及财务原231条assert调用token完全相同（仍是30项测试，不倍算）；仅合法月份及隔离D1初始化/清理更改。C2全HR939项933通过6失败属原fixture，保留失败，不宣称C2全通过。
- C3说明修复在同一经济组件内按日期去重排序，不改变金额key/数量/一次舍入；管理原因集合不投影给员工。PA10实际保存批准发布再本人精确lines读取证明，无薪不带医疗理由。

## 剩余限制

1. 保留已批准工资整月保守冻结；精确claims不意味着细粒度解锁。
2. 旧重复legacy工资不自动合并；先显式修复。旧已批义务的付款/冲回不被新链阻断。
3. 自动来源/政策未来变化的历史只读不等于自动重算或追写；审批源变化要重新预览。
4. 本报告只含代码路径、hash及合成测试日志路径，不含真实账号凭证、密码、Cookie、令牌或私有fixture；银行原测试执行源码含明确标注的合成QA账号，非真实账户。
5. root最终扫描/构建/全HR/双端真实证据需独立收束；这里不提前声明交付完成。

## 逐文件审阅

| 文件                                                     | SHA-256                                                            | 审阅重点                                                                                                                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/config/hr/payroll-settlement.ts`                    | `1011e4cb87d377abc82fd0115322b3df2cf1377406474e18f819b94d6de30159` | 客户端白名单；管理与本人投影、冻结金额/当前支付、可空应计与主动ack分开；无数据库依赖。                                                                                             |
| `src/config/db/hr-payroll-settlement-schema.ts`          | `9523de184ce7ced76060495041fcb21acb1fd61c5f0b19d80b561d36f7ba8f36` | 七表外键/状态/日期非NULL CHECK；人月唯一、active claim唯一、当前publication唯一；跨公司关联仍由服务guard验证。                                                                     |
| `src/config/db/hr-operations-schema.ts`                  | `8eb721d4db522c44910773aca1fdfb2126566126ad8b7f99ef85dc98287931fb` | mode与三个nullable关联增量；legacy不伪造计算/发布身份。                                                                                                                            |
| `src/config/db/schema.sqlite.ts`                         | `1f457d2c1e2c036ef0fdc1778557a4d8cff2934dcc10154fbd82d5b5f24fcd2e` | 显式导出新表；不运行主库push；0013迁移由root独立验证。                                                                                                                             |
| `migrations/d1/0013_payroll_settlement.sql`              | `f369c81933fdc8fb9fbdc3605d9ee22960a74f3248daa2b9a657c16703e28ec8` | 26条增量DDL，旧值/JSON不改；新表约束与schema一致，回滚及D1探针由root/Android独立执行。                                                                                             |
| `src/routes/api/hr/payroll-settlement.ts`                | `ccc16b1a6e9a5a1e629c4eb1b7ca132db6280e784d78ebc074542da052c08ad4` | GET认证及company上下文；POST写入认证/CSRF、JSON类型、1MiB、action严格白名单；private no-store，统一脱敏错误。                                                                      |
| `src/modules/hr/payroll-settlement/access.ts`            | `d001b7242d5abc97452c86bd8b09b51c4edf7462533ad559f37b0c4c189f10a9` | finance.read管理与self.read绑定本人分流；新工资需当前published，legacy approved兼容；所有section调用snapshot校验。                                                                 |
| `src/modules/hr/payroll-settlement/approval.ts`          | `05cb258aec986e230f2b6bf9ebf2ed40757408dca14c92449e58d5e9e69e63ff` | creator/beneficiary不得自审；完整源与金额再验，原子claims/预支settled/审批快照/period/receipt/audit，零付款及银行占用守卫。                                                        |
| `src/modules/hr/payroll-settlement/calculation-store.ts` | `74f5b61fa49648c380b6eb5594d5247e179cd7bc28972d79ed96e5655c2424bc` | 不可变计算与分行；每100行一JSON绑定，最大JSON检查；同atomic插入active稳定component claims。                                                                                        |
| `src/modules/hr/payroll-settlement/drafts.ts`            | `950007d0c0d00b4e9fdc56b6cb7c28e036d6b9fc416377578bbb1f3d33d0cd68` | 规范化意图后先原回执；精确人/月/版本，预览源和意图hash；保存全体成功或全体回滚，历史计算不覆盖。                                                                                   |
| `src/modules/hr/payroll-settlement/index.ts`             | `61ffe7f8ab4c5f28ddb151f8308f247bf9c817625ee1cd6365136577e27b421c` | 只分派已定义动作；各handler自行鉴权，无通用任意table写入口。                                                                                                                       |
| `src/modules/hr/payroll-settlement/leave-adoption.ts`    | `4bdcd89fa11f1f1e44e3f5e8e27d528529494be8ff75317f4d30546c38837da8` | 现有批准月份保守锁加完整claim日期；final leave审批读前与写内采用同条件，拒绝不受影响。                                                                                             |
| `src/modules/hr/payroll-settlement/period.ts`            | `30f3d2fa50853fc482190c03c5928565dba8dbf7cde78922d5bd959575c39c2c` | 人/月单链与完整非void集合CAS；旧创建/保存/批准/抵扣/付款/作废入口统一；旧重复已批义务仅精确付款/修复例外。                                                                         |
| `src/modules/hr/payroll-settlement/persistence.ts`       | `3e122485a90bc9abccbd4086bd4c73a0940e53e5357f6203bc6203d19a3f2ada` | actor/company/action/规范payload精确幂等；权限恢复后最小回执，不再执行；ack撤发布后仅本人原回执；permissionGuard+业务+审计同atomic。                                               |
| `src/modules/hr/payroll-settlement/publications.ts`      | `c054c34cf88891c9db68c9c93214bbbe6ecf751f715b9c43c9f824948e422028` | 明确发布、撤回、republish新ID；publication集/状态CAS；ack绑定不可变contentVersion且本人；void不新发布/ack但不自动隐藏旧发布。                                                      |
| `src/modules/hr/payroll-settlement/read-model.ts`        | `c72c8216236b970149ddc6c8c9120fb582d401e2da23846bb94bd98ac3299f36` | 新source已批/曾批snapshot身份/金额失配拒绝，绝不退回live金额；legacy部分兼容；付款能力用payment.write。                                                                            |
| `src/modules/hr/payroll-settlement/read-payrolls.ts`     | `439c39c0924bb1abd8279bb4b2858c9dbfef91890f99f07f783d8dc6b9e20401` | SQL范围COUNT分页；本人发布门禁；返回前scope/row version/COUNT复查；身份与金额冻结、当前支付独立。                                                                                  |
| `src/modules/hr/payroll-settlement/read-sections.ts`     | `b8021f0b8d69d122ea9066b781724d0b6a620c4a5531cf7941844065e1a0a13a` | 原单鉴权后分行/来源/计算/付款/抵扣真分页；员工管理原因/reference为空；source精确canOpen当前权限；银行关联支付不可通用冲回。                                                        |
| `src/modules/hr/payroll-settlement/reads.ts`             | `f394768c60272548c6e4a4cfa827863997a094d30684c68d45682fa04f67b08e` | 管理选人/候选明确finance.read；字面instr搜索UTF8上限；本人无任意人查询；回执单独最小投影。                                                                                         |
| `src/modules/hr/payroll-settlement/shared.ts`            | `95e1307d2eb45fe9bf21c73d5c1cbea84cb31f3e9df4e6a1ef6aa8fce3a851ab` | 输入/日期/金额/页大小有界；参数化SQL；EXCEPT元组+count防同数替换/phantom，boolean按SQLite0/1归一；完整JSON字节上限。                                                               |
| `src/modules/hr/payroll-settlement/source-data.ts`       | `23677d1a50918b05f65fb9992b95e0a06145961584f4fe387f44d0ad60f65481` | 公司/人完整批准工时、就业、按实际日期规则、完整managed收费段、所选confirmed计量及抵扣集合；每个源集同SQL守卫，日期边界clamp。                                                      |
| `src/modules/hr/payroll-settlement/source-money.ts`      | `5a675028e4e1c12da5c33365be884d8723c44202ca84ef5ff5a5ce4ac474839b` | 金额由服务计算；稳定组件不含显示名，经济费率BigInt约分；无薪/缺勤union；说明分别归属并按日期聚合，不泄私有请假原因；ended缺日期、无收入日扣减、缺费率均阻断；不从权益ticks猜分钟。 |
| `src/modules/hr/payroll-settlement/source-quantities.ts` | `e142a183f9a7655f74069c6df1b2ad8f6b92b0d33b7a1436fb6ee633557be089` | 单次有界union采集后恢复各原statement窗口及按日政策；完整source fingerprint复核；前月businessDate跨月片段可解释，不扩大公共31日输入。                                               |
| `src/modules/hr/payroll-settlement/source-time.ts`       | `81bcb1407a7b6f4d785a6d530727916a947c0fa3b550d5149b603207fbe2d30e` | 完整linked rich日验证后全日分桶再实际日分配；businessDate锚定规则；active wholeAllocation fingerprint一致；C2新增wholeSourceDates区分实际工作日期。                                |
| `src/modules/hr/payroll-settlement/sources.ts`           | `da2d52242eb262a9d15ad0488636d4e6d66e3d1054559a7eb27128ac23680a1a` | 全体source/claim冲突阻断，source semantic与原子readset区分；未适用未来规则、批准自身allocation状态不误报语义过期；bounded row总字节。                                              |
| `src/modules/hr/payroll-settlement/validation.ts`        | `bfa220fbe5936adeb021ab0fe3fa267ccb7bb7e979815160cdfe9b60eb75c378` | strict输入，manual类型/金额/数量/日期/重复key/缺勤总数约束；不接受调用者gross/net或claim。                                                                                         |
| `src/modules/hr/payroll-settlement/voids.ts`             | `2ddc6a4af394dbadd170bf8df063436c7873b98a6ed546afb16bcbdbf612cb8c` | 只能未付且无银行占用；释放claim/还原预支/原子reopen；不复制旧已抵扣额、不删除历史publication。                                                                                     |
| `src/modules/hr/operations/payroll-commands.ts`          | `35b426e80d59abc6d63eaec45772cbca1cc9a5db375b4d2a5290cc81f470682f` | 原财务权限保留；原回执先于可变业务来源读取；原正常化payload稳定，source旧写由shared period拒绝。                                                                                   |
| `src/modules/hr/operations/payment-commands.ts`          | `c0a7276bc63e6071c033d9f9e2a08ddeedf9f2296c7672a0cc2c1b5c144c43c8` | payment.write不扩大HR；原回执先恢复；现有原子支付余额与银行绑定保护保留。                                                                                                          |
| `src/modules/hr/operations/time-adoption.ts`             | `c8250b0214d175aa6109bb0ce28600796d7721bb06d34862e047a6f56a7a9a1c` | 读/写同谓词：approved月锁+actual/business/wholeSourceDates；仅旧rich缺字段保守次日；claim释放后解除，普通新日班不多锁。                                                            |
| `src/modules/hr/operations/write.ts`                     | `5053cb54d74205e80abcdce102678462f0ea40277da679ce26525e8c57747a8b` | 通用旧命令回执重验当次membership/role/person；period适配before/after组成原atomic，不拆提交。                                                                                       |
| `src/modules/hr/leave.ts`                                | `3f533b2ec5f38f80f06d8159a99d99e8730fca8cefc574fa5cb88339934ff0f9` | 仅最终approved接入采用锁；旧rejected/cancel路径保留，current原审批权限仍由原服务检查。                                                                                             |
| `src/modules/hr/leave-management/requests.ts`            | `b03155994da8333fd4d55827f0db8bfc0a62bd56c9ef1c9ef41ea6c7698f4eab` | 最终多步审批才采用guard；资金预占转用、任务、状态与采用guard处于同atomic。                                                                                                         |
| `src/modules/hr/leave-entitlements/revocations.ts`       | `a4550966cc504c7f37cffbfad8f8a0504eec9ba5922ca4d9a8e440e8bc8eef91` | 原退款月份锁保留并扩外月完整claim；列表blockers与执行同条件；仍可拒绝撤销，不能返还已采用来源。                                                                                    |
| `src/modules/hr/work-quantities/preview.ts`              | `258daeedd2fd2daa68619134c1487c3eaa2ab41f709a201298e1d3b313876a99` | 从已有guarded source纯装配，默认接口行为不变；不新增读取副作用。                                                                                                                   |
| `src/modules/hr/work-quantities/source-data.ts`          | `aa14b5b9422197dc47173676e9f9c6b438e161cccfd15995aae7e4a6abf17659` | 内部选项仅服务传入；公共period仍31天；union上限93日、三倍集合限额且超限拒绝；全scope/个人日型/来源guard保留；actualSlices只内部返回。                                              |
| `src/modules/hr/work-quantities/statements.ts`           | `6da1e637bb644eec6102b443767983661ef981a7bf27f042d38c8517255aae5b` | 原逐月保护改完整实际/依赖日期集合一次guard，确认/替代/取消不能绕已采用外月来源。                                                                                                   |

## 当前测试源（不是改写历史执行源）

- `tests/hr-payroll-settlement.test.ts`：`2be44ef8d5f19fe75af9cd70f637a89b73b7184ce0fbb19b52992bd224b5d6cc`
- `tests/helpers/hr-work-quantities-fixture.ts`：`0cbf1e755b55dddff6690f4bd0df6e289a75005c33965c55aa7af47d895bf4f6`

- `tests/hr-bank-export.test.ts`：`5778a5681d8ba04fa45afcabb507cdb5c66eaabed3d03727dc3269e71458c5a0`

- `tests/hr-operations.test.ts`：`ae7d93b43e28f51d79a2d59fe667c3b2d03fd35f141aecfe06947873e5802e2d`

共 37 个生产/迁移文件、4 个测试源。机器清单：`backend-security-final-sources.json`。历史日志和对应执行源码hash保留各自时间边界。
