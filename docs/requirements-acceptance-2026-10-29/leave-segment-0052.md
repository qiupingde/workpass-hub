# 0052 请假片段完整性升级说明

## 作用与边界

0052 仅审计并强化现有 fixed 模式片段。若随后应用 0053，索引物理定义会改变为对空业务日的部分唯一；该阶段仍禁止非空业务日，详情和外部 SQL 兼容阻塞见 [0053 升级说明](leave-segment-0053.md)。它保留 `hr_leave_segment_request_date(request_id,date)` 唯一索引，保留 0050 对 `calculation_mode='fixed'` 和 `business_date IS NULL` 的限制，不开放按班表计假或同一申请同日多片段。历史数据不会被自动修复、删除或重算。迁移须与服务版本一起评估，且迁移不安装于仅用 Drizzle schema push 建立的数据库。

迁移审计每个现存片段：父申请存在且租户一致；公司和人员存在且人员属于同一租户；日期是有效标准日期且位于固定申请日期内；分钟字段为整数，范围合法且计费分钟等于区间长度。出现任何一项问题，迁移整个批次失败，旧记录、旧索引、旧结构保留。无片段旧申请不在本次片段审计范围；假额、工资与申请总量是否一致需要另行审计。

0052 在成功后安装新写入和更新触发器，并防止修改/删除/替换父申请、人员或公司导致既有片段归属失效。现有业务操作仍受原有授权和冲突校验约束。历史源系统存在不符合上述规则但业务上被认为正确的记录时，必须人工调查来源并明确经审计的修复方案；不得简单删除或自动填补以绕过检查。

## 运维准备（本次未执行生产操作）

1. 在隔离环境使用生产数据的适当脱敏副本和同版本引擎排练完整有序迁移，先验证备份可还原并记录数据及迁移版本；不在日志输出员工资料。独立评估历史损坏和运行窗口，获得必要的组织授权。
2. 下列查询只给出不合格片段数量；保留输出权限控制。不得把 0 视为完整假额或工资审计。迁移本身会在同一原子批次再次验证，以防预检后出现写入竞态。按部署工具要求将整个迁移文件作为一个 SQLite 事务或 D1 原子批次执行；禁止逐语句拆开提交。

```sql
SELECT count(*) AS invalid_segment_count
FROM hr_leave_segment s
LEFT JOIN hr_leave_request r ON r.id=s.request_id AND r.company_id=s.company_id
LEFT JOIN hr_company c ON c.id=r.company_id
LEFT JOIN hr_person p ON p.id=r.person_id AND p.company_id=r.company_id
WHERE r.id IS NULL OR c.id IS NULL OR p.id IS NULL
   OR typeof(s.date)<>'text' OR length(s.date)<>10 OR date(s.date,'+0 days') IS NOT s.date
   OR s.business_date IS NOT NULL OR s.date<r.start_on OR s.date>r.end_on
   OR typeof(s.start_minute)<>'integer' OR typeof(s.end_minute)<>'integer' OR typeof(s.charge_minutes)<>'integer'
   OR s.start_minute<0 OR s.end_minute>1440 OR s.end_minute<=s.start_minute
   OR s.charge_minutes<>s.end_minute-s.start_minute;
```

3. 如果审计失败，停止升级并保留原库、备份及无敏感内容的错误证据；由数据负责人核查，不要修改已发布历史迁移。失败批次应无 `_hr_leave_segment_0052_audit` 表及 0052 触发器。核查后重新备份并重新执行完整审计。
4. 回滚脚本位于 `migrations/rollback/0052_leave_segment_integrity.sql`，只删除 0052 的十一个触发器，不修改记录和索引。回滚前确认无后续迁移依赖这些触发器，并按部署工具要求更新迁移登记；整个脚本必须在同一事务/批次执行。回滚会移除写入保护，重新应用前须再次审计，不能把脚本当作历史数据修复。生产执行及恢复需依照实际 D1/SQLite 运维流程另行审批。

## 未交付的下一阶段

`tests/fixtures/roster-leave-multi-segment-gated-candidate.sql` 是**不可部署**的试验候选。它在模拟未来允许 roster 的隔离表上演练：保留旧 fixed 请求同日单段，允许经证明的同日不重叠 roster 片段，拒绝超出证明的写入、修改和删除。它不是正式迁移、没有移除 0050 限制，也没有对旧客户端开放。它的单片段匹配检查不替代完整快照、所有片段齐全性、来源真实性或事务中版本守卫。

正式发布之前还需：确定并实现旧 Android/Web 客户端对 roster 数据的能力门禁和兼容行为；完成完整申请、来源快照、权益、审批、换班并发、工资归属/舍入/冲正、考勤与日历消费者；核实跨夜、跨工资周期、跨年规则；在 SQLite 和 D1 用真实服务及完整迁移链测试并检查真实历史脱敏副本；制定数据库备份、回滚与发布顺序。候选测试与 0052 不代表这些条件已经满足。
