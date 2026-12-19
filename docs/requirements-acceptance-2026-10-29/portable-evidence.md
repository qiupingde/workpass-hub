# 可随仓库保存的局部测试证据

这四份文件是隔离测试输出的原始文本副本，经逐行检查，仅包含合成测试名称与测试结果。其 SHA-256 和关联测试源码在归档时的 SHA-256 见 [清单](portable-evidence.json)。原文件修改时间仅是文件系统时间，不是经过独立认证的执行时间；源码摘要也只能证明归档时内容，不能证明运行时一致。工作区当时有未提交变更，因此这些记录不等价于某个提交的完整验收。

| 记录                                                                                     | 隔离环境 | 验证范围与限制                                               |
| ---------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------ |
| [leave-overlap-sqlite.log.txt](portable-evidence/leave-overlap-sqlite.log.txt)           | SQLite   | 余额充足时并发重叠小时请假仅一笔成功；不证明排班计假完整支持 |
| [leave-overlap-d1.log.txt](portable-evidence/leave-overlap-d1.log.txt)                   | 本地 D1  | 余额充足时并发重叠小时请假仅一笔成功；不证明排班计假完整支持 |
| [claim-tenant-clock-sqlite.log.txt](portable-evidence/claim-tenant-clock-sqlite.log.txt) | SQLite   | 报销租户时区、权限和事务日期守卫；不含跨时区付款端到端       |
| [claim-tenant-clock-d1.log.txt](portable-evidence/claim-tenant-clock-d1.log.txt)         | 本地 D1  | 报销租户时区、权限和事务日期守卫；不含跨时区付款端到端       |

其他原先指向 `work/` 的材料没有复制进入仓库；逐项清单在 [检查点](checkpoints.md) 中标记为“未随仓库提供”。这些本地路径仅供原环境定位，不可在新克隆中打开，也不能视为可复核证据。历史结论保留其原状，使用者需重新执行或取得经审查的原始证据后才能确认。

所存测试输出不证明生产配置、真实人员、真实银行或全部需求已验收。
