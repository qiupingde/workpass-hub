# 跨夜排班请假隔离复测（2026-11-02）

基准提交 `9242485`；测试文件 `tests/hr-scheduling.test.ts` SHA-256 `d5df73e2e617df9bec9234d71301aff24261c1186d438e42482b9b4a5afa528d`。在隔离临时数据库中分别执行：

- SQLite：`HR_ROSTER_LEAVE_TEST_GATE=1 node --import tsx --test --test-name-pattern="isolated roster integration submits and approves real overnight leave exactly once" tests/hr-scheduling.test.ts`，[结果 1/1](evidence/leave-roster-current-sqlite.log.txt)。
- 本地 D1 适配器：同一命令额外设置 `HR_SCHEDULING_D1=1`，[结果 1/1](evidence/leave-roster-current-d1.log.txt)。

测试用合成租户与人员，通过实际路由处理器验证一个跨夜班次的假期预览、提交和审批及相关防重复与权限检查。此测试将 schema 复制到临时目录、放宽候选约束并应用测试夹具；`HR_ROSTER_LEAVE_TEST_GATE` 是测试门禁。它并未执行生产迁移或证明生产已启用，也不代表浏览器、真机、全部班次或跨年规则完成验收。具体断言和依赖以测试文件为准。
