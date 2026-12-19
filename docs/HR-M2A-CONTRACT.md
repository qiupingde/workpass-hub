# M2-A 冻结接口契约

日期 2026-10-27，基线 b3046c6。类型源 `src/config/hr/scheduling.ts`。本文件是实施契约，不是验收报告。M2-A 不包含设备采集、GPS、离线、批量/团队自动排班、工资金额或自动批准。

## API 与权限

统一 `/api/hr/scheduling`，JSON envelope `{code,message,data}`，Cookie 会话，私有 no-store；写动作使用既有 HR CSRF/限流。所有调用必有 companyId，实时重验成员/角色/员工绑定。

GET：

- `view=configuration` → `ScheduleConfiguration`：admin/hr `canManage=true`（新权限 schedule.manage），admin/hr/foreman `canReadTeam=true`；其他角色只能其绑定本人，未绑定不能读取别人。配置无全量人员数组。
- `view=shifts&page=1&pageSize=20&status=draft|published&id=...` → `SchedulePage<ScheduleShiftVersion>`。维护者可见所有公司版本，其他有排班读取资格者仅 published；默认不隐式截成前 100 条。ID 过滤仍同范围。
- `view=people&page=1&pageSize=20&search=...&month=YYYY-MM` → `SchedulePage<SchedulePerson>`。管理者公司范围；工头须在该月份有本人负责的有效派工；其他人只有当前绑定本人。上限每页 50。
- `view=assignments&personId=...&month=YYYY-MM&page=1&pageSize=20` → `SchedulePage<ScheduleAssignment>`，按原日期范围授权，默认 active；可传 status=active|replaced|cancelled。非管理者 reason 固定空字符串，不能泄露管理更换理由。
- `view=month&personId=...&month=YYYY-MM` → `ScheduleMonth`，一个人完整业务月，不是整公司敏感列表。员工 personId 默认本人；管理者指定人；工头只获得其派工覆盖日，其他日 outside_scope，无关联班次或快照。本人无派工仍可看自己的安排。
- `view=snapshots&personId=...&month=YYYY-MM&id=...&page=1&pageSize=20` → `SchedulePage<ScheduleSnapshot>`。每条沿本人/HR/主管完整跨夜范围读取，按 ID 仍需原授权。历史快照返回的 canSaveSnapshot 固定为 false；不会继承当年保存者的权限标志。

POST `{companyId,action,data}`：

- `shift.save`：`{id?,version?,definition:ScheduleShiftDefinition,idempotencyKey}` → `{id}`。无 id 新独立链；draft 的 id/version 原地 CAS；published 的 id/version 创建同链 revision+1 draft，旧发布内容不变。code 为链内固定值，新链不可重用已占 code。
- `shift.publish`：`{id,version,idempotencyKey}` → `{id}`。draft 发布为当前版本；相同 code 的旧版 isCurrent=false，既有安排继续引用旧发布版。发布后定义不可修改。
- `assignment.save`：`{personId,shiftId,startOn,endOn,idempotencyKey}` → `{id}`，仅管理者。绑定精确 published 班次版本，范围含首尾、最多 366 日，须在班次 validFrom/validUntil 内。人员须 active，班次 enabled；同人范围重叠拒绝，不能按插入顺序覆盖。
- `assignment.replace`：`{id,version,shiftId,reason,idempotencyKey}` → `{id}`。同一原人员、同一完整范围替换，旧安排改 replaced，新安排 replacesId 指向旧单；reason 必填 1–1000。**本批不支持部分范围拆段**，UI 不得自行改原起止。
- `assignment.cancel`：`{id,version,reason,idempotencyKey}` → `{id}`，旧安排留存 cancelled。已有快照保留不重算。
- `preview`：`SchedulePreviewInput` → `SchedulePreview`。只读、本人/授权主管/HR可模拟，无幂等键；观察与休息时段由用户明确输入，不假装来自设备或现有批准工时。空 observed 返回 blocked/null buckets，不虚构零值。
- `snapshot.save`：`{input:SchedulePreviewInput,expectedFingerprint,idempotencyKey}` → `{id}`，仅管理者且人员仍 active。重新计算并核对 fingerprint，原子守卫成员、安排、班次、公司日历与已批准假期源版本/集合后存不可变 `status=preview` 快照；结果永不自动写入工时或工资。blocked 结果不可保存。重试相同 key 返回同 id，不同 payload 冲突。

## 规则、计算与 UI

班次 code 1–40（字母起始、字母数字下划线连字符），name 1–100；必须明确配置启用、有效期、七个不同 ISO weekday、work/rest/non_work。工作日必须有起止；休息/非工作日可保留计划时段但计划 normal=0。起点为业务日午夜后的 0–1439 分钟，终点最多 2880 且跨度不超过 1440；休息同一坐标、最多 8 段且位于计划区间内，可相交，计算取 union。不从中文班次名称反推时间。

观察/实际休息各最多 16 段，范围 0–2880，正长度；先 union 观察，再将固定休息与实际休息取 union，与实际出勤求交只扣一次。禁止负数、小数和 end<=start；允许 end=1440/跨夜。跨夜以实际日期拆分公假桶，不把整个夜班都归起始日。日历来自既有 M1 公司日历的明确版本，工作日例外优先于假日；没有配置需告警 calendar_unconfigured，不注入法定假日或自动把周日视为休息日。

`measurementBasis=local_clock_minutes` 明确这是公司本地民用时钟分钟模拟，不是设备 UTC elapsed；有夏令时的日期不能据此推断真实打卡持续时间，真实时间戳在 M2-B 接入。`plannedMinutes` 为计划扣固定休息后的原计划量，`expectedMinutes` 再减已批假期；`observedMinutes/netObservedMinutes/rawBuckets` 独立保留取整前原始/净量；`buckets` 是取整后的模拟量，`roundingDeltaMinutes` 单独列差，向上取整可能超过实际量，不得假装两者恒等。

普通工作日正常分钟取计划净时段交集，计划前/后分别早到/延后桶；公假、休息日、non_work 分开。rest/non_work 沿所选业务日的班次规则，跨夜公假按实际日历日切分且优先于 rest/non_work。早到/延后未确认时只列 unconfirmed 数量，不变成已确认 OT。确认只是模拟输入，不是业务审批/计薪授权。OT 先按原始分钟判断 minimumMinutes（0–1440），再按 roundingMinutes 的 floor/ceil/nearest 取整；nearest 半单位向上。lateGraceMinutes / earlyLeaveGraceMinutes 均为整数 0–240。宽限仅用于异常判定，`graceMode=anomaly_only`，不改变实际工时/金额。超过 maxWorkMinutes 仅提示，完整限制审批与跨周期累计在后续 M2-C。当前没有独立 absent / short 工时桶；空观察或全落在休息中的观察不据此判定旷工，缺勤审批和工资扣减均未实现。

批准假期只取 ID/version/date/区间，无原因、病假分类或额度。计划应工作分钟扣除休息及批准假期交集；实际出勤与假期相交产生 approved_leave_overlap blocker，保留重叠分钟供核查，不静默假定返岗或扣款。快照不可把该冲突覆盖掉。其他桶是预览解释，不能作为直接批准或工资输入。

稳定 codes 初始集合：missing_observations、no_assignment、assignment_conflict、outside_scope、shift_not_effective、calendar_unconfigured、missing_calendar_day、no_work_observations、approved_leave_overlap、unconfirmed_early_overtime、unconfirmed_late_overtime、max_work_exceeded；trace 使用 planned_minutes、observed_union、break_union、leave_deduction、calendar_day_split、early_minimum、late_minimum、rest_minimum、holiday_minimum、early_rounding、late_rounding、rest_rounding、holiday_rounding、grace_anomaly_only。后端可追加代码，两端未知代码显示通用说明，不渲染为 HTML。追加前需告知两端。

## 范围与持久化

新增 SQLite/D1 增量迁移 0004：班次版本、人员安排、计算快照三类实体。人员安排只有一种人员级优先级，因此重叠同级直接拒绝；团队/工地默认安排、部分替换拆段、批量模板、自动约束排班是 M2-C。保留人工工时 ATT-001；计算快照是明确标记的模拟，不是原始考勤事件或法定计算结果。当前版本快照不随配置变化重算；新预览使用当前源并显示版本。
