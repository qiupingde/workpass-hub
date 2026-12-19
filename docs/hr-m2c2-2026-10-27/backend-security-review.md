# M2-C2 后端人工安全复核

范围：基线 `b8eb762` 后的 roster 服务、DTO／schema／0007、旧 scheduling 接点、attendance 历史授权接点、API 本地化及相关后端测试。已按仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md` 检查可达的输入和授权链。Web／Android 和提交前确定性扫描由根任务单独覆盖；本后端验收另外实跑了 24 项 HTTP 请求，见 backend-results.json，本报告不冒称已完成这些检查。

| 级别                           | 位置                                         | 结果                                                               | 处理                                                                                                                                                                    |
| ------------------------------ | -------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 已修复 MEDIUM                  | `scheduling/reads.ts` 的历史 snapshot 投影   | HR 保存的 dayControl.reason 与操作能力可能随旧 JSON 返回员工。     | 按当次权限隐藏 reason，历史 canLock／canUnlock、canSaveSnapshot 固定 false；BE10 双库验证并检查存储字节未改。                                                           |
| 已修复 MEDIUM（根任务）        | `attendance/calculation-history.ts` 及调用方 | 原生跨夜 A 工地在次日失权但仍有 B 派工时，仅日期授权不足。         | 新计算冻结内部逐日期／工地范围；旧记录按历史 sites × 保存跨度保守读取。`roster/reads.ts` 已传第四 sourceJson 参数，列表与精确详情同源。根任务拥有此专项复现与双库证据。 |
| 当前无已确认 HIGH／MEDIUM 阻断 | 本次下列后端文件                             | 未发现能够绕过当次公司成员／记录范围或原子生命周期守卫的剩余路径。 | 以实际测试覆盖和以下边界为限，不宣称不存在未知漏洞。                                                                                                                    |

## 逐文件覆盖

| 文件                                                                                                                | 检查内容                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/api/hr/roster.ts`                                                                                       | 会话身份、既有写入 Origin／CSRF 包装、JSON 类型、256 KiB 上限、严格动作枚举、错误白名单、private no-store。GET 不推进预览或发布。                                                             |
| `src/config/hr/roster.ts`；`src/config/hr/scheduling.ts`；`src/config/hr/attendance.ts`                             | 保留旧 status／source.kind，可选追加 DTO；管理原始理由不作为员工授权依据；没有密钥或内部 readScopes 暴露。                                                                                    |
| `roster/index.ts`；`roster/shared.ts`                                                                               | 每个写动作管理权限、当前身份重验、公司／actor／action／载荷幂等绑定、请求键长度一致；回执只返回最小 ID／版本／影响数且撤权后拒绝。审计 sensitivity=schedule，不把锁和更正理由复制到普通日志。 |
| `roster/eligibility.ts`；`roster/capture.ts`                                                                        | 公司限定人员、团队和工地；有效日期窗；搜索参数绑定且字面解释；数据库限量候选；固定名单／日期、不依前端页；1000／5000 上限；原来源撤下不被停用成员堵死。                                       |
| `roster/teams.ts`                                                                                                   | 同团队身份不可改绑，范围重叠守卫、版本与 active 复验；退队只改变未来新捕获资格，已有发布由显式撤下处理。                                                                                      |
| `roster/data.ts`；`roster/resolution.ts`                                                                            | C2 项目生命周期权威、origin assignment 不重复成为 personal 候选；固定优先级、同层冲突；完整候选集与逐日版本 CAS；语义指纹与提交守卫分开。纯 resolution 由根任务实现和独立验证。               |
| `roster/preview.ts`；`roster/commands.ts`                                                                           | 全批次 manifest、每页预览版本、输入改动失效、精确替换引用、同层约束、邻日占用检查、发布和撤下整计划原子；无更改／全排除拒绝假成功；所有 SQL 用户值参数化。                                    |
| `roster/protection.ts`；`roster/legacy.ts`                                                                          | 新旧有效跨度并集检查核定工资／已采用工时／考勤草稿；手工草稿提示不改分钟；旧 assignment 写入口无法绕过 C2、锁或保护。前置查询与 atomic guard 同一业务条件。                                   |
| `roster/reads.ts`                                                                                                   | 管理列表和本人／主管日期范围分开；团队不授予 scope；精确 source 和历史 ID 仍同租户；跨夜末尾再验日期；历史 SQL 授权后 COUNT／OFFSET；HR reason 最小投影；两类最新历史独立取。                 |
| `scheduling/commands.ts`；`scheduling/preview.ts`；`scheduling/reads.ts`                                            | 旧接口接统一 resolver 和 guard；发布新班次或改显示名不漂移旧语义；精确 snapshot 不要求当前月／安排；读取旧 JSON 不写回。                                                                      |
| `attendance/reads.ts`；`attendance/calculations.ts`；`attendance/calculation-history.ts`                            | 实际计算使用有效日规则；历史来源独立于当前安排；完整保存跨度、工地、原事件／更正范围；当前能力不沿用 HR 保存值。后二者由根任务修复并独立复验，本报告核对调用接线和最小投影。                  |
| `src/config/db/hr-roster-schema.ts`；`hr-scheduling-schema.ts`；`schema.sqlite.ts`；`migrations/d1/0007_roster.sql` | 五张真实表、JSON／状态／布尔／唯一约束、可空真实 origin FK、无伪造 FK；17 条增量 DDL 没有旧 JSON 回填或破坏性数据语句。                                                                       |
| `src/server/hr/roster-errors.ts`；`error-localization.ts`                                                           | 只向客户端显示已知安全消息，数据库／解析错误不透传；嵌套 issues 本地化不改变 code。                                                                                                           |
| `tests/hr-roster.test.ts`；`tests/hr-db-push.test.ts`；`tests/helpers/hr-roster-fixture.ts`                         | 隔离临时库／本地 D1，合成身份与日期，晚守卫注入是真实 batch 边界；无生产连接／外发。helper 由根任务维护，未扩大其权限。                                                                       |

## 残余限制

- 读取的末尾重验减少已观察的撤权窗口；读响应与另外事务在网络返回前同时发生，仍不存在跨请求强一致会话锁。本批没有把理论时序直接定为已利用漏洞。
- 本地 D1 的实测数量／参数预算不证明生产 CPU、计划并发负载或免费额度。方案有输入与分页上限，但大公司字面检索依然需要数据库扫描。
- 历史记录缺少冻结工地范围时使用保守授权，可能少显示而需 HR 读取，不能用当前安排填补旧证据。
- 0007 的新表与读取是 SQLite／D1 范围；未执行生产迁移或 PostgreSQL／MySQL 端口。
- 没有新网络调用、文件下载入口、依赖包、shell 执行或生成式模型执行路径；没有据此评估人脸活体、攻击集或其他未改系统。

最终 hash 清单见 [backend-results.json](backend-results.json)；提交前由根任务执行确定性扫描和整合复核，不能以本报告替代扫描门禁。
