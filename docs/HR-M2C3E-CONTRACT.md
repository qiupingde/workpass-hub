# C3E 实施契约：个人公假日期与统一日型

2026-10-28；以提交 `6dda84d` 为基线开始实施。本文规定验收目标，不表示接口已经全部实现。原 Word 与截图是需求证据；个人公假状态、冲突优先级和互斥规则是本项目的明确产品设计。当前类型以 `src/config/hr/holiday-observances.ts` 为准。

## 1. 已知边界与真实现状

- HR 明确确认某人的同一公假发生项改在另一个日期适用，输入理由与适用依据；员工只读本人已确认及曾确认历史。没有自动推次日、自动授额、自动生成工资或历史回填。
- 实际 PH 工作、PH 权益批次和个人观察日是三个独立事实。互斥仅限公司明确声明的同一权益组件，不把 PH 正常工资、加班或全部 C3B 津贴互斥。
- 现有 `hrLeaveCalendar` 是**保存即生效的版本化公司配置**，并没有 draft/published 状态。复用该有效配置，不凭空称已存在日历发布引擎。本批也不再造第二份假日编辑器。
- 公假发生项原日期不可通过个人观察日操作改写。重新加入已删除的同一公司/原日期必须复用稳定身份及旧防重锚点。旧数组同一日期只有一个发生项语义；本批不能表示同日两个不同节日。
- 原文、W3 和截图归因见前稿：个人观察日具体状态/冲突优先级属于明确产品决定，不宣称截图给出了协议或法律算法。

## 2. 收敛为四张真实表

### `hr_holiday_occurrence`

稳定发生项根：`id,companyId,originalOn,legacyAnchorOn,version,status(active|retired),firstCalendarVersion,lastCalendarVersion,createdAt,updatedAt`。

- 永久 UNIQUE(companyId, originalOn)，legacyAnchorOn=originalOn，二者创建后不可改变；不得因 retire/reactivate、显示名变化或个人观察日变化生成另一个防重身份。
- 数据源只来自有效 `hrLeaveCalendar.holidays[]`；状态随受保护的旧 `calendar.save` 同 atomic 同步。原日期唯一且不可挪动，故不需要另建 occurrence revision 表：当前公司日历 CAS 提供生效版本，历史消费者冻结来源版本/日期。
- 日历删除再添加同一天使用同一 ID。新增日期是新发生项，不会暗中继承被删日期权益。
- 迁移可登记当前有效数组中的日期；已存在 PH lot 的合法原日期可登记为 retired 历史锚点，但不得宣布它现在仍是公假。旧 lot/source JSON 不更新，不伪造旧 FK。即使不登记历史锚点，旧 claim 检查仍必须有效。
- 兼容已有测试/旧库仅有calendar日期而未物化occurrence：普通company_calendar来源允许occurrenceId/version=null，仍按原公司日历解析，claim仍原date，不制造假ID或GET自动建记录。个人确认必须真实active occurrence且originalOn一致。重复/不一致个人关系只让相关日期显式conflict/unknown，所有计算入口阻断。

### `hr_personal_holiday_observance`

`id,companyId,personId,occurrenceId,originalOn,observedOn,version,status(draft|confirmed|superseded|cancelled),replacesId,replacedById,occurrenceVersion,calendarVersion,componentKey|null,componentRuleSnapshotJson,applicabilityBasis,managementReason,employeeNote,confirmedBy/At,cancelledBy/At,createdBy/At,updatedAt`。

- 已确认日期/依据/来源快照不可编辑；改日期必须新草稿 `replacesId`，同 atomic 替代旧确认行。
- 部分唯一索引：(companyId,personId,occurrenceId) WHERE status='confirmed'；(companyId,personId,observedOn) WHERE status='confirmed'。两个原 PH 不在同一天叠成两次权益。
- CHECK originalOn<>observedOn、日期有效、version>0、确认字段与生命周期一致、replacement 不是自身。跨公司 FK 一致性仍用集合原子守卫。
- 取消已确认项使该发生项回到公司原日期，不自动赋另一天；先校验回落双方影响。取消草稿只结束草稿，不修改日型。

### `hr_personal_calendar_day_revision`

`companyId,personId,date,version,updatedAt`，联合主键；版本只能相对递增。

- 确认/替代/取消涉及旧原日、旧观察日、新原日、新观察日，去重后同 atomic 各 +1。当前缺行视0，读/提交 guard 必须防止0→1。
- 用作读一致性与竞争防护，不直接放进语义 fingerprint；同一最终日型仍可同语义 hash，但旧已准备写必须因 version 改变失败。

### `hr_holiday_component_election`

只有确实配置互斥组件时创建：`companyId,personId,occurrenceId,componentKey,version,kind(lot|observance),lotId|null,observanceId|null,createdAt,updatedAt`，联合唯一(company,person,occurrence,component)，真实 FK/XOR。

- 活跃选择保持一个指针；替代 observance 同 atomic 转指针；取消且没有其他已采用事实时可删除活跃选择，审计/旧单历史仍保留。lot 的既有 source claim 永久保留，不因为取消日期而解锁已授 lot。
- 新 PH lot 和 observance 共用公司串行 guard + 双向检查，不存在“只守新表、不查旧 lot”的旁路。旧 lot 不要求先迁移到该表才能被保护。
- componentKey 必须由已冻结的公司规则派生，不能仅信任每次请求自由填写；未配置关系不推断互斥，UI 清楚显示“未建立跨权益互斥规则”。规则落点见 root 决策1。

## 3. 日型解析与兼容 claim 的确切规则

`resolvePersonalCalendarDays` 先取有效公司日历，再按当前 confirmed observance 把**该发生项**从原日移到观察日。

1. 无覆盖时保持现有 holiday/workingOverride 布尔语义。
2. 原日移走 PH 只意味着不再因该 PH 为公假；仍受明确班次 rest/non_work 与 policy.workWeek 决定，不强制变工作日。
3. 目标已是另一有效 PH、公司 workingDates 显式覆盖、同一原项另一 current 记录，均在 confirm/cancel 回落预览中阻断；普通休息日是否允许见决策2。
4. 保留旧 scheduling `holiday/workingOverride` 布尔字段以兼容旧APK，同时新增 optional `personalCalendarDay: PersonalCalendarDay` 完整投影。新端以新增nullable分类为准；conflict/unknown不得用旧false冒充已知非PH，服务计算/提交必须明确block。不能改变 month 的 scheduled/unassigned/conflict/outside_scope 或 preview.kind 含义。旧历史缺字段不回查当前日历补值。
5. 现 C3D 永久 key=`ph:${holidayOn}:${electionGroup}`。新路径解析观察日到稳定发生项后，**继续写 `ph:${legacyAnchorOn}:${electionGroup}`**，不会改成观察日、新 revision 或 calculationId。这样已存 date key 与新来源无需重写就使用同一个唯一约束。
6. 旧客户端传原 `holidayOn` 仍需按本人当日日型验证：已移走后原日不能重复授额；新观察日可解析到原锚点但不产生第二个 key。PH work 仍验证选中实际日期的真实批准 raw PH 分钟和整组 linked 工时，不把权益 ticks 当分钟。
7. 如果同时存在退休旧锚点和新日期，服务不得猜二者是同一节日；需要明确原 occurrence 的个人观察关系。不同原日是不同发生项，避免靠名称猜合并。

## 4. API 草案（所有 GET 无写）

统一 `/api/hr/holiday-observances`；复用 auth/CSRF、HrContext、atomic、当前身份、幂等回执模式。列表都是 `{items,total,page,pageSize}`，真实 SQL 过滤后计数，默认20/max50。

| GET view      | 参数                                                                        | 返回及权限                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| configuration | companyId                                                                   | personId、canManage、canReadOwn、限制、组件规则安全摘要；无 HR 理由                                                                         |
| occurrences   | from,to,page,pageSize,includeRetired?                                       | HR 可选择的有效公司发生项；员工仅安全公共日历引用，非任意人员选择                                                                           |
| people        | search,page,pageSize                                                        | HR 管理选人；不复用可扩大主管范围的全员列表                                                                                                 |
| observances   | scope=mine\|manage,personId?,status?,from,to,page,pageSize                  | mine 仅本人曾确认历史；manage 需要专有管理权限，草稿只管理端                                                                                |
| observance    | id                                                                          | 独立历史鉴权，非管理者移除 managementReason/applicabilityBasis 与管理 can\*                                                                 |
| days          | personId?,from,to                                                           | 员工只本人；已授权主管可在既有排班/考勤接点得到最小日型，不从本新入口扩大读取                                                               |
| impacts       | mode=confirm\|cancel，按类型严格接收上下文，sourceFingerprint,page,pageSize | HR管理；按原预览精确上下文重新装配与比对sourceFingerprint，每页源变化409要求重预览；真实总数先过滤后分页，无权目标只泛化码/计数而无ID或原因 |
| receipt       | requestKey                                                                  | 仅当前 actor/company 原 mutation，重验目标现有权限；无回执404不代表此前未提交                                                               |

| POST action              | data（均严格字段）                                                                                                                         | 返回                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| observance.preview       | personId,occurrenceId,observedOn,replacesId?,replacesVersion?                                                                              | 非持久 preview，old/new日型、影响数量、阻断码、fingerprint、当前canConfirm；不默认为草稿 |
| observance.save          | id?,version?,personId,occurrenceId,observedOn,replacesId?,replacesVersion?,applicabilityBasis,managementReason,employeeNote,idempotencyKey | draft `{id,version}`；已确认不可就地更新                                                 |
| observance.confirm       | id,version,fingerprint,confirmation=true,reason,idempotencyKey                                                                             | 原子确认/替代 `{id,version}`；不自动创建权益或工时                                       |
| observance.cancelPreview | id,version                                                                                                                                 | 原日期回落影响与 fingerprint；草稿取消可不用计算日型                                     |
| observance.cancel        | id,version,fingerprint?,reason,idempotencyKey                                                                                              | `{id,version}`；已确认要求新鲜回落预览与采用保护                                         |

作用范围、来源哈希、能力均由服务器计算。输入 from/to 最多31天，日期2000–2199；单写最多4个去重影响日期，读取还需跨夜前一业务日起源。observances 日期过滤为 `originalOn在范围 OR observedOn在范围`，同一行只计一次，跨月移动两边均可发现；精确ID历史不要求当前月份或当前day可成功解析。发生项列表可分页跨年，不能因列表没加载就造“非公假”。

`impacts`不得以预览首20条数组计算总数，预览可带小摘要但完整受影响项有独立分页入口。targetSchedule使用既有roster source类型加personId/businessDate及固定路由枚举，不能只返回一个需要客户端猜目标类型的UUID；没有权限则 source=null/canOpen=false。

### 旧calendar.save三态兼容

追加 `definition.observanceComponentKey?: string|null`：更新时**省略=保留旧值**，显式null才请求清除并受采用guard；新建省略=null。必须在严格schema解析后保留“属性是否存在”的区别，再与原配置合并，不用默认null抹掉旧客户端未发送字段。收到key必须属于当前已发布PH funding组；保存后快照写确定值，回执仍绑定原始规范命令和三态语义。

### M1按日解释与预览确认边界（root已接受）

- `LeavePreview`追加 optional `dayExplanations`，包含每个请求日期的完整分类/安全来源、是否收费及不收费原因；不能只列收费segments而丢失新观察日或移走的原日解释。managed提交在自己的snapshotJson冻结该数组，详情历史读取保存值，旧单缺字段不补当前日历。
- 所有新managed预览返回 `previewFingerprint`，绑定规范请求人/日期/单位、所用policy/workflow版本与相关来源、个人dayRevision、完整按日分类和收费segments。它是**本次用户确认凭证**，包括个人日revision，即使变更后日型恢复相同也要求重新确认；长周期业务sourceCurrent的语义hash仍可剥离无关版本元数据，两者不可混用。
- submit回传原 `previewFingerprint`；不等则409并要求重新预览。`fundingFingerprint`继续独立保护资金分配/余额，不被通用指纹替代。
- 旧APK不传通用指纹时，仅在本请求日期范围无个人覆盖且个人dayRevision全0时保留旧兼容；任一曾受个人日型变更影响的日期明确拒绝升级/重预览，不能悄悄重新算收费。取消回落仍保留dayRevision防旁路。
- 原未知请求必须首先查原actor/company/key回执，成功旧键返回原结果；不向旧payload补指纹、不重写幂等键，不因今日来源变化将此前成功误报未提交。

## 5. 并发与保护边界

- confirm/replacement/cancel 单 `atomic()`：当前成员权限 → 公司串行 guard → 人员/公司日历/occurrence/current observance 集合 → 所有影响日 revision/缺行 guard → 旧新采用保护 → 同组件旧 lot + active election → lifecycle/日版本/election → 敏感审计+receipt。
- M1新申请提交、snapshot保存、实际工时派生、C3B确认、PH来源授额也必须在最后 atomic 校验同一来源集合/日版本；另一方只读后写不足以防穿透。
- 已提交/批准请假按真实受影响收费区间保护；已提交/批准工时、确认计量、已使用/预占相关资金组件与批准工资月份不被自动更改。先明确撤回/合法撤销或解冻，再重新预览。
- 原始打卡照常保留；新计算源过期可重算，不删除旧 JSON。日期変更不能通过取消当前排班剥夺历史授权。
- 同组件检查不等于全部 PH 工作独占：C3A canonical 总量不变；C3B public_holiday 实际细桶不读取此 election；未来M3只对明确采用的同组件再追加 guard。
- 预览若返回受保护记录摘要，必须复用每类原有读取权限；无权目标只给总量/泛化code且 canOpen=false，不能给原因、费率或其他工地明细。

## 6. Root 已定案的三个产品边界（2026-10-28）

1. **互斥配置落点**：有效公司 calendar definition 追加可选单一 `observanceComponentKey`，只允许选择当前已发布 C3D PH funding 的 electionGroup；null 明确表示未配置跨权益互斥，不凭空把所有福利阻断。不扩展多组。字段变更受现有选择/使用保护，不能靠每个请求自由换组。例：原日已授 group=PH_COMP lot，再以同组确认观察日必须拒；不同明确组不自动拒。旧未设置字段等于null，绝不暗填默认组。
2. **普通休息日作为目标**：允许 HR 选择 rest/non_work 的普通日；预览必须明确列出目标原排班状态 work/rest/non_work/unassigned/unknown，并显示可读来源。HR显式确认该操作只改变PH分类，不产生工作量、自动工资或合法资格。未安排和未知不能显示成休息日；它们本身不制造一份工作班次。目标另一PH或workingOverride仍阻断。
3. **确认本人目标**：按HR配置行为允许本人目标，记录真实确认者和依据；该许可绝不传播到原请假自审、资金撤销自审或工资审批。显示“HR确认适用依据”，不称法律认证或员工已同意。原资金审核禁止自审的代码与验收保持不变。

其余已按root边界确定：不新增第二批准链；员工无申请写入口；只做明确移动现有PH发生项；无自动金额、资格或次日规则；旧采用事实保持且显式处理。C3D已完成提交与推送；本契约进入实施。旧执行证据和APK继续保留原版本归属。

## 7. 开工前交叉审阅后的定案

1. **影响分页**：增加只读 GET `view=impacts`，严格接收 `mode=confirm` 的 personId/occurrenceId/observedOn/replacesId/replacesVersion 或 `mode=cancel` 的 id/version，加 sourceFingerprint/page/pageSize。每页重新计算并核对当前来源，不一致409要求重新预览。预览的 records 仅首批；不能按首批计算总数。不可读依赖只给安全泛化阻断，不给ID、管理原因或导航。
2. **精确来源**：targetSchedule.source复用recordType/id/version，并提供personId/businessDate/canOpenRecord。所有打开操作再次鉴权；来源URL由客户端固定路由构造，不执行服务端自由URL。请假影响明确leaveDetailScope。
3. **旧日历兼容**：calendar.save省略observanceComponentKey时保留当前值，显式null才请求清除，新建省略=null。当前已失效的组仍显示原值，不自动清除或替换成第一选项。变更组件仍受既有采用保护。
4. **见过的预览**：所有managed LeavePreview新增previewFingerprint和逐日dayExplanations，包含完整请求日期（含不收费日）、个人day revision、实际收费segments及单位/政策/审批关键来源。资金仍有独立fundingFingerprint，不把余额变动伪装成日型变化。新客户端提交实际展示的previewFingerprint；不一致409要求重新预览。
5. **旧APK和未知结果**：缺少previewFingerprint的managed提交，只能在请求日期从未个人日型变更（revision均0且无overlay）时保持旧兼容。任何触及过的日期均需明确升级/重新预览，取消回落不清revision。已经成功的原key重放先取receipt，再检查新规则；不得向旧未知payload追加指纹或改变原键。Web与Android新managed旧分钟申请同样复用持久原信封恢复。
6. **未知不补零**：PersonalCalendarDay的null是来源冲突。旧ScheduleCalendarDay布尔字段只投影已知结果；冲突时读取/计算明确阻断，不下发false冒充普通日。增加可选安全holidaySource及personalCalendarDay；旧历史没有这些字段仍保持缺省，禁止用今日配置回填。
7. **列表与历史**：observances日期过滤以originalOn或observedOn任一落在范围为准、每行只计一次；occurrences按originalOn。员工只读confirmedAt存在的历史，已取消但从未确认的草稿不可见。已确认详情的occurrence/calendar/component来自冻结快照；sourceCurrent另验当前源。管理者可看实际确认/取消人和取消理由，员工不接收管理依据。
8. **更正不换身份**：替代草稿锁定原personId和occurrenceId；另换人/发生项必须独立新建。目标日期可跨年，不要求两端处于同一个31天窗口；接口按明确范围限流，单写最多4个影响日。
9. **遗留锚点**：公司日历日期未物化occurrence时，纯读取仍按原数组解析，安全来源occurrenceId/version=null，不伪造ID、不由GET建数据。个人确认必须真实active发生项且originalOn一致。旧PH防重键仍为原日期，不能借新日期、改组或取消再确认取得第二次同组件权益。

## 8. 实施所有权与验收

- 根任务：类型、共享纯解析器、独立日期算法测试，scheduling/attendance/roster/operations接入、最终集成及本机迁移。
- 后端：四表与0012迁移、无写loader和原子guards、新API/生命周期、calendar.save、M1、C3B/C3D接点、隔离SQLite/D1正负和竞争验证。
- Web：公司原日历编辑器、HR与本人工作台、影响分页/精确历史、M1新预览指纹、恢复、中英文实际页面验证。
- Kotlin：本人当前与曾确认历史、安全日型来源、M1新指纹与原信封恢复、旧字段兼容、构建/JVM和实际Android验证。

共同要求：先读后构建单笔atomic；GET无业务写；租户/当前身份/工地日期scope不扩大；旧JSON和原始打卡不改写；任何界面权限不能替代服务端检查。数据库在隔离库通过迁移与完整旧schema重复同步后才应用本机备份副本及实际开发库；不操作生产库。每批发布以实际测试结果记账，不把计划、截图存在或测试数量作为181项全需求完成率。
