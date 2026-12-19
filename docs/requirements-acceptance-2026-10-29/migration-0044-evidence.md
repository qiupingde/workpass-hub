# 0044 预支审核完整隔离迁移链验证

2026-11-01，在隔离 SQLite/libSQL 和本地 workerd D1 中，分别从空库按顺序实际执行现有 0000–0043 迁移，再执行 `0044_advance_approval.sql`。测试基于 `work/migration-audit-0044.mts`，输出见 [迁移日志](evidence/migration-chain-0044.log)。没有连接远程 D1 或真实数据库。

在两种数据库插入同一公司、人员及草稿、已发放和作废三条合成旧预支，包含金额、已分配/归还、发放日期、币种及版本；0044 升级前后逐列比较一致，审核表初始为空，**不会为历史记录自动补审核**。0044 与故意失败语句置于同一 `libSQL batch('write')` / D1 `batch` 内时会整体回滚；正常执行后再执行会被拒绝。再插入合成审核记录，验证更新、删除均被触发器拒绝；两库的表、索引和触发器 SQL 一致。触发器按完整 `CREATE ... BEGIN ... END` 语句执行。

这些结论只针对测试所用批量执行器和少量合成数据，不证明其他迁移工具具备相同事务行为，不覆盖真实历史库及其付款/分配/审核完整业务，也不是生产迁移或上线授权；应先备份并在目标环境验证。既有已发放记录无审核不等于通过了当前独立审核，兼容和后续可操作性应结合服务测试审查。0042/0043 相关验证同时记录在 [原迁移说明](migration-0043-evidence.md)。

```powershell
node --import tsx work/migration-audit-0044.mts 2>&1 | Tee-Object -FilePath docs/requirements-acceptance-2026-10-29/evidence/migration-chain-0044.log
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```
