# 0042–0043 完整隔离迁移链验证

2026-11-01：从空 SQLite/libSQL 和本地 workerd D1 各按顺序实际执行现存 0000–0041 的 41 个迁移文件，然后分别以批次执行 0042、0043。两库预先插入同一组仅供测试的公司、人员、旧申请及申请快照。脚本为 `work/migration-audit-0043.mts`，输出为 [migration-chain-0043.log](evidence/migration-chain-0043.log)。

两库中，0042 和一条故意失败语句同批次运行均回滚，归属表未残留；正式执行后新归属、有效槽及撤销表均为空，重复执行被拒绝。0043 同样测试失败回滚和重复执行拒绝。迁移后合成旧申请的公司、人员、雇主、主承包商、版本及原提交快照与独立快照均保留，新增 `arrival_on` 为 null。比较两库 0042 相关表、索引、触发器的 SQLite schema 定义及申请表列定义，结果一致。

验证只涉及少量合成的旧申请/快照，不含已有补假来源、真实历史库、所有业务数据及生产部署；回滚结论仅适用于测试所用的 libSQL `batch` 和本地 D1 `batch`，不能推断其他迁移执行工具的事务行为。0042 业务级约束有另外的独立定向测试，本次迁移链不替代它们。整个测试未连接远程 D1 或生产库。

```powershell
node --import tsx work/migration-audit-0043.mts 2>&1 | Tee-Object -FilePath docs/requirements-acceptance-2026-10-29/evidence/migration-chain-0043.log
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```
