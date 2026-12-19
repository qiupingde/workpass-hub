# 排班计假：历史能力发现与 lot-funded HTTP 隔离验证

生产排班计假仍关闭。本次仅在 `NODE_ENV=test` 且 `HR_ROSTER_LEAVE_TEST_GATE=1` 时运行，测试数据库由程序临时创建；D1 使用本地 workerd，不连接云端。

`discoverLeaveFormats` 在没有可申请的当前排班政策时，仍按现有逐单权限识别可读的历史排班申请；有 `leave.entitlement` 的人员可发现历史销假审核能力。历史存在不赋予任何单据操作权限，也不会开启新申请：`submit` 仍为 false。响应前重新检查当前身份。实际应用接口仍逐次校验权限、v2 标记和不可变来源证明。

历史额度账户即使没有关联请假单，也可由本人或额度管理员发现 v2。账户、明细和收据优先使用当前政策，缺失时回退到同租户同政策 key 的最近已发布历史版本；退役政策不会产生新的待累计，也不会允许新授予、授予冲回或维护写入。旧端仍不能读取 roster 数值。该语义不代表已实现正式政策退役配置界面。

`tests/hr-scheduling.test.ts` 的 `isolated roster integration` 用例在 SQLite 和本地 D1 均通过，覆盖：

- 取消所有当前排班政策后，申请人发现并经 HTTP 读取自身历史，不能新申请；无关员工无法发现历史，额度管理角色可发现销假审核能力。
- 分别以 HR 和员工真实路由完成分钟额度政策、授予 900 分钟、夜班申请、审批和销假。数据库断言申请预留 450 分钟，批准转为已用 450 分钟，销假后预留及已用均归零。
- 同一用例还包含普通余额、不同角色、并发审批、来源证明被篡改、跨夜片段和旧客户端拒绝的测试。

复现：`HR_ROSTER_LEAVE_TEST_GATE=1 node --import tsx --test --test-name-pattern='isolated roster integration' tests/hr-scheduling.test.ts`；D1 额外设置 `HR_SCHEDULING_D1=1`。测试夹具仅改写其临时 schema 的关闭约束，并断言改写成功；并非执行生产迁移。

最终重跑的 TAP 输出：[SQLite](roster-v2-funded-http/sqlite.log.txt)、[本地 D1](roster-v2-funded-http/d1.log.txt)。

额度账户的定向与固定模式全套回归使用 `tests/hr-leave-entitlements.test.ts`，D1 通过 `HR_ROSTER_INTEGRATION_D1=1` 切换；日志：[SQLite](roster-v2-funded-http/entitlement-sqlite.log.txt)、[本地 D1](roster-v2-funded-http/entitlement-d1.log.txt)。

最终历史账户与能力发现的定向输出：[SQLite](roster-v2-funded-http/retired-sqlite.log.txt)、[本地 D1](roster-v2-funded-http/retired-d1.log.txt)，测试名称 `retired roster funded accounts`。固定模式全套回归在最后一项仅涉及能力发现的补丁之前运行，新的历史账户能力在上述定向测试中复验。

六份 TAP 日志逐行检查后仅包含测试名称、执行结果和耗时，未见账号、凭据、个人数据或本地路径；以原始字节复制到可版本控制的 `.log.txt` 文件，SHA-256 如下：

| 文件                       | SHA-256                                                            |
| -------------------------- | ------------------------------------------------------------------ |
| sqlite.log.txt             | `F589246E3B2E7F4EDC999FAF3F4E80F74B3E04BB45FE208DCDA005B18BA88906` |
| d1.log.txt                 | `45EE521904474C08D9B26F2412168FE9B26C99435878C5F98AC095E709C13E68` |
| entitlement-sqlite.log.txt | `5324DDC65AD921BE5DF22654959B77962D900F8B6D4D7FDCE41D3B6D9E1DBA52` |
| entitlement-d1.log.txt     | `E0780A590702DB1BA00AE62157B42E5B036D631BFD7BB8AB48D9B9E3BA0230D0` |
| retired-sqlite.log.txt     | `FB6F558E24F4D918A0AFE7D5812F106DA614A0FD05257439A67B4C22E3D77083` |
| retired-d1.log.txt         | `F3BBD728AC1738FBF33A37916180DDECAF531CBAA234F1B9925C8E9BB7A16072` |

0050 在表列级 CHECK 中固定 `calculation_mode='fixed'` 和 `business_date IS NULL`。正式启用需要先在隔离环境完成审阅后的两表重建迁移，确保 0051 的 proof 外键与不可变触发器、0052/0053 的跨表约束和触发器、索引及历史记录全部保留，并解决现有迁移链漂移；之后已编写仅供隔离验证的 [存储重建候选](../../migrations/candidates/0075_roster_storage_review.md)，并非正式迁移：历史候选编号曾被占用，现已重编候选；正式发布仍需复核当时的迁移链，且尚无可部署的逐租户功能开关。跨年仍拒绝：余额按开始年份记账，必须先由租户政策明确归属，再设计跨年逐年预留、批准及销假返还，不能根据自然日猜测政策。以上单项用例不代表所有入口和并发时序均已验收。
