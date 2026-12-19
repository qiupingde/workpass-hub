# 工时数量：请假外溢与并发来源保护

2026-11-01，使用合成数据；不开放按班次计假。`loadQuantitySources` 现在查找员工已批准请假的实际片段日期，避免仅按父申请日期遗漏跨午夜外溢；对缺失或不一致的受管片段及孤儿片段拒绝计算。保存时原子核对父请求身份、版本、起止日期、受管标记和该范围内所有片段的日期/分钟集合；未改变父版本但片段或日期变化时拒绝使用旧快照。范围以当前数量计算的实际来源日期为准，无法推断缺失的未知片段日期。真实历史库、浏览器、客户端及生产性能未验证。

隔离真实服务的定向测试 `tests/hr-work-quantities.test.ts` 中 “quantity sources detect overflow leave and recheck exact managed intervals atomically”：SQLite/D1 各 1/1，通过的日志 `work/business-journey-20261029/quantity-overflow-guard-{sqlite,d1}-final2.log`。首轮失败是夹具使用未来日期导致考勤正常拒绝，保留在不带 final 的日志中；已改用当前新加坡日期。完整回归和 D1 31 日容量测试另见对应 final2 日志，须在确认实际结果后引用。

考勤冲突方面，损坏或孤儿受管片段已知外溢日现在也全天保守阻断，正常完整片段的相邻时段仍可用；相关两个隔离定向通过。最初 D1 全量运行出现表达式深度限制，保留 `leave-corrupt-overflow-full-d1.log`，重构 SQL 后定向成功；最终应只采用后续完成的 full-final 日志。以上不意味着已完成班次计假、实际换班保护或多段产品功能。

冻结源码的全量复测：`quantity-overflow-full-sqlite-final2.log` 与 `quantity-overflow-full-d1-final2.log` 各 17/17；D1 的 31 个合成完整业务日容量回归 `quantity-overflow-rich-capacity-d1-final2.log` 1/1（约 121 秒），仅反映本地隔离服务，不是生产性能承诺。实际片段损坏和跨日考勤修复后的完整请假+考勤套件 `leave-corrupt-overflow-full-{sqlite,d1}-final.log` 各 53/53。原 D1 全套表达式深度错误已通过减少嵌套修复并保留失败日志。当前数据库 CHECK 要求受管 duration_minutes > 0，零时长不被现行数据库和公开提交支持，因此未为此假设改动生产逻辑。

独立只读复核在 SQLite/D1 测试通过：真实 guard 覆盖有效外溢、员工与跨租户拒绝、元数据删除和请求版本未变时片段变化；`quantity-overflow-independent-{sqlite,d1}.log`。对 BE06/BE08 和外溢真实服务用例各 3/3。复核时 `source-data.ts` SHA-256：`928969f9d0fe19c5584d306e68eeb4cdd360f5c1de8e31c4fc12881108e6c96e`。测试不能覆盖所有并发、真实历史库或生产性能。
