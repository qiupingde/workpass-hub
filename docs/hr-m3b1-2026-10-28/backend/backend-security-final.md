# M3B1 后端增量人工审查

审查对象为 `backend-security-source-hashes.json` 中的本代理负责文件；主线程负责的实际范围保护、旧 mobile/HTML 门禁和产品代理负责的计量生命周期另有独立测试与审查。本记录是提交前统一安全扫描的前置，不替代该扫描，不构成生产部署声明。

## 结论与证据边界

截至当前冻结输入，未发现尚未处理的严重或一般可达安全问题。新增服务主链真实本地 workerd D1 `service-d1-second.txt` 为 14/14、零跳过；SQLite 前轮 13/14 的唯一失败是测试尝试绑定已被其他账号占用的人员，服务正确拒绝，改为新未绑定人员后 WB14 定向 1/1 通过。此前失败日志均保留；不把这些分轮组合称为同一次 SQLite 14/14 执行。最终完整 SQLite 和候选构建由主线程统一执行。

新主链覆盖实际发布、员工已阅、同键回执、撤发布、权限撤回和人员重绑定；覆盖同人窗口重叠、同月累计舍入竞争、最终批次中月组件版本变化导致整批回滚；覆盖已批准流水缺失或损坏时拒读/拒逆转，以及预支、真实合成银行批次占用和付款旁路保护。WB13 最终另外以 SQLite 和真实 D1 各 1/1 验证完整 export/download：同人同入账月仍为两条独立指令、金额/字节/哈希/产物重放不变、没有新增付款。银行模板是隔离 QA 合成格式，不声明获得银行认证。

受影响旧服务 D1 56 项已完整执行：55 通过、1 失败、零跳过，184.4 秒；银行 16、operations 14、M3A 20 均通过。唯一失败为 consistency 固定匹配 `/Approved payroll freezes/`，服务实际正确返回 409 和新文案 `Approved payroll protects these employee dates. Resolve payroll before changing time.`。此轮不能称 56/56，主线程随后单独完成修正消息断言后的旧回归 32/32，其日志属于根任务证据，不覆盖本轮失败。执行前后输入清单 `backend-affected-d1-final-inputs-*.json` 验证 1,087 个文件完全一致。主 14 项的执行标签保持独立，不把根任务容量、纯数学 oracle 或 UI 场景加进该测试总数。

## 审查范围与判断

| 文件组                                                                                                             | 人工核对重点与结果                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/hr/payroll-windows.ts`                                                                                     | V2 单独期间模型；旧自然月字段不变义；员工累计披露固定 `current_only`、prior/cumulative 为 null；单单 1 亿分与月组件 31 亿分分开。                                                                                                                                                                        |
| `config/db/hr-payroll-window-schema.ts`、`hr-operations-schema.ts`、`schema.sqlite.ts`、`0014_payroll_windows.sql` | 四表与 nullable 关联增量；真实日期 CHECK 明确排除 SQL NULL；人/月组件和分配版本唯一；一条原分配只能逆转一次；精确整数文本有界，正分母，金额及状态有界。旧期间 CHECK 未重建，旧数据不回填假窗口。租户/人员归属除 FK 外在服务 SQL 再检查。                                                                 |
| `payroll-windows/validation.ts`、`control.ts`                                                                      | 输入严格字段；1–31 日、真实月份与显式规则；定义保存后不可 refresh 改期。同人新旧范围共用月份协调 CAS，原子检查完整重叠集合及当前窗口指针，缺失协调行也受唯一约束保护。付款/预支操作使用既有窗口义务 guard，不再占另一个旧整月期间。                                                                      |
| `payroll-windows/rounding.ts`、`ledger.ts`、`frozen-rounding.ts`                                                   | BigInt 精确累计与有界分数，先累计再分配差额；每次分配保存不可变事实。审批绑定预览时 head 集合、值和版本。逆转验证全份明细/分配、算术、前驱归属、当前尾部精确值，后继存在时禁止释放。读取在脱敏前验证完整冻结结构与算术，缺失分配不回落为零。                                                             |
| `payroll-windows/sources.ts`、`drafts.ts`                                                                          | 完整业务来源与舍入 head 指纹合并；保存、刷新和批准不会静默换用新分配额；原成功回执先恢复。所有来源加载在 atomic 外完成，写回调只拼已准备的 guard 和 SQL；金额、计算版本、窗口指针、审计、回执同批提交。                                                                                                  |
| `payroll-windows/reads.ts`、`compatibility.ts`、`index.ts`                                                         | 精确读取和集合先按现身份/发布规则授权；V1 检查完整授权集合，不用首屏决定兼容，不暴露他人或未发布窗口的存在。V2 descriptor 核对 company/person/window/posting 一致。读回前复核发布可见性和版本；员工只返回本单分配、不返回前驱/head。待采用津贴只来自保存所选单，当前 canOpen 独立鉴权。                  |
| `payroll-settlement/approval.ts`、`voids.ts`、`period.ts`                                                          | 既有独立审批、创建者/受益人禁自审不放宽；来源采用、假额快照、月组件分配与旧预支结算同 atomic。paid/bankReserved 都为零才准作废；关联重开保留同 window，用逆转后的 head 作为新草稿预览基线，仍守实际旧 head。旧 monthly 控制与修复义务继续存在。                                                          |
| `payroll-settlement/publications.ts`、`drafts.ts`、`calculation-store.ts`                                          | 新 V2 通过内部参数复用已授权生命周期；外部请求不能注入这个参数。原键恢复在新增兼容门禁前，仍先核当前权限与受益绑定。保存新计算输入和窗口量价，旧记录不改写；发布、撤回与已阅语义未被付款/作废隐式代替。                                                                                                  |
| `payroll-settlement/source-data.ts`、`source-money.ts`、`source-quantities.ts`、`source-time.ts`、`sources.ts`     | 实际覆盖日与 postingMonth 分开；政策按发生日选择，月薪使用每个真实自然月分母。经济组件包含 naturalMonth，不以显示文字分组；固定月津贴仅覆盖月末时采用，其他窗口显式 deferred。保存的 allowance_only 目的参与重建，但不成为调整权威；原完整业务日来源与 claims 保护继续传递，不按工资小窗口裁掉外日依赖。 |
| `payroll-settlement/read-payrolls.ts`、`read-sections.ts`、`reads.ts`                                              | 旧接口按完整 visibility 执行升级要求；V2 分页与 COUNT 使用同一条件。管理原因、付款参考号等不进入员工投影；原来源打开权限逐类查询，不把财务工资读权限变成人事来源权限。严格新窗口 line/event 读取；旧 source_month/legacy 不要求虚构 rounding。                                                           |
| `routes/api/hr/payroll-windows.ts`、`server/hr/http.ts`、`payroll-settlement-errors.ts`                            | GET 只读，POST 现有 authenticatedUser(write=true) 认证/CSRF；JSON body 上限 1 MiB，action 和 envelope 严格验证。响应 private/no-store。upgrade reasonCode 有白名单，业务错误提供双语，不暴露内部 SQL/凭证。没有新增网络发送、外部 webhook 或凭据字段。                                                   |
| `operations/queries.ts`、`server/hr/notifications/candidates.ts`、`server/hr/agent-tools/records.ts`               | 公共旧财务集合保持明确升级；内部通知/agent 显式选择 windows_v2 并携带实际起止、入账月、kind。通知与精确链接使用 payroll_window，不把半月标成自然整月，也不通过删除窗口记录让其他通知看似完整。现角色/公司过滤保留。                                                                                      |

## 限制

1. 本批不实现已付差额、补发、公司封账，不修改原批准或发布 JSON 实现这些功能。
2. 本地 D1 的服务调用/statement/binding/byte 度量不等于生产 CPU、端到端 HTTP 或银行文件认证。主链采样 preview/create/approve 分别 7/15/33 个服务 binding calls，SQL statements 分别 17/59/110；身份认证开销未计入。
3. 最大 1,000 来源与 250 组件、31 个窗口累计 31 亿分由主线程独立容量测试验证；此人工审查不重复冒充容量执行证据。
4. 真实 HTTP、旧 APK 升级、Web/Android 恢复和中英文显示仍由候选整体验收给出；服务测试不代表 UI 已通过。
5. PostgreSQL/MySQL HR 迁移及生产发布不在本次 SQLite/local-D1 证据范围；未操作已有 3178 数据库或服务。
