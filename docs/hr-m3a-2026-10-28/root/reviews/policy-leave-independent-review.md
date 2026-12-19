# M3A 工资政策与批准时假额快照：独立只读审查

审查日期：2026-10-28。审查人：product_audit 子代理。范围为根任务新增的 `policies.ts`、`policy-validation.ts`、`approval-leave.ts`，并追读事务、权限、现有假额语义及对应测试。没有改运行源、测试、数据库或服务，也没有重跑根任务正在执行的用例。源码时点由同目录 `policy-leave-independent-review-manifest.json` 保存。

## 结论

本次静态审查未找到可复现的 HIGH 或 MEDIUM 缺陷。该结论只覆盖本文逐项范围，不代替完整工资业务、真实 HTTP、浏览器、Android 或最后提交扫描。

| 级别 | 位置 | 结论 | 处理 |
| --- | --- | --- | --- |
| 无 HIGH/MEDIUM 发现 | 本文范围 | 当前权限、版本、集合守卫及快照口径未发现可达绕过 | 保持运行源冻结，等待根任务实际验证 |

已按仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md` 的手工层核对注入、权限、业务状态、数值和数据暴露。本子任务未执行确定性提交扫描；最终扫描由根任务统一完成。

## 检查结果与源码位置

1. **金额权限未因“HR 管理端”名称放宽。** `policies.ts:107`、`:121` 读取要求 `finance.read`，`:187` 写入与结构测试要求 `payroll.write`；`approval-leave.ts:175` 要求 `payroll.approve`。`shared.ts:36` 先重读当前身份；`persistence.ts:44` 与假额守卫再次检查会员 active、role、user/company/person 绑定。原请求回执重读也再次验证当前权限，未找到员工/HR/工头可借政策或回执读薪资的路径。

2. **发布版不可变，链没有客户端自造 key 的入口。** `policies.ts:221` 要求 id/version 成对；编辑草稿只更新原草稿，发布版保存仅从最新发布行派生新修订。`:270–276` 捕获原行、最新发布 ID 和 max revision；`:328–329` 发布时再次校验草稿和前驱。原版本正文、发布时间不覆盖。较旧草稿仍可编辑，但不能越过更高已发布修订重新发布；这是状态边界，不是发布旁路。

3. **政策字段无猜测默认与双扣组合。** `policy-validation.ts` 的金额、每份分数、货币、舍入、起止日均显式且有界；canonical 仅允许 canonical_overtime，细桶只允许对应模式；normal_time 不允许另扣未工作时间。月薪 normalAdjustment 只接受 confirmed_adjusted，并与 absence deduction 互斥。无薪收费的 `unit` 为工资费率 minute/hour，不从资金账户 day tick 推断工作分钟。此处仅验证结构；每条未映射正量及来源真伪仍由来源适配/数学层负责，不能称结构测试已经验证工资金额。

4. **已入账与未入账没有混为同一余额。** `approval-leave.ts:345–351` 旧分钟账分别提供 posted available、due 和包含 due 的解释值；`:393–417` lot 分列当前可用、未来生效、待到期处理、待应计与结转年份。金额求和经过 BigInt 和安全整数检查。缺当前政策、就业锚点或有效周期依据时 due 为 null，并给稳定问题码；已确定的 posted 数量保留，不借此制造 0 或阻断工资金额。

5. **资金单位保持原尺度。** lot 的 day 使用 2 ticks/day、minute 使用 1 tick/minute，未把一天硬换成 480 分钟。关闭旧账仅说明历史，`includedInAvailable=false`；接收账户单独计数。`closedToAccountId` 既识别旧年行标记，也识别 policy-key 的接收账户，因此没有仅关闭某一年又合成当前年可用余额的旁路。

6. **集合 phantom 与布尔字段。** `shared.ts:44–48` 将 Drizzle 布尔值规范为 SQLite 0/1 后生成捕获 tuple；同时比较集合 count 与包含 ID 的 EXCEPT，因此新增、删除、同数量替换或原值改变均不能仅靠旧 version 混过。`approval-leave.ts:433–506` 分别覆盖人员、日历、账户、旧余额、lot、cycle、automatic_period、政策、就业集合；零行也有守卫。原年度 annualGranted 与政策 isCurrent 参与精确 tuple，不存在 JSON true 对 SQL 1 的恒拒问题。

7. **只读准备与写时守卫分工。** `readBatch` 批量取得准备数据不代替事务。`approval.ts` 在批准事务执行 `leave.guards()`，随后冻结 `posted_ledger_at_approval`、asOf 与公司当日。日历缺行和公司时区都参与守卫；并非工资期间末余额，也不会为了打印工资条主动应计、过期或结转。

8. **暴露范围与输入安全。** DTO 没有带出 lot 原管理理由、就业备注或原事件完整 snapshot；政策适用说明仅财务管理可读。SQL 使用 Drizzle 参数绑定，字段名来自代码常量；本模块没有文件、命令、外部网络或 HTML 执行入口。列表有分页限制，快照集合有容量上界，超限直接拒绝，不静默截断。

## 已读测试的实际覆盖含义（非本次执行结果）

- `hr-payroll-policy-validation.test.ts`：显式必填、日期/币种、费率分数范围、模式与去重、normal-time 双扣拒绝、月薪调整与缺勤互斥。
- `hr-payroll-policies.test.ts` PP01–PP11：结构测试零写入、财务角色/跨公司、草稿 CAS、不可变前驱、过期草稿发布、原请求重放、首次创建竞争、写边界 CAS、竞争发布、撤权、真实分页。
- `hr-payroll-leave-snapshot.test.ts` PL01–PL10：posted/due 分开、完整就业月、day/minute 独立、未知 due、已过期/未来账项、关闭旧账、新账户/政策 phantom、无 version 变化的数量更改、automatic event/就业 phantom、日历缺行/时区。
- PP10 原版误写不存在的 membership.status 是测试自身缺陷。已读当前版本使用 `active:false` 并检查实际会员 active 值及零新回执/审计；只有根任务的新执行日志可以证明修复后的测试通过，不沿用旧日志。

## 明确保留的范围与后续验证建议

- **未创建 lot 账户不出现快照行。** 当前循环只为已有 lot 账户出行，而当前 legacy 政策会合成没有 balanceId 的零 posted 行。这与“已入账账本”的窄定义相容，但不能把没有行解释为该员工所有未来应计都为 0。若产品要求工资条列出尚未开户的全部候选权益，应另外明确 DTO/说明；本次不把它扩为隐式开户或全政策虚拟账户。
- **停用员工不自动新增权益。** lot due 在 person 非 active 时为 0，沿既有 `accountSummaries` 的阻止自动授额口径；这不是确认历史法律权益不存在。历史已入账值保持，旧分钟账的历史规则也不被此快照重写。
- PL07–PL10 已覆盖数类集合变化；如果后续追加 targeted 测试，优先 same-count ID 替换、annualGranted/isCurrent 的真实布尔变更、settled cycle 导致 due=null 但 posted 保留。这是测试覆盖建议，不是已证实缺陷。
- 当前审查没有验证源工资 approve→publish→本人读取/ack、银行占用/付款、旧 HTML/旧 APK 门禁及跨夜外月工资保护。这些是完整 M3A 集成验收必须继续完成的范围，不得用本审查替代。
