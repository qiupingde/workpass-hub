# 后端与请假审批验收 — 2026-10-26

基线：`3c964a0`，在本地未提交的 QA 修复上验证。Windows / Node `v24.13.0` / pnpm `10.20.0`。本报告只覆盖后端；网页、安卓和真实人脸模型另有验收。

## 本轮结论

- 已运行全部 **34 个** `tests/*.test.ts`，包含 **24 个 HR 套件**。最终 **295 个测试节点：293 通过、2 跳过、0 失败、0 取消**；HR 部分 234 项全部通过。节点含参数化子测试，不等于需求完成数。
- 独立真实本地 workerd D1：`atomic` 11 项 + `hr-leave` 12 项，**23/23 通过**。这是同一业务在另一数据库实现上的复测，不与 SQLite 数量相加冒充独立需求覆盖。
- TypeScript `tsc --noEmit` 最终退出码 **0**。
- 两个跳过项仅为 Windows 无法表达的 Unix `0600` 权限位检查。密钥不输出、CLI 鉴权和管道输入功能仍实际执行通过；**Windows ACL 未验收**。
- 未连接生产数据库，未调用真实支付网关，未发送外部消息。付款相关结果是本地状态机、幂等、退款与额度验证，不能表示银行发薪接口完成。

## 发现与修复

初始全量日志为 297 节点、285 通过、12 失败：10 个旧通用套件在 Windows 删除仍打开的 SQLite 文件造成 EBUSY；另外 2 项把 Windows `stat.mode` 当作 Unix 权限位。修复使用关闭真实 libsql 客户端、释放 native statement、有限重试的已有清理方式，清理失败仍报错。

权限位断言调整后，实际跑到的管理员 CLI 暴露 `/dev/stdin` 不兼容 Windows。已改为读取 `process.stdin`，同时验证传入密钥与 JSON 请求体的两个路径；密钥仍不会出现在输出。POSIX 权限检查保留为非 Windows 子测试，Windows 明确跳过。

原 D1 atomic 测试依赖已不存在的根 `wrangler.jsonc`。现每次生成临时配置，使用虚拟数据库 ID 和本地持久目录，不引用部署配置、账号、R2 或真实 D1。atomic 与新增的 leave D1 模式共用该 helper。

新增请假 5 项、撤回通知 1 项。新增 fixture 初测因缺成员 version 被现有乐观锁正确拒绝；补齐 fixture version 后通过，未放宽业务锁。TypeScript 对 fixture 可空绑定的一项报错也已修复。**本轮未修改请假业务规则、未增加流程引擎、未改 Web/安卓/messages。**

初始数量包含 10 个失败 after-hook 产生的额外节点；最终数量移除了这些失败节点，新增 6 个回归用例和 2 个明确跳过的权限子测试，故不能直接用两次数量相减推断删测。

## 请假与身份专项证据

以下用例名称均取自本轮实际运行日志；完整逐用例结果、文件与可解析源码行号见 [backend-results.json](backend-results.json)。

| 检查点                                                 | 具体实际用例                                                                                                                                                                                                                                                                                                                                                                                                                                | 结果 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| LEAVE-01 跨公司与本人范围                              | `review requires every assignment date, rejects gaps and foreign IDs, and forbids self approval`<br>`HTTP refreshes company access and employee binding on an existing authenticated session`                                                                                                                                                                                                                                               | 通过 |
| LEAVE-02 身份绑定变更/原申请人自审                     | `revoked membership and changed employee binding cannot commit a request or receipt`<br>`rebinding and promoting an applicant does not allow self approval or idempotency key reuse`                                                                                                                                                                                                                                                        | 通过 |
| LEAVE-03 每一个申请日期的派工范围                      | `review requires every assignment date, rejects gaps and foreign IDs, and forbids self approval`<br>`adjacent assignments cover every leave date, and withdrawing coverage removes review authority`                                                                                                                                                                                                                                        | 通过 |
| LEAVE-04 无权限和撤销审批角色                          | `review requires every assignment date, rejects gaps and foreign IDs, and forbids self approval`<br>`revoked reviewer role blocks a stale context without a transition or audit`                                                                                                                                                                                                                                                            | 通过 |
| LEAVE-05 审批/撤回及审批/审批竞争                      | `competing review and withdrawal commit one final state and transition audit`<br>`two reviewers cannot approve and reject the same version or repeat a terminal transition`                                                                                                                                                                                                                                                                 | 通过 |
| LEAVE-06 幂等请求/重叠/日期与理由输入                  | `submit binds the caller, paginates and handles concurrent retries with one audit`<br>`overlap races, inclusive endpoints, invalid dates and date-range limit are enforced`                                                                                                                                                                                                                                                                 | 通过 |
| LEAVE-07 审批审计、拒绝/撤回释放日期、不自动改薪资工时 | `withdrawal and rejection release dates; approval is final and creates no payroll or time`                                                                                                                                                                                                                                                                                                                                                  | 通过 |
| LEAVE-08 收件箱随审批或撤回同步，无外发                | `real leave submission produces reviewer inbox work and approved results for only the employee; reading is never approval`<br>`leave result window is 30 days and old result/changed employee bindings cannot be marked read`<br>`leave reviewer notifications reuse complete dated assignment scope and exclude self review`<br>`cancelling leave removes reviewer work and produces only an employee result without an external delivery` | 通过 |
| IDENTITY-01 账户绑定唯一、跨租户、旧身份与工时写入     | `employee binding is explicit, tenant scoped, unique, and unavailable to employees`<br>`mobile time command retries are idempotent and approval preserves role and version checks`<br>`competing account bindings cannot attach one person twice`<br>`binding changes invalidate stale write context and bootstrap reports scoped identity`                                                                                                 | 通过 |
| PAYROLL-01 员工仅能查看本人已批准工资安全投影          | `employees receive only their approved payroll amounts, not drafts or snapshots`                                                                                                                                                                                                                                                                                                                                                            | 通过 |

## 当前审批能力的真实边界

`src/modules/hr/leave.ts` 把审批人规则固定在服务端：管理员/HR 可审本公司其他人的申请；工头必须覆盖申请范围中的每一个日历日期；原提交账号与当前绑定员工均不能自审。`pending` 只能由首个成功的版本化动作变为 `approved`、`rejected` 或 `cancelled`，后续竞争或重试不会产生第二次审批审计。

`hr_leave_request` 只有单个 `reviewedBy / reviewedAt / reviewReason`，没有流程定义、流程实例、审批节点、转移或代理实体。**现有系统不支持配置审批层级、条件分支或委托审批。** 这属于用户本轮询问的增强项，不能倒写成两份原 Word 或 181 检查点已经要求的内容。

本轮验证的日期为 1–31 个完整日历日期，四种请假类型、必填理由、pending/approved 重叠禁止。未实现余额/额度、半天小时、证明附件、自动扣薪或法定假期计算。通知仅为站内投影，标读不触发审批；审批、拒绝或撤回后从当前源状态重新计算。

## 逐文件运行结果

| 测试文件                                | 通过 | 跳过 | 失败 |
| --------------------------------------- | ---: | ---: | ---: |
| `tests/admin-agent.test.ts`             |   15 |    2 |    0 |
| `tests/admin-password.test.ts`          |    4 |    0 |    0 |
| `tests/atomic.test.ts`                  |   11 |    0 |    0 |
| `tests/credits-guards.test.ts`          |    4 |    0 |    0 |
| `tests/hr-agent-codex-bounds.test.ts`   |    6 |    0 |    0 |
| `tests/hr-agent-matrix.test.ts`         |   48 |    0 |    0 |
| `tests/hr-agent-pdf-boundaries.test.ts` |    3 |    0 |    0 |
| `tests/hr-agent.test.ts`                |   17 |    0 |    0 |
| `tests/hr-core.test.ts`                 |   12 |    0 |    0 |
| `tests/hr-db-push.test.ts`              |    3 |    0 |    0 |
| `tests/hr-deadlines.test.ts`            |    3 |    0 |    0 |
| `tests/hr-documents.test.ts`            |    5 |    0 |    0 |
| `tests/hr-face.test.ts`                 |   14 |    0 |    0 |
| `tests/hr-ipa.test.ts`                  |    4 |    0 |    0 |
| `tests/hr-leave.test.ts`                |   12 |    0 |    0 |
| `tests/hr-localization.test.ts`         |    7 |    0 |    0 |
| `tests/hr-message-catalog.test.ts`      |    2 |    0 |    0 |
| `tests/hr-mobile-inbox.test.ts`         |   10 |    0 |    0 |
| `tests/hr-mobile.test.ts`               |    7 |    0 |    0 |
| `tests/hr-notifications.test.ts`        |   36 |    0 |    0 |
| `tests/hr-onboarding-files.test.ts`     |    3 |    0 |    0 |
| `tests/hr-onboarding.test.ts`           |    7 |    0 |    0 |
| `tests/hr-operations.test.ts`           |   14 |    0 |    0 |
| `tests/hr-passport.test.ts`             |    9 |    0 |    0 |
| `tests/hr-payslip.test.ts`              |    4 |    0 |    0 |
| `tests/hr-private-files.test.ts`        |    3 |    0 |    0 |
| `tests/hr-rate-limit.test.ts`           |    1 |    0 |    0 |
| `tests/hr-verification-fixes.test.ts`   |    4 |    0 |    0 |
| `tests/initial-role.test.ts`            |    2 |    0 |    0 |
| `tests/payment-guards.test.ts`          |    6 |    0 |    0 |
| `tests/payment-idempotency.test.ts`     |    3 |    0 |    0 |
| `tests/refund.test.ts`                  |    5 |    0 |    0 |
| `tests/user-events.test.ts`             |    5 |    0 |    0 |
| `tests/user-timeline.test.ts`           |    4 |    0 |    0 |

## 可复现命令与日志

工作目录为仓库根目录。基础命令如下；本轮额外附加 TAP 与 JSON reporter 参数记录了逐例结果，精确命令保存在 JSON。

```powershell
npx --yes pnpm@10.20.0 exec tsx --test --test-reporter=tap tests/*.test.ts
$env:ATOMIC_D1='1'
$env:HR_LEAVE_D1='1'
$env:WRANGLER_SEND_METRICS='false'
npx --yes pnpm@10.20.0 exec tsx --test --test-reporter=tap tests/atomic.test.ts tests/hr-leave.test.ts
Remove-Item Env:ATOMIC_D1
Remove-Item Env:HR_LEAVE_D1
npx --yes pnpm@10.20.0 exec tsc --noEmit
```

- 全量原始结果：`work/qa-2026-10-26/backend-final.tap`；逐例：`backend-cases.jsonl`。
- D1 原始结果：`work/qa-2026-10-26/d1-final.tap`；逐例：`d1-cases.jsonl`。
- 类型检查：`work/qa-2026-10-26/backend-typecheck-final.log`（空输出，退出码 0）。
- 保留失败基线：`backend-baseline.tap`、`focused-regressions.tap`、`backend-typecheck.log`；修复后的专项结果：`focused-regressions-final.tap`（37 通过 / 2 跳过 / 0 失败）。
- 逐例 reporter：`work/qa-2026-10-26/reporter.mjs`。

## 未验收项

| 范围                                                                                      | 本机条件与结论                                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL atomic transaction backend                                                     | No ATOMIC_PG_URL provided; psql absent; Docker daemon unavailable. Existing tests/tsconfig.pg.json and ATOMIC_PG_URL harness require a disposable local PG server plus psql. |
| MySQL transaction backend                                                                 | mysql absent, Docker daemon unavailable; no MySQL-specific test harness/schema mapping under tests. Current HR tables are SQLite/D1 schema only.                             |
| Windows credential-file ACL                                                               | POSIX mode bits are inapplicable; two explicit skipped subtests. No ACL certification from these tests.                                                                      |
| Actual payment/refund gateways, deployed cloud services, external WhatsApp/email delivery | Deliberately not called; results cover isolated business state and simulated/local boundaries.                                                                               |
| Face recognition model accuracy/liveness and camera performance                           | hr-face.test.ts uses a local HTTP provider stub for backend authorization/concurrency. Real models and UI are assigned to root; not certified by this report.                |
| All HR suites on D1, PostgreSQL or MySQL                                                  | D1 run includes atomic and leave only (23 cases); full 34-file run is local SQLite. Do not extrapolate across backends.                                                      |

PostgreSQL 现有 harness 需提供一次性本地 `ATOMIC_PG_URL`、`psql`，并设 `TSX_TSCONFIG_PATH=tests/tsconfig.pg.json`。本机未提供 URL、无 psql/mysql；Docker 命令存在但 Linux daemon 管道不存在，WSL 仅有 docker-desktop 分发。故未启动或连接外部数据库，也未声称 PostgreSQL/MySQL 通过。

测试覆盖按上面的具体断言与 JSON 逐例证据理解；总通过数不是 181 个需求点完成的证明。
