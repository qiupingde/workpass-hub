# M1 后端验收证据（2026-10-27）

基线 `2a19c8b8197c78352391629c2e616876d4e87061`。本报告记录提交前的后端实现和隔离测试；网页、Android、全项目构建及真实交互见本目录总报告。没有生产迁移或外部消息发送。

## 实际执行结果

| 运行                                         | 结果                      | 原始日志                                           |
| -------------------------------------------- | ------------------------- | -------------------------------------------------- |
| SQLite：M1、旧请假、移动收件箱、HR core 四套 | 54 通过 / 0 失败 / 0 跳过 | [SQLite日志](evidence/leave-regression-sqlite.tap) |
| 真实本地 D1：M1 专项                         | 20 通过 / 0 失败 / 0 跳过 | [D1日志](evidence/leave-management-d1.tap)         |
| `npx --yes pnpm@10.20.0 exec tsc --noEmit`   | 退出码 0                  | [最终类型检查](evidence/typecheck.txt)             |

以上是 74 次用例执行，不是 74 条不同需求；其中 M1 的 20 条在 SQLite 与 D1 都执行。完整命令、逐条名称、耗时、源码与日志 SHA-256 见同目录 `backend-results.json`。D1 使用隔离本地 workerd/miniflare 数据库，不使用真实 Cloudflare 账号或生产绑定。

## 逐用例覆盖

1. **SQLite + D1 通过** — published conditional routes freeze revisions and explicit employee approvers can review only their stage
2. **SQLite + D1 通过** — any concurrent reviewers advance exactly once; all approvals require both decisions and do not use balance early
3. **SQLite + D1 通过** — server day, half-day and hours previews match charged segments and exclude holidays
4. **SQLite + D1 通过** — concurrent distinct applications cannot spend the same balance and retry cannot reserve twice
5. **SQLite + D1 通过** — approval versus withdrawal and repeated rejection release or consume one reservation only
6. **SQLite + D1 通过** — self approval, cross-company access, changed binding and revoked stage member are rejected
7. **SQLite + D1 通过** — foreman nodes require every requested calendar date again at decision, including non-working gaps
8. **SQLite + D1 通过** — configuration and calendar obey private projections; inbox follows the current workflow stage
9. **SQLite + D1 通过** — monthly accrual needs confirmed employment and excludes partial, ended and interrupted months
10. **SQLite + D1 通过** — annual zero grant is recorded once and policy publication cannot retroactively regrant
11. **SQLite + D1 通过** — pending request survives later policy publication and applies its frozen duration and unit
12. **SQLite + D1 通过** — negative-balance policy is explicit; ordinary adjustment cannot consume reserved leave
13. **SQLite + D1 通过** — explicit any/all approver lists cannot silently shrink after revocation or include the applicant
14. **SQLite + D1 通过** — old companies accept explicit day units and old requests stay legacy after policy publication
15. **SQLite + D1 通过** — 24:00 ends a same-day interval and a 31-day request stays inside D1 parameter limits
16. **SQLite + D1 通过** — completed reviewer history stays readable and the same reviewer receives a fresh next-stage inbox item
17. **SQLite + D1 通过** — management HTTP enforces session/CSRF/company boundaries and localizes preview blockers
18. **SQLite + D1 通过** — finance cannot bypass private leave balances or reasons through workspace audit and timeline
19. **SQLite + D1 通过** — an employment change between monthly planning and atomic application cannot over-accrue
20. **SQLite + D1 通过** — annual accrual follows the company year at the UTC year boundary

“雇佣变化”用例在真实数据库上先生成累计计划、再修改雇佣、再执行同一业务的原子计划，以精确控制竞争窗口；并非声称 HTTP 请求已穷举所有时序。HTTP 用例验证真实 Better Auth 签名会话、匿名、跨站写入、公司/本人权限与中文预览错误，不调用外部身份服务。

## 本轮实现与权限

- `/api/hr/leave-management` 的配置、余额、月历、预览以及六类管理动作；现有 `/api/hr/mobile/leave` 扩展政策/单位并保留原动作。
- 政策、条件路由与 all/any 多级流程支持草稿和发布版本。新请求冻结政策、日历、完整审批名单、步骤和每日时间段；任一明确指定人员失效或为申请人本人时不静默减少名单。
- 余额使用整数分钟及独立 grant/accrue/adjust/reserve/use/release 流水。预占、最终使用、释放、版本和幂等凭据与审计在同一原子写入中完成。月度累计重新核对雇佣源集合，排除任职间断和离职后的月份。
- admin/HR 管理配置和额度；指定的有效员工也可审核自己的冻结任务，但不可自审。实际决定时重验成员、角色、员工绑定和完整派工范围；历史节点保留可读，只有当前待决节点可操作。
- 员工只读本人余额；月历不含原因。工作台审计/时间线按 leave 专属权限过滤，财务不能借其工时权限读取他人的请假原因、余额或调额记录。当前步骤变化产生新的站内待办版本，不发送外部通知。
- 与主任务的假勤冲突 helper 集成：旧单最终批准、新流程最后一级批准才执行冲突预检和原子守卫；中间节点不提前扣已用额度。

## 兼容与迁移

`migrations/d1/0003_leave_management.sql` 只新增八张表及其约束/索引，不重写旧请假，也不追溯扣减历史余额。无已发布政策的公司继续单级流程；显式 `unit: day` 与旧字段都能重试。发布新配置后，旧单仍走旧行为，已存在的新版请求继续使用原冻结版本。主任务另行执行迁移链和双向假勤冲突用例；不把其结果混入上述 54/20 计数。

## 真实发现与修复

首轮 D1 为 16/17：31 日期重叠 SQL 超过 D1 表达式深度，改为一次绑定 JSON 区间并用 `json_each` 比对后回归通过。独立审阅发现显式名单失效后缩减、余额审计旁路、累计计划与雇佣变更竞争，均有本报告列出的负向回归。年度零额授予、公司年界、已结束步骤显示和下一阶段未读状态也有定向覆盖。旧回归最初遇到同一 NOT NULL 守卫列导致错误归因，主任务将假勤守卫使用独立公司列；竞争本身仍完整回滚。

## 明确限制

- 一次申请最多 31 个自然日；跨年必须拆单；半天/小时仅单日，结束可为 24:00。
- 每日政策时段连续，没有自动午休、分段班次或未经确认的法定额度。
- 月度累计以已完成且被确认雇佣完整覆盖的日历月为单位；没有日比例折算、自动结转/到期或后台定时累计。GET 显示待累计额，提交或 HR 明确累计才记流水。
- 没有审批代理/自动替补/在途流程修复；无可用审批人时，由申请人撤回待审单，HR 发布修正版本后重新申请。已批准假期暂不能通过撤回接口取消。
- 每个政策/年度的余额接口展示最近 100 笔流水，数据库保留完整历史。薪资自动扣减、封账联动和工资来源结算属于后续批次。
- 本轮 HR 仅验证 SQLite 与本地 D1，不代表 PostgreSQL/MySQL、生产部署或外部银行通道已经验收。
