# M2-C3B 工时解释计量与津贴数量契约

实施基线 `f175c4a`。本契约定义本批待实现行为，不是验收报告。客户端类型为 `src/config/hr/work-quantities.ts`；服务端纯内核 `src/modules/hr/work-quantities/math.ts`。C3A 原有政策、规范工时、来源日版本与公共档案保持兼容。

## 边界与来源

SHR-007/008/011 是 W3 补充检查点；S10/S11 能证明分钟参数、抵消和分档入口，不能推导未显示的算法顺序、资格或法律阈值。公司必须明确适用说明和算例才能发布。软件仅验证算例一致，不认证法律适用。PH 仅支持已核准的实际 PH 工作分钟作为抵消源；独立 PH 权益信用不支持。

计量层不改 raw/event、canonical timesheet normal/OT、C3A 累计及日版本，不自动写工资或金额。所有金额输出 `amountStatus=not_calculated`、`amountMinorUnits=null`。M3 工资采用、税费/舍入、付款以及 SHR-010 自动排班保留。

一张单据是一名员工、最多 31 个日期的明确范围。来源分三组，不能互相替代：

- `days` 按实际日期：已批准 canonical 正常/OT 总量、工地分组及来源 ID；合法手工工时可参与此口径。
- `richDays` 按 calculation/businessDate 整组：冻结原始/取整桶、迟到早退及全部 linked time，整组只计算一次。精确重建已接受事件/配对/slice 后，与所有 linked 已批准工时的日期、工地、起止、休息、正常/OT 比对；不信任可编辑 remark，不比较创建时 version=1，不直接使用旧 combined calculation.sourceCurrent。
- `sessions` 是已验证完整实际会话，稳定 session key，不是 timesheet 行数。64 个 slice 不会自动变 64 次津贴。

范围内按 actual date 选择 `days`，按 businessDate 选择 `richDays`/`sessions`；跨夜完整组会额外读取和鉴权次日来源，但不把次日 canonical 行重复并入前一天的日累计。输出明确日期归属；月界涉及的旧/新实际日期均用于工资冻结保护。

缺少细节、旧手工行、已改写 linked 行或不完整批准集合时 rich 数据为 null 并有原因。需要该口径的规则 blocked；canonical-only 津贴可继续计算，不把缺失当 0。时间/规则名称不进语义指纹；权限与 active、来源版本仍独立 CAS。

## 规则与版本

调整政策同一 businessDate 只允许一个有效 pipeline；不同 code 重叠也阻断，不暗定跨政策优先级。`basis=raw|counted` 决定原 source metric；目标 before 总是 counted 桶。`steps` 最多 5，sourceMetric 各最多一次；目标有序且不重复，从当前 remaining 分配，不产生负数。

segment：m≤g 时0；m>g 时 x=excludeThreshold?m−g:m，按 completed=floor(x/s) 或 started=ceil(x/s)，候选=段数×每段扣减，再按显式最大值和目标剩余量限制。offset 是 1:1，只允许 late_arrival/early_departure/public_holiday；segmentMinutes=1、deductMinutesPerSegment=1、segmentMode=completed。保留 candidate/applied/unapplied 与逐桶 trace。`null` 与 0 不互换。

津贴单位为 occurrence/day/hour/fixed_period；occurrence 明确 calendar_date/attendance_session 与 perSite；hour 为精确分钟/60，day whole 或显式 dailyMinutes 的比例。fixed_period 必须完整自然月，proration=calendar_days 或 qualified_days：按该费率版本覆盖日期数或合格日期数/当月天数。期中费率拆行，同一key/code跨版本每月总份数≤1；覆盖缺失 blocked，不用每个版本各发1份。maximumQuantity是每发生单位/日行的上限，fixed为跨版本合并月总上限，不是可重置查询窗口的累计额度。不同code有相交来源且同stackingGroup时，所有参与规则必须allowStacking；同code期中版本不视为不同津贴。发生键稳定为日期[:site]、session key或month/YYYY-MM，不含发布版本。币种、minorUnits/per、资格基础、最低分钟、叠加组均显式。

发布版定义不可变；编辑已发布 ID 创建同 key 新 revision 草稿。按发生日期选择生效版本，不以未来最新版替换过去；同 key 的新版本从其 effectiveFrom 起接替，effectiveUntil 到期后不自动复活更旧版。deactivate 明确 effectiveOn，保留此前发生日期的历史。新政策未来发布不应使过去计量失效。examples 最多8；草稿可缺 steps/examples，发布必须完整并通过期望算例，提供 applicabilityNote。

## 权限与状态

新增 `work_quantities.manage`、`work_quantities.confirm` 只授 admin/hr。只有管理者预览、维护规则、创建/确认/替代/取消；创建者可确认自己的录入，但不能确认绑定本人目标。该确认规则是产品决定，不宣称原文要求多级审批。

状态：draft → confirmed；draft/confirmed → cancelled；替代时旧 confirmed → superseded，新 draft → confirmed，同事务转换。无 submit/review。confirmedAt 曾非空的历史才可向本人/授权主管展示，取消的从未确认草稿不可公开。

员工只读本人曾确认单据和费率，管理 reason=null。主管只有全单全部冻结日期/工地来源当前都获授权才可读取，否则整单404；费率 null + rateVisibility=withheld，管理 reason=null。finance 不因 time.read 自动取得此模块权限。精确关联 time/calculation 的 canOpen 仍按原接口授权，不能从一条已授权 source 放大到整周期。

## HTTP

统一 `/api/hr/work-quantities`，沿用 cookie session、写请求 Origin 检查、no-store、限流与安全错误。GET只读，POST envelope `{companyId,action,data}`。所有写命令含 `idempotencyKey`（8–120字符）；version正整数；reason 1–1000字符。同键同载荷重放，同键异载荷409。网络/5xx保留原body/key；receipt未找到不能当作已失败。

GET query（均必带 companyId）：

| view                               | 参数                                                                | 返回                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| configuration                      | 无                                                                  | WorkQuantityConfiguration；can\*由服务端提供                                                                                    |
| people                             | page/pageSize/search?                                               | WorkQuantityPage<WorkQuantityPerson>，仅manager                                                                                 |
| adjustmentPolicies                 | page/pageSize/status? draft或published                              | WorkQuantityPage<WorkQuantityAdjustmentPolicy>，仅manager                                                                       |
| allowancePolicies                  | 同上                                                                | WorkQuantityPage<WorkQuantityAllowancePolicy>，仅manager                                                                        |
| adjustmentPolicy / allowancePolicy | id                                                                  | 对应精确政策版，权限同管理列表                                                                                                  |
| statements                         | scope=mine或team，page/pageSize，status?，personId?，confirmedOnly? | WorkQuantityPage<WorkQuantityStatementSummary>；employee仅mine，foreman/team完整scope，manager可team/filter；sourceCurrent=null |
| statement                          | id                                                                  | WorkQuantityStatement；历史结果与当前sourceCurrent分开                                                                          |
| sources                            | statementId,page/pageSize                                           | WorkQuantityPage<WorkQuantitySourceReference>，全单权限同detail                                                                 |
| receipt                            | requestKey                                                          | `{found:false}` 或 `{found:true,result:WorkQuantityMutationResult}`，原actor当前权限重验                                        |

page默认1、pageSize默认20最大50；search是有界字面匹配，不作用户通配符。策略列表不向员工/主管公开管理说明与算例。

POST action/data：

精确和列表政策返回 `latestPublishedId` 同链元数据，客户端发布直接使用，不扫第一页推断。另提供 `policy.test`：data为 `{kind:'adjustment'|'allowance',definition}`，只管理者、无幂等key、无持久化；返回 `WorkQuantityPolicyTestResult`，含逐例actual/expected/通过状态与安全issue codes，空算例valid=false，不代替发布验证。

| action                                                   | data（另含idempotencyKey；preview及policy.test除外）                                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| adjustmentPolicy.save                                    | `{id?,version?,definition:WorkQuantityAdjustmentDefinition}`；有id必须version，published复制同key新revision               |
| allowancePolicy.save                                     | 同上，对应AllowanceDefinition                                                                                             |
| adjustmentPolicy.publish / allowancePolicy.publish       | `{id,version,expectedLatestPublishedId:string\|null}`；版本链最新发布CAS                                                  |
| adjustmentPolicy.deactivate / allowancePolicy.deactivate | `{id,version,effectiveOn,reason}`                                                                                         |
| preview                                                  | `{personId,startOn,endOn}`，非持久，返回WorkQuantityPreview                                                               |
| statement.create                                         | `{personId,startOn,endOn,expectedFingerprint}`，复算而非信客户端数量                                                      |
| statement.replace                                        | `{id,version,expectedFingerprint}`；id是当前confirmed，创建同person/同日期范围新draft，replacesId绑定旧单；不即时撤销旧单 |
| statement.confirm                                        | `{id,version,reason}`；重验源与所有claims；有replacesId时整单替代旧confirmed                                              |
| statement.cancel                                         | `{id,version,reason}`；draft或confirmed，confirmed释放claims，历史保留                                                    |

除preview及policy.test外返回 `{id,version}`；客户端再按精确ID读。确认后只叫“计量已确认”，不叫“工资已发”。客户端不自行乘费率产生金额，不从缺少输入补0。旧历史只用原存储内容，不灌入新规则冒充历史。

## 原子与技术限制

建议五表：调整政策版、津贴政策版、计量单、计量行、活动来源claim。使用既有 atomic/permission/company guards、幂等receipt和私密审计。来源读前/后版本集合一致；确认前在同批重验规则有效选择、完整time集合/版本、事件结果/历史范围、工资冻结、旧单/claim版本。替代与取消旧claims不可先分事务处理。

claims按company/person/规则稳定key/发生日期或session发生键唯一；revision更换不允许绕过同一逻辑来源重复确认。允许叠加的不同津贴key独立，固定组月上限另核验。来源之后变化保留旧结果但sourceCurrent=false，不能绕过重算；当前不假造工资adopted状态。

本批上限：31日、1000 canonical来源、2000计量行、5步骤、8算例、50页大小，并同时受下述字节预算约束。31日完整考勤来源和1000来源／2000行两种完整服务生命周期已通过隔离SQLite与真实本地D1/workerd；服务调用数与SQL语句数分别记录，不将本地结果等同于生产CPU或吞吐能力。超限显式拒绝，不漏页／不拆半成功。正式增量迁移为 `migrations/d1/0009_work_quantities.sql`；根任务已备份并应用本机开发库，核验98张既有表内容不变，未改写C3A旧JSON或证据。生产环境未部署；具体命令、限制与证据见本批后端报告。

服务 API 日期范围为 2000–2199 年。请求 JSON 最多 1 MiB；单据结果与去重来源、权限范围 JSON 的总和最多 1,900,000 字节，给 D1 2 MB 单行限制保留余量；临时整组来源占用校验 JSON 同样最多 1,900,000 字节。预览与保存统一检查，超限明确 blocked。confirmedOnly=true 在 SQL 中限制曾确认历史后才计数分页，手机固定使用；管理者不带该参数仍可查看草稿。
