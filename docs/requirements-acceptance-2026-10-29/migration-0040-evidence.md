# 0040 鞋码：完整隔离迁移链

从空的 SQLite/libSQL 和本地 D1 各执行 0000 至 0039 的全部 39 个现存迁移文件，再执行 0040。测试命令与[输出日志](evidence/migration-chain-0040.log)：

```powershell
node --import tsx work/migration-audit-0040.mts 2>&1 | Tee-Object -FilePath docs/requirements-acceptance-2026-10-29/evidence/migration-chain-0040.log
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

两种数据库均通过以下检查：合成人员的姓名、公司、旧雇主和版本保留，新增鞋码为空；0040 与故意失败的语句在同一批次执行时回滚，未留下新列；成功后重复执行被拒绝。迁移后的人员表全部列定义与本地 D1、使用当前 Drizzle schema 新建的隔离库一致。

测试只包含少量合成旧数据及人员表的列定义，不代表真实历史库全部数据、全部约束或生产升级已验证。未操作生产数据库；日志不包含账号、密钥或真实个人资料。脚本位于 `work/`，是本地验收工件。
