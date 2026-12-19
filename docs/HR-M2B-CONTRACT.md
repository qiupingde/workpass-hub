# M2-B 原始考勤契约

日期2026-10-27；基线66afe34。类型源 `src/config/hr/attendance.ts`。本文件冻结两端接口与安全语义，**不是完成/验收报告**；B1原始证据、B2更正审批和B3真实来源计算全部实现后才能声明M2-B完成。M2-C批量/约束排班与M3工资金额不在本批。

## 共同规则

统一 JSON API `/api/hr/attendance`，Cookie会话，HR写请求Origin/CSRF和限流，private/no-store，envelope `{code,message,data}`。companyId必填。所有读取当次重验成员、绑定与日期工地范围；写入在同一atomic再守卫。客户端不得按角色猜权限，应使用configuration及逐行can\*。

- HR/admin管理；责任工头可读本人负责人员在完整日期/工地范围内的证据，并审批该范围补卡。绑定人员可读/申请本人。finance/caseworker只有绑定本人，普通time.read不授予精确坐标、照片或补卡原因。
- 新的管理权限拟为attendance.manage（HR/admin）、attendance.review（HR/admin/foreman，工头另加完整派工范围）。self.clock用于本人采集。禁止审批本人单据或自己代填的申请：reviewer.userId不得等于requestedBy，reviewer.personId不得等于subjectPersonId。
- 原始事件不更新、不删除。接收、定位判定、配对、更正审批和工时审批分别表示；HTTP2xx仅代表服务端已处理接收请求，不能当作验证/打卡成功。
- 所有有效来源共用hrClockSession唯一未闭段。手工与人脸不能各自开一条。原有hrFacePunch保留并唯一映射；原source=face:<clockId>工时草稿必须被防重识别。

## GET

| view          | 参数                                                      | data                                                                                                          |
| ------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| configuration | companyId                                                 | AttendanceConfiguration：权限、当前本人、公司timezone、serverNow、limits与统一openClock（含休息状态）         |
| people        | month=YYYY-MM, search?, page=1,pageSize=20                | AttendancePage<AttendancePerson>。HR公司、工头当月有效派工、其他本人；每页最大50                              |
| sites         | businessDate=YYYY-MM-DD, personId?                        | AttendancePage<AttendanceSite>；page/pageSize同上，仅该日获授权工地和已发布围栏摘要                           |
| fences        | siteId?,status=draft或published,page,pageSize             | AttendancePage<AttendanceFence>；仅管理者，非管理者通过sites读相关已发布版                                    |
| events        | personId?,month,siteId?,disposition?,page,pageSize        | AttendancePage<AttendanceEventSummary>，不含原始经纬度或附件字节                                              |
| event         | id                                                        | AttendanceEventDetail，精确ID并重验原人员/日期/工地范围，包含原始与有效值、附件元数据和canReadPreciseLocation |
| sessions      | personId?,month,page,pageSize                             | AttendancePage<AttendanceSession>，来源可含legacy；不会从当前页猜配对                                         |
| session       | id                                                        | AttendanceSession，精确ID/完整跨夜授权                                                                        |
| days          | personId?,month                                           | AttendanceMonth，一个人的完整业务月；无范围为outside_scope，无事件不制造0小时或已缺勤                         |
| anomalies     | personId?,month,code?,page,pageSize                       | AttendancePage<AttendanceDay>，仅该人当月真实异常日，列表可点进事件/更正                                      |
| corrections   | scope=mine或review,personId?,month?,status?,page,pageSize | AttendanceCorrectionPage，canReview是服务端能力，逐行canReview/canCancel最终决定动作                          |
| correction    | id                                                        | AttendanceCorrection，原值/operations/附件/审核历史摘要，精确鉴权                                             |
| calculation   | id                                                        | AttendanceCalculation，只读已保存真实来源快照，canSave/canCreateDrafts读回时按当前权限及来源状态投影          |

personId缺省只能取当前绑定本人；团队无绑定的主管/HR需要明确选人。默认month不得替换精确id过滤的范围。分页总数是授权后总数。精确经纬度、原因、附件不在普通财务工时列表或一般审计快照泄露。

## POST动作与输入

外层 `{companyId,action,data}`。除预览和事件自身稳定clientEventId外，写动作idempotencyKey必填；同key同payload返回同结果，不同payload 409。所有时间戳为整数epoch毫秒，日期为公司本地日，分钟桶仅服务端计算。

### 手工/离线事件

- `event.record` data=`AttendanceEventInput` → `AttendanceRecordResult`。source服务端固定live_manual，有效时间取接收时点；保留deviceCapturedAt原值。字段kind为clock_in/clock_out/break_start/break_end；clientEventId与clientSessionId均稳定UUID；expectedPersonId必须等于当前账号绑定。device含installationId、android/web、可选appVersion；location四种可用状态，即使拒绝定位也必须显式发送状态。
- `event.sync` data=`{events:AttendanceEventInput[]}` → `AttendanceSyncResult`，最大20，服务端固定offline_manual。每条回执对应clientEventId，有持久化eventId/receivedAt/disposition/reasonCodes/clockSessionId/replayed；未持久化项为eventId=null、not_received、retryable。网络超时重传完全相同payload，绝不能重新生成eventId或改原时间。clientSessionId将离线签到/休息/签退组织成组；涉及已在线打开的会话时必须同时带精确serverClockId，不能按最新open盲关。
- accepted表示证据已接纳进入配对，仍不表示工时获批；review_required表示已保存但需处理；rejected表示已保存且当前不可用于工时。not_received不得从本地队列丢弃。身份改变、company/user不匹配、同键异payload属于冲突/拒绝，不能重新绑定旧队列给新员工。
- 稳定reasonCodes初集：identity_changed、payload_conflict、future_capture、offline_too_old、clock_discontinuity、open_clock_exists、clock_changed、clock_reference_required、site_mismatch、unassigned_date、overlapping_session、location_review_required、pairing_anomaly、employee_inactive、site_inactive。前后端可扩展但未知code显示通用文本，不执行服务器字符串。
- 合法闭合离线组可建立closed会话，不必先占用当前open；必须检查跨sessionKey历史时间重叠。乱序/部分组保存证据，不能按上传顺序制造有效段。同人多工地先结束旧段后新签到；间隔不自动当作已工作交通。

统一openClock以hrClockSession为准，clock_out/break动作对已知serverClockId携带expectedClockVersion。历史离线closed组使用clientSessionId配对，服务端自己CAS该人的streamRevision。停用员工/工地不能新开段，但既有段允许签退收尾并留异常；被解绑/账号撤权必须由HR更正路径收尾，不能绕过身份。

### 围栏

- `fence.save` data=`{id?,version?,definition:AttendanceFenceDefinition,idempotencyKey}` → `{id}`。无id新工地链；draft CAS更新；published复制同链新revision草稿。siteId在链内不可变。
- `fence.publish` data=`{id,version,idempotencyKey}` → `{id}`，只发布草稿并切当前版，历史判定保留旧引用。经纬度/半径/精度/时间阈值必须明确配置，不暗注入法定规则。
- 缺坐标、权限被拒、精度不足、陈旧/未来、mock信号、围栏版本变化、超范围均分flags；required→manual_review_required，advisory→warning。缺GPS仍可提交人工接纳申请。distance/geometry不证明身份；identityVerified固定false。
- location.ageAtCaptureMs保留设备单调时钟年龄信号，与wallclock差异产生clock_discontinuity，不重写原capturedAt。offline freshness相对采集瞬间，receivedAt仅表示传输延迟。

### 更正、人工接纳和占位

- `correction.submit` data=`AttendanceCorrectionInput` → `{id}`。sourceFingerprint从该人days.sourceFingerprint或calculation.attendanceSourceFingerprint返回（calculation.sourceFingerprint是含班次/日历等的另一个复合指纹，仅用于保存与生成工时）；operations最多12：add_event / replace_event / exclude_event / accept_evidence / confirm_not_worked。原值由服务端读取冻结，不接受客户端before。add_event需独立clientRef、sessionKey、eventKind/site/occurredAt。替换/排除/接纳需要原eventId+outcomeVersion。reason必填1–1000，附件最多3。
- `correction.review` data=`{id,version,decision:'approved'|'rejected',reason,idempotencyKey}` → `{id}`。reason必填；禁止自审/审批自己代填。审批重验全部旧新日期/工地、当前成员和源stream/CAS，批准仅改变有效视图，不改raw。
- `correction.cancel` data=`{id,version,idempotencyKey}` → `{id}`，仅申请人待审单。审批/撤回竞争仅一方成功。已批单再更正必须新申请，supersedesId明确追溯。
- `placeholder.create` data=`{personId,businessDate,reason,idempotencyKey}` → `{id}`，只生成待处理日期；`placeholder.cancel` data=`{id,version,reason,idempotencyKey}` → `{id}`，不能删除raw或把有证据的日期抹掉。员工仅本人，主管限完整范围，HR公司范围。
- confirm_not_worked是明确人工确认路径，不将空观察自动定为缺勤；有实际冲突证据须先处理。month异常可列absence_candidate/short_work/missing_in/missing_out/late/early/pairing/location待复核，原因与相关事件可精确定位。

### 真实来源计算与工时草稿

- `calculation.preview` data=`{personId,businessDate,earlyOvertimeConfirmed:false|true,lateOvertimeConfirmed:false|true}` → `AttendanceCalculation`。观察/实际休息来自有效原始及批准更正，客户端不能提交观察数组替代。确认OT仍只作为预览输入，不等于批准。
- `calculation.save` data=`{personId,businessDate,earlyOvertimeConfirmed,lateOvertimeConfirmed,expectedFingerprint,idempotencyKey}` → `{id}`，仅HR/admin，重算并claim当前来源版本。blocked不能保存。
- `drafts.create` data=`{calculationId,expectedFingerprint,idempotencyKey}` → `{ids:string[]}`，仅既有time.write且完整日期/工地权限，源版本仍有效；只创建draft，不自动submit/approve。同来源/片段唯一，旧face source已有工时则返回已有关联/解释阻断，不能重复插入。
- 已有submitted/approved工时或已采用来源禁止直接覆盖。批准工资保护尚无完整M3来源关系，本批对已有批准结算采取保守阻断并说明，不冒充完整工资调整引擎。人工time.save兼容入口保留。
- UTC elapsedMinutes与民用clock-minute分桶分别给出。DST无法无歧义映射时明确blocked及原因，不把M2-A模拟结果冒充真实持续时间。

## 私有附件

`POST /api/hr/attendance-files` multipart：companyId、expectedPersonId（附件所属员工）、businessDate、purpose=event_photo或correction、clientUploadId稳定UUID、单个file；返回AttendanceAttachment。单文件最大3MiB，最多3个绑定同一更正，允许签名匹配的PNG/JPEG/PDF。event_photo只允许图像。元数据不返回storageKey/public URL。

未绑定附件仅上传者可读，且仍须当前人员/日期范围。correction.submit只绑定同公司同人、当前上传者的未绑定correction附件，在同一atomic重验元数据版本和归属。event.record同理绑定event_photo。文件字节由现有private-files/HR_FILES适配器存储；失败写需清理，上传同key同内容回读，异内容冲突。

`GET /api/hr/attendance-files?companyId=&id=` 返回授权文件bytes，no-store/nosniff/attachment，先后重验父对象授权。照片只是上传证据，不自动声明人脸已验证。不能通过documents.read或finance time.read绕过。

## 旧人脸接口桥接

`face.verify` 的 data 增加可选 `attendanceEvidence:AttendanceFaceEvidence`。kind/site从一次性face session读取；不能客户端传source=face_verified。既有会话/模板核验和过期规则不降低。离线队列不保存/重放旧脸图。

新响应额外提供identityVerification和attendance结果，旧accepted仅在当前打卡操作确实被接纳时true；人脸匹配但required定位待审时不向旧客户端报打卡成功。旧近期记录和openClock通过统一适配器读取，避免新旧卡片分裂。

## 操作上限与后续验收

默认操作硬上限：每次同步20事件、单session36小时、离线自动接纳最多31天、未来时钟偏差5分钟、每页50、每次更正12操作、3附件/每个3MiB。这些是实现保护边界，不是法律阈值。超窗证据保留为待处理，不自动制造工作量。

实现须覆盖SQLite和真实本地D1、0005旧数据保留、跨公司/改绑/撤权、face+manual竞争、跨离线key重叠、乱序重传、缺GPS真实人工路径、更正审批撤回竞争、附件IDOR、跨夜/休息/转场、原始与改后对照、旧face草稿防重和批准来源保护。Web和Android必须实际操作，不能用JVM或纯算法数量代替全链路验收。

## 实现边界补充

- events/sessions 支持 businessDate 精确筛选，仍分页；与month并用时必须同月。新补卡sessionKey推荐UUID，已有会话沿用返回值。sites支持id精确筛选；本人开放会话工地即使停用仍可用于收尾，不因此获得新签到权限。
- 在线手工event.record若客户端采集时间与接收时间相差超过5分钟，保留为stale_live_capture待核，不把昨天的网络重传建立成今天的新工作。已接收同ID重传优先回读原事件。离线sync以原采集时间评估定位新鲜度。
- UTC工作区间先合并再取完整分钟；实际休息触及已计入分钟即保守扣除该分钟。原毫秒时间保留，subminute_truncated说明量化，夏令时转换日不伪装确认后的民用时钟桶。
- source=approved_correction仅表示经非本人审批的人工声明，deviceCapturedAt=null，不表示设备、人脸或定位验证。
- 旧face原记录与时戳保留，首次读取时幂等投影；旧记录未存时区，投影明确标记historicalTimezoneSource=current_company，不声称能恢复历史时区变更。跨夜业务日按原clock.startedAt绑定。
- 多工地/跨日工时草稿须逐段计算且总桶守恒，取整差量、未确认OT或无法表达的分配要求人工处理，不自动分摊差额或批准计薪。

## 日来源与历史计算兼容补充（2026-10-27 最终集成修复）

`AttendanceCalculation.sourceCurrent?: boolean` 为向后兼容追加字段：新预览为 true；读取保存记录时严格比较当前复合业务来源和保存指纹返回 true/false。它与权限独立，`canCreateDrafts=false` 不能推断来源已变化。月列表 `latestCalculationId` 是当前授权日期最近保存的历史记录入口，不保证其仍为当前结果；来源变化不再隐藏该入口，本批不增加历史分页。

原始/有效事件和日期状态的业务指纹仅依赖该业务日，人员全局 stream revision 保留为读期间与写入 CAS。普通日班的工时来源仅覆盖真实工作日期；跨夜覆盖全部实际日期。其他日期新增证据不会使旧日待审更正过期；同日证据/有效版本或 placeholder/confirmed_not_worked 状态变化仍使其失效。

升级前保存的计算保持原 JSON/指纹和可读历史，须重新计算才可创建新草稿。升级前待审更正可按原保存 streamVersion 校验旧格式事件集合；若日状态在申请创建同毫秒或之后更新，保守要求重新申请，不通过修改历史指纹自动放行。
