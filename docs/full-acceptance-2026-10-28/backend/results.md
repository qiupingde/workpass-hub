# 全面验收：后端角色、身份与测试覆盖

日期：2026-10-28。源码基线 `535b65fbfa83ae889a7c6e087ceb1014551af150`；真实 HTTP 目标为冻结的 **C3 / 3228**，构建产物清单 SHA-256 `4bb42519252fbe5982ada6ddabb8bd148cf68ca283d4fc3ad36367adf1e6ab45`。

本轮新增 **12 个真实 HTTP 场景组全部完成**，覆盖全部六角色及可见性、账号停用、人员重绑、角色提升、自审、跨公司和回执边界。未改生产代码或后端测试源文件，未重跑已经以相同测试输入通过的 1042 项 HR 集合。该结论不代替根任务的网页、安卓或完整需求交付结论。

## 新执行的六角色专项

脚本通过真实服务创建两个新的隔离合成公司，并把六个现有 QA 账号加入新公司。没有改旧公司的成员配置，没有调用外部银行或消息服务。暂时停用、重绑、提升的账号仅限新公司的成员记录，场景结束后均恢复原角色、人员绑定及启用状态。

| 场景 | 实际验证 |
| --- | --- |
| RH01 | 真实创建独立公司、人员和六种成员；六账号 bootstrap 的角色及管理能力正确 |
| RH02 | HR、申请办理、财务、工头、员工全部不能把自己提升为 admin；最后一名管理员不能被降级 |
| RH03 | 有效 employee 必须绑定人员；已有人员不能绑定另一账号；未知 HR 自定义角色被拒绝 |
| RH04 | 员工／财务不能进入未加入公司；把另一个公司的人员 ID 放进当前公司请求也被拒绝 |
| RH05 | admin、hr、caseworker 可实际写人员；finance、foreman、employee 被拒绝；caseworker 可实际建立业务申请 |
| RH06 | 工头只读已分配人员；有效日期内实际写工时成功；未分配人员及分配期外写入被拒绝 |
| RH07 | 真实来源工资预览、保存；财务创建人自审被拒绝；另一管理员批准、发布，员工实际读取 |
| RH08 | 工资更正管理读取仅 admin／finance 可用；员工看不到草稿或未发布记录；创建人自审被拒绝，独立批准与发布成功 |
| RH09 | 员工已阅原信封重放得到同一回执；同 key 改 body 被拒绝；停用立即拒绝读取／回执，恢复后原回执可恢复 |
| RH10 | 员工重绑另一人员后，旧人员更正和旧回执均为 404；恢复绑定后恢复合法读取 |
| RH11 | 将绑定受益人的 employee 临时提升为 finance，仍不能审批自己的工资更正；恢复 employee 角色后管理访问立即被拒绝；另一非创建人财务可批准 |
| RH12 | 财务停用后不能读取原管理回执，也不能重放原写入；恢复后可读取同一原回执 |

共记录 **126 次 HTTP 请求（63 GET、63 POST）**，其中预期拒绝与允许请求都保留。请求数量不是独立测试用例数量。最终 [场景结果](roles-http-results.json)、[逐请求状态及载荷／响应哈希](roles-http-proof.ndjson)、[执行说明和四份脚本哈希](roles-http-execution.json)可追溯；公开证明不包含邮箱、密码、cookie 或业务响应正文。

### 失败记录与修正

本专项是四次执行接续完成，成功步骤通过本地原信封日志保存，不冒称单次从零全部通过：

1. [attempt1](roles-http-attempt1.txt)：RH01–06 通过；RH07 的测试脚本把 `idempotencyKey` 放进严格 preview 参数，服务端正确返回 400。修正脚本后用新的预览请求继续，原错误请求保留。
2. [attempt2](roles-http-attempt2.txt)：RH07 通过；RH08 的脚本把普通工资 publication 字段传给更正 publication，严格校验正确返回 400。改用更正正式契约的新信封，未篡改原失败记录。
3. [attempt3](roles-http-attempt3.txt)：RH08–09 通过；RH10 对重绑后的原回执误期望 403，实际隐私投影正确返回 404。修正期望，保留原拒绝。
4. [attempt4](roles-http-attempt4.txt)：RH10–12 完成。没有发现需要修复的后端产品权限问题。

每版实际脚本都保存为 `roles-http-attemptN.mjs.txt`，避免被应用编译器执行。记录了先前 C3 构建身份和实际请求；本轮没有另行在首个请求前捕获整个工作区 manifest，不能把事后测试文件比对冒称全工作区前后冻结。服务从既有不可变候选构建运行，不导入当前工作区 Android／Web 修改。

## 默认跳过项与已测覆盖

本轮读取全部 **114 个后端测试文件：104 个 `hr-*.test.ts`，10 个其他测试文件**，另检查 helper 中的 provider 开关。[机器清单](test-inventory.json)列出每个文件哈希、skip 位置、容量和数据库开关；[与 C3 最终执行输入逐文件比对](test-reuse-verification.json)确认 114 个文件均未变化。

| 默认需显式开启的容量开关 | 涉及场景 |
| --- | --- |
| `HR_ENTITLEMENT_CAPACITY=1` | 2399 个完整月期间的真实假期额度入账及重放 |
| `HR_PAYROLL_SETTLEMENT_CAPACITY=1` | 真实来源工资容量 PC01／PC02 |
| `HR_PAYROLL_WINDOWS_CAPACITY=1` | 上述容量及 PC03 的 31 日工资窗口／月金额头边界 |
| `HR_ROSTER_CAPACITY=1` | 5000 人日排班发布、尾项变化与原子性 |
| `HR_ROSTER_PLANNING_CAPACITY=1` | 100 人、31 日期、200 需求、1000 岗位的排班计划生命周期 |
| `HR_WORK_LIMIT_CAPACITY=1` | 64 个目标成功处理与第 65 个目标整体拒绝 |
| `HR_WORK_QUANTITY_CAPACITY=1` | 1000 来源、2000 输出行的实际生命周期及上限拒绝 |
| `HR_WORK_QUANTITIES_RICH_CAPACITY=1` | 31 个完整跨日期业务日的真实量价生命周期 |

这些是 **8 个开关**，不能直接当成 8 个测试。M3B2 更正容量的 `enabled=true`，默认就执行两种可达上限场景。既有 [C3 完整 HR 最终日志](../../hr-m3b2-2026-10-28/root/candidate3/regression/hr-candidate3-final.txt)已经包含容量用例，结果 **1042/1042、零跳过、零 TODO**；无需因默认命令通常跳过容量而重复称这些场景未测试。

其他测试的既有 [C3 日志](../../hr-m3b2-2026-10-28/root/candidate3/regression/other-candidate3.txt)为 **59 pass、0 fail、2 skip**。两项 skip 都是 Windows 不支持的 POSIX 文件 owner-only mode bits 检查，**不等于 Windows ACL 已认证**。当前未发现 `test.todo`／`describe.todo` 或无条件关闭的 HR 测试。

## 不同验证层次的边界

- **SQLite 与真实 HTTP：** 既有完整测试使用隔离数据库；本轮 12 场景组通过实际 C3 HTTP 和其 SQLite 候选数据执行。不是把 service 直接调用或模拟 JSON 当成 HTTP。
- **本地 D1：** 以往 [根任务 16 条](../../hr-m3b2-2026-10-28/root/candidate3/d1/root-d1-candidate3.txt)、[后端来源与容量 12 条](../../hr-m3b2-2026-10-28/backend-results.md)及独立披露检查已有真实 workerd D1 记录。本轮没有把所有 `_D1` provider 开关的组合重新执行一遍；默认 SQLite 全集通过不能推导整个全集在每个数据库上也通过。
- **Postgres／生产 D1／Windows ACL：** 清单包含 `ATOMIC_PG_URL`，但本轮没有准备 Postgres 服务、生产 D1 或 Windows ACL 的专门验收环境，没有将其写成已通过。生产配额、云配置、实际银行支付仍需对应环境证据。
- **账号与审批产品范围：** 六种固定 HR 角色和单公司一账号一角色已验证；任意 HR 自定义角色、多角色叠加尚未实现。请假审批指派和公司角色是不同机制；本轮没有把某角色存在等同于自动可审批全部请求。既有完整测试包含请假自审、审批人撤权、分配日期和原子竞争场景，本轮不重复计数。
- **客户端：** 本文不证明所有 Web 按钮或 Android 页面。页面／原生实际操作由对应验收子任务单独归档。登录页对 `Accept: application/json` 返回 500、正常 HTML 请求返回 200 已定位为当前 TanStack Start 的既有 HTML-only 页面分支，非 HR 鉴权回归，见 [角色事实核对](../../ui-polish-2026-10-28/roles-and-integration.md)。

## G7 隔离备份恢复

随后实际完成 [在线备份与恢复验收](restore/README.md)：137 表、506 个 schema 对象、13,303 行在源只读快照、备份、新恢复库之间逐表 canonical hash 相同；5 个实际引用文件全部恢复，4 个有可用 QA 会话的考勤附件经恢复服务下载核对。独立端口 3238 的 10 个 GET 检查通过，读取后全部恢复表哈希仍不变。唯一历史文档没有找到现成授权 QA 会话，其字节恢复通过但下载 API 未测；不把该限制掩盖成所有附件入口全覆盖。

归档没有复制私有账号文件、候选数据库或环境密钥；精确请求体仅保留在忽略的本地私有恢复日志中。公开归档哈希与泄密检查结果见 `archive-manifest.json`、`privacy-scan.json`。
