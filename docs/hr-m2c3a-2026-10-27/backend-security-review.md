# C3A 后端人工安全复核

复核基线 `60f51e7`，按仓库 `AGENTS.md`、`.claude/skills/security-scan/SKILL.md` 和 `references/checklist.md` 检查本批后端差异及新增文件。结论：在下述覆盖范围内，未发现仍可达的 HIGH / MEDIUM 阻断项。此结论不是全仓扫描、独立渗透测试或 Android/Web 安全验收；提交前确定性扫描与整合 diff 审阅由根任务另行执行。

| 级别                   | 位置                                                | 结果                                                               | 后续                                         |
| ---------------------- | --------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------- |
| 无未解决 HIGH / MEDIUM | 新 work-limit 服务、原 time/C1 接点、派生接点与迁移 | 当前授权、整单原子守卫、精确一次消费和最小投影已追踪；主链双库通过 | 整合提交前继续以最终源码运行根任务扫描与验收 |
| 限制                   | 本地 D1 测试及有界接口                              | 未证明生产 CPU/吞吐；GET 与最终写入之间的变化只能由写入重新守卫    | 保留运行限制，不把本地测试扩大为生产容量保证 |

## 实际覆盖文件

| 文件/组                                                                        | 追踪的输入与边界                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/routes/api/hr/work-limits.ts`；`src/server/hr/http.ts`                    | Cookie session → 当前公司 membership；所有 POST 调用既有写鉴权/Origin 防护；JSON 类型与 256 KiB 上限；动作枚举；no-store；仅两个 reasonCode 白名单。GET 无持久评估或审批副作用。                       |
| `src/config/hr/work-limits.ts`；`permissions.ts`                               | 客户端安全 DTO；summary 不含理由/意图/token；管理与例外审核仅 HR/admin；员工累计只从既有可读 timesheet 的精确入口取得。                                                                                |
| `work-limits/shared.ts`、`math.ts`、`source.ts`                                | 严格规则 schema、分钟/窗口边界；同公司同人跨 site 的参数化 SUM；规则别名是固定内部值；日向量使用有界 epoch 循环，末年日期不发生字符串循环；相对版本 UPSERT 不丢并发更新。                              |
| `work-limits/plan.ts`                                                          | 政策/时区前置守卫；普通写入在完整原操作之后重新 SQL SUM；授权例外还校验申请者、规范输入、版本、相关日向量、仍有效非目标本人审核人；消费、审计、回执与原写入同 atomic。警告是事务内数值并固定存入回执。 |
| `work-limits/intent.ts`                                                        | 复用原 time、C1、attendance preparer；不创建平行低权限写引擎。新增目标固定 ID、旧目标版本、原公司/人员/工地/日期授权都在持久评估与审核时守卫。                                                         |
| `work-limits/access.ts`、`index.ts`                                            | 精确 ID 始终含租户与当前 scope；全部 targets 重新鉴权；列表授权 COUNT/OFFSET + 有界回查；撤销派工后旧评估、例外和回执不可绕过；usage 只暴露 aggregate，不返回无权工地明细。                            |
| `work-limits/evaluations.ts`                                                   | 来源重算使用原申请者当前 ctx；申请者与目标本人均不得自审；批准不自动写工时；审批/撤回版本 CAS；审核人撤权/重新绑定后不再投影可执行 token。历史 JSON 保留，来源失效不被重写成新评估。                   |
| `work-limits/persistence.ts`、`policies.ts`                                    | action/actor/payload/key 同时比对，重放再次校验当前权限；政策发布唯一 current 与版本 CAS；发布版本不可编辑；停用原因进入敏感审计。                                                                     |
| `operations/time-plan.ts`、`time-commands.ts`、`write.ts`                      | 保留原时间、派工、工资、假勤、版本与状态守卫；保存/提交/批准接共享上限；退回/作废仍推进来源版本。已提交回执只跳过不再适用的业务前置判断，原 receipt fingerprint 和当前权限仍检查。                     |
| `time-batches/commands.ts`                                                     | 一个 unit 全部 changes 计算净差；末项失败无前九项残留；blocked 2xx 不是成功、不消费例外；failed receipt 使用原 scope 复验；可恢复的固定完整意图。                                                      |
| `attendance/calculations.ts`、`attendance/corrections.ts`                      | 根任务新增共享 preparer、完整最多 64 项派生与同事务 cap；更正作废原草稿相对推进相关日版本，新增未见日期守卫避免漏失效。原始来源/工资/派工与 adopted 保护保留。                                         |
| `face/clock.ts`、`face/service.ts`                                             | 原始人脸签到/签退不因 cap 回滚；自动派生 SQL 条件再次检查当前政策，发布竞争时跳过；回包和保存结果只给实际插入的 draft IDs；旧无策略兼容。这里没有重新验证人脸算法/PAD。                                |
| `core/workspace.ts`；`server/hr/work-limit-errors.ts`、`error-localization.ts` | 新 `work_limit` 敏感审计映射到管理权限，避免 fallback 给 caseworker 或 time.read 的财务角色；异常仅安全固定文案/本地化，不把 SQL/stack 作为业务响应。                                                  |
| `hr-work-limit-schema.ts`、`schema.sqlite.ts`、`0008_work_limits.sql`          | 仅新增四表/索引/CHECK；current 唯一、评估唯一例外、正版本、消费字段限制；服务层继续同公司 FK 范围守卫；不改旧数据和快照。                                                                              |
| `tests/hr-work-limits.test.ts`、`tests/hr-db-push.test.ts`                     | 合成数据与系统临时目录；无真实服务调用；主链授权、并发、幂等和隐私断言；迁移链/重复 push 子集。根任务独立测试未冒充为本报告执行。                                                                      |

本批后端未引入外部 URL 请求、动态文件路径、用户拼接 shell、上传端点或新依赖。SQL JSON payload 使用绑定参数；唯一 `sql.raw` 窗口 alias 来自内部函数常量，不来自请求。

## 已修复问题与证据限制

早期 warning SQL 的 `id` 歧义造成“数据库已提交、回包读取失败”，是实际发现并修复的问题。当前 SQL 固定表别名，警告与原 receipt 一起提交，额外读取失败明确返回 503 以保留原 key。未将这一失败伪称为原子回滚；失败日志与最终通过结果都在 [backend-results.md](backend-results.md)。

父任务发现并修复的末年 source 日期循环、reviewer 当前资格投影、保存输入默认值规范化、列表 N+1 重算问题也在最终源码中复核。没有把理论的读取后竞态直接标为漏洞：当前每个实际写入口均在原子事务重新守卫，GET 返回后变化必须由执行回包处理。

没有测试数据库管理员直接改表、生产资源耗尽、真实移动弱网全部时序、人脸攻击集或法定工时合规。精确跨工地 aggregate 是本批明确产品权限决定，仍要求一个当前已授权的源记录；若日后改变隐私政策，需要同时调整 usage/evaluation UI 与测试。

逐文件字节哈希与证据哈希保存于 [backend-results.json](backend-results.json)。该 manifest 是整合核对工具，不替代有语义变更后的重测。

## 容量优化后的增量复核

首次实际 64 项派生在本地 D1 虽然业务断言通过，但最多 1,533 次 binding 调用，不满足本批计划的部署调用预算。这是已经复现的可用性问题，不能用“本地通过”掩盖。后续集合读取优化后，最终同一真实服务路径最多 40 次调用；保留 [容量报告](backend-capacity.md) 中的失败和修复证据。生产 CPU、远端限流和恶意高频请求压测仍未验收。

| 新增或变更文件                                                          | 本轮实际追踪                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `attendance/access.ts`                                                  | 新集合授权使用服务端生成、去重、分块的日期/工地 JSON；每批同时检查当前公司、person、membership ID/user/active/role/person 绑定。参数使用 SQL binding；非首日抽样、非任意工地替代；写入仍返回原 atomic guards。                                                           |
| `attendance/reads.ts`、`attendance/calculation-history.ts`              | daySource 的 raw 与 effective 范围均保留；来源 stream 前后比对仍在；新历史冻结 readScopes 与旧格式保守 site×日期规则未变；集合查询只取代逐行重复查询。                                                                                                                   |
| `attendance/calculations.ts`、`attendance/shared.ts`                    | 全部实际区间含跨夜/中间日授权；source links 精确集合查询；同一个已准备的规则/日历/假期输入用于各 slice。65 项在昂贵准备前拒绝；64 项仍整单 atomic，工资、来源、重叠、已采用及当前身份守卫没有移除。跳过的仅重复“无回执”预读；唯一写与 catch 回读仍核对原请求及当次权限。 |
| `scheduling/preview.ts`、`scheduling/shared.ts`                         | 内部返回纯计算输入，不添加到客户端 DTO 或历史 JSON；最终人员范围从逐日多次读取改为同一完整日期范围谓词。日期授权与写入快照 guards 保持。                                                                                                                                 |
| `leave-management/configuration.ts`                                     | 公司和日历合并为同租户 LEFT JOIN；未配置仍明确使用公司时区及空日历；公司不存在拒绝，不制造另一个默认公司。                                                                                                                                                               |
| `read-batch.ts`                                                         | 仅执行独立扁平 SELECT，D1 对每条 SQL 仍参数化；不接受用户 SQL，不用于任何写事务。失败的嵌套 roster 联表批量读取已撤回，避免同名列覆盖冻结规则。                                                                                                                          |
| `work-limits/source.ts`、`plan.ts`                                      | 来源前向量、SUM、后向量与名称以同一 batch 读取；保留前后版本比较和最终 atomic 验证，未用缓存总量批准例外。政策/时区读取保留当前版本守卫。                                                                                                                                |
| `work-limits/index.ts`、`intent.ts`、`persistence.ts`、`evaluations.ts` | 删除重复鉴权读取前逐入口核查：所有命令由自己的 handler/preparer 检查 current；精确详情前后检查 current/scope。回执读取先验证 actor/action/payload，再由 receiptAccess 重验权限。审核人资格、申请者当前身份、精确来源与一次消费不因批量读取而放宽。                       |
| `tests/hr-work-limits-capacity.test.ts`                                 | 实际派生 64/65 目标与六规则；独立例外申请/批准/消费和重放；失败不残留；每步 budget 断言。未调用真实人脸/支付/外部消息；不把合成 accepted 事件当设备验收。                                                                                                                |

本增量复核未发现仍可达的 HIGH/MEDIUM 权限或事务阻断项。相关 SQLite 容量及真实 D1 容量、最终九文件受影响 D1 回归分别归档，详见总报告；全仓最终扫描与提交 gate 仍由根任务负责。根任务另修复并注入测试人脸提交后结果读取失败返回 503，本报告只静态核对其状态分类，不冒充执行该独立注入测试。
