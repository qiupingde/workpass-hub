# M2-C1 后端安全人工审查

按仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md` 检查本批新增/修改后端 diff。自动密钥/禁止文件扫描及整个 Web/Android diff 由根任务负责；本报告不冒充独立全仓安全审计，也不评价未触及的旧模块。

| 级别                     | 位置                                    | 结论                                                                                                                                                     |
| ------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MEDIUM，已修复           | `time-batches/shared.ts` 的 safeReceipt | 原 blocked 回执只检查成功 items，未检查 issues 引用人员，撤派工后能回读旧错误。已合并两类 itemId 重验范围，SQLite/D1 的 BE14 覆盖 GET 和 POST 重放拒绝。 |
| 无剩余可利用 HIGH/MEDIUM | 下列审阅范围                            | 未发现当前输入路径可达的租户旁路、未授权写入、重复目标生成或原子部分成功；不等于无漏洞保证。                                                             |

## 逐文件覆盖

| 文件                                                                                               | 审阅要点与依据                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/config/hr/time-batches.ts`                                                                    | 客户端安全 DTO，不携带 SQL、密钥或服务端配置；unavailable 行允许缺少敏感字段；单元成功/失败有明确 outcome。                                                                                              |
| `src/config/db/hr-time-batch-schema.ts`、`schema.sqlite.ts`、`migrations/d1/0006_time_batches.sql` | 两表增量，FK/唯一 ID，固定序号；excluded/阶段/目标 ID/目标 version CHECK，既有表无 ALTER/DROP；SQLite 与 D1 迁移证据。                                                                                   |
| `src/modules/hr/time-batches/shared.ts`                                                            | 当次 membership 和 time.write、创建者或 HR/admin、公司/日期/工地派工范围；字面搜索与参数化 JSON；receipt 同 actor/action/payload；失败回执也重新鉴权；权限与 CAS 原子守卫。                              |
| `src/modules/hr/time-batches/reads.ts`                                                             | 有界分页；固定名单详情；不可见行不返回姓名/人员 ID/输入/目标；列表统计与详情统一；查询回执不绕过当前授权。多个读取没有声称快照隔离。                                                                     |
| `src/modules/hr/time-batches/commands.ts`                                                          | 严格解析；全匹配名单服务端展开并固定；更新/预览/单元版本守卫；生成后槽位锁定；计划组合为一次 atomic，目标审计、时间线、链接、进度、receipt 一起提交/回滚；刷新保留真实 blocker；同 key 异 payload 拒绝。 |
| `src/modules/hr/time-batches/index.ts`                                                             | 仅导出授权服务，无旁路端点。                                                                                                                                                                             |
| `src/modules/hr/operations/time-plan.ts`                                                           | 原单条输入/派工/重叠/日总量与目标版本约束复用；批次跳过重复预读时仍保留 atomic 守卫；不在准备阶段提前写入。                                                                                              |
| `src/modules/hr/operations/time-adoption.ts`                                                       | 同公司、人员、月份的 approved 工资 preflight + atomic guard；没有跨公司锁定或从客户端传入冻结结论。                                                                                                      |
| `src/modules/hr/operations/time-commands.ts`                                                       | 单条 save/submit 使用共用计划，approve/reject/void 加同一工资冻结；原 time.write/time.approve、状态和更正理由约束保留。                                                                                  |
| `src/modules/hr/leave-attendance.ts`                                                               | 仅抽出原重叠谓词供有界集合预览复用；零工时原入口仍不冲突；未改变最终批准假勤互斥语义。                                                                                                                   |
| `src/modules/hr/attendance/calculations.ts`                                                        | 显式派生 draft 按全部实际日期做工资月份 preflight + atomic guard；不拦截原始事件写入、不删除证据。BE13 实际调用服务验证。                                                                                |
| `src/routes/api/hr/time-batches.ts`                                                                | 原 HR session、写请求 CSRF 校验、JSON 类型与 256 KiB 上限；公司 ctx、动作白名单、private/no-store；错误走安全投影，不直接返回 SQL/stack。                                                                |
| `src/server/hr/time-batch-errors.ts`、`error-localization.ts`                                      | 仅固定错误翻译；不把用户输入变成动态 SQL、HTML 或命令。                                                                                                                                                  |
| `tests/hr-time-batches.test.ts`、`tests/hr-db-push.test.ts`                                        | 隔离临时 SQLite、本机 D1、合成身份；不连接生产或真实服务；先关闭句柄再清理受限测试目录；不吞断言。                                                                                                       |

代码未引入 shell/网络/存储路径输入、文件上传、外部消息或生物识别调用；本批没有新的这些攻击面。数值与集合大小由 Zod 和数据库约束共同限定。单元 late conflict 的全回滚、最大名单/分页、120 字符 key 和排除槽位锁定由根任务独立测试补充，不以静态阅读代替执行证据。

## 剩余限制

保守工资月份冻结不是精确计薪采用/封账模型；读取后的外部变化仍须写命令刷新/CAS 拒绝。可见工时说明与审计沿已有 time 权限，未增加对工资金额、个人请假原因、精确 GPS 或人脸图片的读取。D1 本机资源试验不构成生产拒绝服务压力验收；未对浏览器或 Android 做渗透测试。最终源文件与日志哈希在 `backend-results.json`，交付前自动 scanner 结果以根任务为准。
