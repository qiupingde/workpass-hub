# 0041 主承包商：完整隔离迁移链

从空的 SQLite/libSQL 和本地 D1 各按顺序实际执行 0000 至 0040 的全部 40 个现存迁移文件，再执行 0041。测试命令和[输出日志](evidence/migration-chain-0041.log)：

```powershell
node --import tsx work/migration-audit-0041.mts 2>&1 | Tee-Object -FilePath docs/requirements-acceptance-2026-10-29/evidence/migration-chain-0041.log
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

两个数据库均保留了合成旧申请的人员、公司、雇主、版本、申请快照和独立快照行；新增主承包商字段为空。0041 与故意失败语句作为同一批次执行时回滚，新列未留下；迁移成功后重复执行被拒绝。迁移后的申请表列定义与本地 D1 及当前 Drizzle schema 新建的隔离库一致。

本次只验证少量合成旧数据和申请表列定义，不代表真实历史库全部数据、所有约束或生产升级已验证。未使用生产数据库；日志不包含账号、密钥或真实个人信息。脚本位于 `work/`，是本地验收工件。
