# 受管请假损坏片段与审批：独立复核

2026-11-01，隔离合成 SQLite 和本地 workerd D1；无真实员工和工资。最终被测 `leave.ts` SHA-256 `7DDB67DD047F868E85CE8CBCC85C32B9154DB8B587B375CA4420EB4B182859C4`，`leave-management/requests.ts` 为 `4C21299AA78D08001C83D1389269C5F7EE4D8DC5464AF81CB0221B35C75AFBEB`，`leave-attendance.ts` 为 `D0E4479C02037E2BB94C9112D569D87FE949CBB9B335FD37B14711E8C96AD400`。源文件变化需重验。

修复前 `managed-missing-before-sqlite.log` 通过真实 `leaveCommand` 复现：外部故障注入删除受管元数据后，带剩余片段/审批信息的请求被当作 legacy 批准，状态 approved，但已预占 480 分钟仍未结算。未证明公开 API 可以删除该数据，不将注入当作普通用户攻击。

修复版独立 `audit.test.ts` 使用真实服务和临时数据库，SQLite 与 D1 各 6/6：

- 首次读取前 metadata 缺失：审核与取消均拒绝，余额仍预占、没有错误释放；
- 不同员工越权请求先返回 403，错误不暴露损坏信息；
- 预检后删除 metadata 或同步更改时长和片段：最终审核被阻断；
- 预检后更改元数据及片段：取消被阻断，原预占未被错误释放。

批准范围检查位于孤儿痕迹检查之前；受管全字段快照在公司 `createdAt` 锚点复验。测试结果见 `work/business-journey-20261029/leave-independent-audit/{sqlite,d1}-final.log`。此前 `managed-delete-sqlite-before.log` 和 `managed-change-sqlite-before.log` 运行时实现代理已并行修改，应视为修复版本观察，不是修复前证据。

边界：如果受管元数据、片段、审批任务、额度账本和事件等所有区分痕迹都被外部删除，当前没有独立不可变模式标记可辨识孤儿，不能证明全部损坏都能识别。缺失片段延伸到父日期范围以外的自然日不可推断；按班次计假仍未开放。测试不证明真实生产历史、真机、浏览器或其他数据库隔离级别。
