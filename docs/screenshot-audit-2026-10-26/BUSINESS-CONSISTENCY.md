# 跨模块业务一致性审计

审计日期：2026-10-26。沿实际代码和隔离业务命令检查人员、派工、考勤、请假、工资与付款；本报告不重复截图页面主审。未连接生产库、真实银行或外部通知，未重启 3108，也未提交代码。未改旧报告、UI、Android 或其他任务正在维护的银行模块。

## 结论

**修复 2 类可复现状态矛盾，保留并明确确认 3 项跨模块业务缺口。** 修复前 3 项人脸断言和 1 项请假断言失败；修复后相关 7 套件 78/78 通过。本地 D1 新业务一致性文件 6/6 通过，TypeScript 通过。随后根任务全量为 340 节点、338 通过、2 个既有 POSIX 跳过、0 失败，并完成生产构建。

这不是 78 或 340 项需求验收通过。尤其 **3 条 `documented gap:` 用例是确认缺口的状态刻画测试**：它们通过，正说明目前离职联动、请假/出勤协同和账期封存尚未完成。完整逐用例标题、状态、文件及源码哈希见 [consistency-results.json](consistency-results.json)。

## 已修复的问题

### FIX-01：人员停用未约束新增自助操作

inactive 人员仍可申请新假期、登记人脸与签到，推理期间停用仍能提交打卡。

requireActivePerson 与 activePersonGuard 在读取和原子写入时确认当前公司人员状态；人脸会话创建、processing 与最终提交均检查。保留历史读取、待审撤回和既有 clock-out。

新校验只对新请假、新人脸登记、新签到生效，不借此阻断历史工资/工时查询、待审撤回或既有签到的收尾。`membership.active=false` 仍是账号公司访问停用的权限边界；HR 人工补记历史工时、结算等不被全局 `requirePerson` 误伤。新 helper 优先使用当前绑定员工的公司范围，避免要求工头必须先把自己派给自己才能申请个人请假。

新增执行证据：

- `inactive personnel retain history and pending withdrawal but cannot submit new leave`
- `inactive personnel cannot start new enrollment or attendance, but may finish an existing clock`
- `person deactivation while recognition is running prevents a new clock-in from committing`

### FIX-02：工地停用反而阻断已有签到的签退

工地从 active 改 inactive 后，clockSite 和最终 active site guard 将已签到用户的 clock-out 也拒绝。

新签到仍必须 active；既有当前公司/本人/原工地 clock-out 可关闭，身份/登记/版本/成员权限均保留；已失效派工的日期不会生成工时草稿。

未放宽跨人/跨公司范围：open clock 仍按当前公司与绑定人员检索；签退必须原工地、有效人脸登记和账号，会话仍检查所属账号/人员、有效期、版本与权限。新的签到仍要求 active 工地及当天派工。结束派工后可以保留实际签退，但无有效派工日期的工时不自动入草稿。

- `site deactivation blocks new attendance but preserves clock-out for a shift already open`
- `ending assignment after clock-in preserves raw clock-out but does not create unauthorized work drafts`

## 已确认但未擅自补造的业务机制

| 编号                          | 实际行为与风险                                                                                                                                                                                                                                        | 验证方式                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| GAP-01 离职/停用规则          | employment ended 仅保存雇佣历史；person.status 和 membership.active 不随之变化。已结束雇佣的 active 档案+active 账号仍可申请新请假。需要明确离职生效日、结算/历史自助可见期、账号停用及在途任务处理。prospect/active 状态也没有绑定完整入职资格判断。 | 隔离命令实际执行；`documented gap: ending employment alone does not deactivate the employee membership or profile`                    |
| GAP-02 请假/出勤/算薪协同     | 整日请假和同日8小时工时可以均为approved；人工工资可继续按完整金额核定。没有冲突队列、假额账本、工作日/节假日、半天小时、无薪假自动扣薪或已批后更正规则。不能简单禁止所有同日工作，需先定义撤假/返岗/异常处理。                                        | 隔离命令实际执行；`documented gap: approved whole-day leave and approved attendance may coexist without automatic payroll deductions` |
| GAP-03 工资账期封存与重复结算 | 批准只冻结该工资记录；同员工同月可再建第二笔结算，且可新增该月工时。未定义常规/补发批次、员工期间唯一结算规则或封账/重开。不同幂等key的新结算不会被去重；投入实际发薪前须确定重复结算策略。                                                           | 隔离命令实际执行；`documented gap: a payroll approval freezes that record but does not close the month or prevent another settlement` |
| GAP-04 多时区与公司政策       | 当前流程以Asia/Singapore与SGD为默认，工时拆日读取company.timezone，但人工日期/默认月份/时间线多处固定Singapore。UI/API未提供完整多时区、币种、政策配置；不能由schema字段存在推导多时区已验收。                                                        | 静态代码检查，未声称多时区运行通过                                                                                                    |

同员工同月出现第二笔结算不必然等于应禁止补发；当前缺少区分常规结算、补发和更正的实体与规则，因此不能直接加一个唯一索引改变业务含义。但在真实发薪前必须确定该策略，单次请求的幂等保护无法阻止使用不同请求 key 创建两笔结算。

同日请假和出勤也可能涉及返岗、撤假或补录。当前既没有自动冲突流程，也没有假额/扣薪引擎；本轮没有武断地封死所有同日记录，更没有假装批准请假就能自动算薪。

## 覆盖与证据边界

| 规则                                    | 本轮检查方法                                                                                                                                                                                                | 结论                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 人员停用、新自助提交、历史读取/撤回     | 新增隔离测试，SQLite与本地D1；人脸用本地HTTP stub验证业务状态，不证明识别性能                                                                                                                               | FIX-01                                                |
| 工地停用/派工终止与已有clock-out        | 新增隔离face测试；工地停用仍保留结束打卡，派工日期失效不生成越界草稿                                                                                                                                        | FIX-02                                                |
| 人脸与手工工时同日冲突                  | 本轮重新执行 hr-face 的 clock-out never overwrites or duplicates existing manually entered time；现实现保留原始打卡，已有非void日工时则不重复自动建草稿                                                     | 保守防重复已验证；缺少独立冲突处理/补卡流程           |
| 同人跨工地重叠、单日总量、版本与审核    | 本轮 hr-operations 具体用例覆盖同日多段/跨工地重叠/24小时总量及并发；hr-leave覆盖审批撤回与双审批竞争                                                                                                       | 现有断言通过，不推导排班或迟到/旷工规则存在           |
| 请假、工时、工资联动                    | 新增同一员工同日leave approved + time approved + payroll approved完整执行                                                                                                                                   | GAP-02，测试通过代表确认缺口                          |
| 工资核定快照、预支、分次付款、退款/冲正 | 本轮hr-operations测试多预支跨工资、并发抵扣/付款、分次付款/冲正/退还/作废及不可变快照；新增approved工资拒绝编辑                                                                                             | 记录级金额守恒/历史留存已验证；账期级封存为GAP-03     |
| 银行在途余额与人工付款/冲正             | 静态检查 payment.create 含bankReservedCents、payroll.void要求0在途、bank-linked generic reversal被阻止；reopen reconciliation回补在途余额。共享银行模块正在由另一任务维护，未编辑也未把本专项当银行联调验收 | 仅静态一致性检查；银行测试与接口验收归原任务          |
| 同一账号/护照在两个公司                 | 新增隔离双公司，同账号不同personId；相同护照可分公司存档；请假和已批工资不跨公司；停用A成员仍可使用B                                                                                                        | 已验证隔离，未建立跨公司的物理人员全局工时冲突规则    |
| 日期时区/跨午夜/区间上限                | 本轮hr-face重跑跨午夜每日草稿、未派工日不建草稿、倒序/超过36h拒绝；leave重跑1–31日/无效日期/包含端点重叠                                                                                                    | 现有Singapore与整日规则已验证；多时区完整政策为GAP-04 |

人脸业务测试使用本地 HTTP stub，只验证状态机、身份边界和原子提交；不证明人脸准确率、活体防御或实体相机安全。银行在途余额相关代码仅在本专项静态核查，不把已有套件通过泛化为新增银行闭环已测试。

## 修改文件与最终哈希

| 文件                                    | SHA-256                                                            |
| --------------------------------------- | ------------------------------------------------------------------ |
| `src/modules/hr/core/context.ts`        | `df76adcd9ea23bea5216132715c6b0d7826b7f1e17cd59f2cb4a39cdb6c0baee` |
| `src/modules/hr/leave.ts`               | `a8db8651af66cf30536b43ae0ace8e3659609397225bd016d19ee1f3e2ebb0c5` |
| `src/modules/hr/face/service.ts`        | `c168f08a6e6c12476be961c2648b7691231ec941d705eeab4a46a26d2ef4322e` |
| `src/modules/hr/face/clock.ts`          | `dfb04e98670e8591ec828fb104b5e2167059b9c4111571d09990a7f34d35388e` |
| `src/server/hr/error-localization.ts`   | `1b0f7a2b6ae5fd454bb32371e115b040818deb7f72daa24e72bc943d42a1a08c` |
| `tests/hr-face.test.ts`                 | `1f94969105390f7207a3726cd0c30694ec7db9984f3bc3fae5bc5d9b1c563c2d` |
| `tests/hr-business-consistency.test.ts` | `e065f8244ab1ad221bc2b1ff53d88223e15d33f2e0580467dc5a425c13091acc` |

源码已格式化。`src/server/hr/error-localization.ts` 仅新增 inactive 的 API 中英文提示，不修改 messages 文件。共享银行、payroll/payment 实现及其测试没有被本专项编辑。

## 执行记录

- 复现：`work/screenshot-audit-2026-10-26/face-consistency-before.tap`（0 通过 / 3 失败）和 `business-before.tap`（4 通过 / 1 失败）。
- 相关七套件：`consistency-final.tap`、`consistency-cases.jsonl`（78/78）。此时业务一致性文件为 5 项，之后增加的工头本人无派工用例由 D1 运行及根任务全量执行。
- 真实本地 D1：`consistency-d1.tap`、`consistency-d1-cases.jsonl`（6/6，其中 3 项是缺口确认）。设置 `HR_CONSISTENCY_D1=1` 使用临时合成配置，不读取线上 D1 配置。
- 类型检查：`typecheck.log`，退出码 0。
- 根任务整合：`full-tests.tap`（340 / 338 通过 / 2 跳过 / 0 失败）、`build.log`。根任务执行，不作为本专项独立新链路覆盖计数。
- 一次中间回归因 helper 导入位置错误失败，见 `consistency-regression.tap`；已修正后才获得上述最终结果。

主要命令：

```powershell
npx --yes pnpm@10.20.0 exec tsx --test tests/hr-face.test.ts tests/hr-business-consistency.test.ts tests/hr-leave.test.ts tests/hr-mobile.test.ts tests/hr-mobile-inbox.test.ts tests/hr-core.test.ts tests/hr-operations.test.ts
$env:HR_CONSISTENCY_D1='1'
$env:WRANGLER_SEND_METRICS='false'
npx --yes pnpm@10.20.0 exec tsx --test tests/hr-business-consistency.test.ts
Remove-Item Env:HR_CONSISTENCY_D1
npx --yes pnpm@10.20.0 exec tsc --noEmit
```
