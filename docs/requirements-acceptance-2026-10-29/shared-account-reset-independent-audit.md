# 共享员工账号重置：独立复核

2026-11-01，隔离合成 SQLite 与本地 workerd D1，不连接真实数据库。复核的 `src/modules/hr/core/employee-login.ts` SHA-256 `E23846FB2B3E238BBD46C9CF320B891188784D47AFD90DC8C9FAB22A879F2876`。任何其他源码版本应重新验证。

- 预检与公司锚点的原子守卫均检查是否存在其他公司的成员关系；该查询没有 active 过滤，其他公司成员即使停用也阻断重置。受测试员工原凭据和会话保持不变。此为保守隔离策略，不表示共享账号已有自助恢复。
- 修复前 `sqlite-before.log` 的隔离注入表明，在预读后删除目标成员或 credential，原实现仍返回成功并删除全局 session；后者返回的新密码没有对应的 credential。注入是数据库并发实验，并未证明公开接口可执行删除。`d1-before.log` 因源码已更新而实际读取修复版本，不能作为 D1 修复前复现证据。
- 修复后 `audit-final.mts` 在 `sqlite-after-final.log` 和 `d1-after-final.log` 各覆盖七种预读后变更：目标成员删除、停用、人员删除、credential 删除、密码并发变化、登录映射删除和 managed 标记变化。所有操作均拒绝，原 session 保留；原密码或注入后的外部密码状态未被重置。另验证另一租户 inactive 成员同样被拒。该脚本无真实账户。
- 正常单租户公司创建账号的密码重置、旧密码失效及全局 session 注销由 `tests/hr-employee-login.test.ts` 中现有用例覆盖；拥有自己账号的员工由该用例验证不能由 HR 直接重置。本次竞态实验只验证 SQLite/D1，不推断 PostgreSQL/MySQL 的隔离级别。

**恢复缺口：** 公司创建的 managed 账号使用 `@employee.workpass.invalid` 占位邮箱。加入其他租户后公司 HR 被拒绝重置；当前网页忘记密码按邮箱发信，安卓员工登录页没有对应无邮箱找回流程。提示联系支持并不构成已实现的共享账号身份核验与恢复能力。是否存在人工支持流程未验证；不能把它宣称为已完成。
