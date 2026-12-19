# Android 客户端接口

本页的基础接口说明始于 2026-10-26。后续扩展的准确版本与边界见 [M1 交付](hr-m1-2026-10-27/README.md)、[考勤契约](HR-M2B-CONTRACT.md)、[批量工时](HR-M2C1-CONTRACT.md)、[分层排班](HR-M2C2-CONTRACT.md)和[实际上限与例外](HR-M2C3A-CONTRACT.md)；最新客户端为 Android 0.7.0。旧接口仍兼容，但旧客户端不能绕过服务端新发布的政策。

移动端复用现有 better-auth 会话和 HR 业务命令。所有 HR 接口返回 `{code:0,message:string,data:T}`；失败 HTTP 4xx 与 `{code:-1,message:string}`，不将数据库错误直传客户端。响应禁止缓存。

## 会话

- `POST /api/auth/sign-in/email`，JSON `{email,password}`。这是 better-auth 原生响应，不使用 HR envelope。保存响应 `Set-Cookie`，后续同站请求携带 Cookie。
- `GET /api/auth/get-session` 检查会话；`POST /api/auth/sign-out` 注销服务端会话。
- Native 请求的 `Origin` 为所配置服务地址的 origin；写操作保留现有 Origin/Sec-Fetch-Site 与限流检查。JSON 请求设 `Content-Type: application/json`。
- 设置 `X-Hr-Locale: zh` 或 `en` 控制 HR 错误文案。Cookie 只发给对应服务地址；更换服务器清除会话。发行版要求 HTTPS，开发环境例外由 Android debug 配置限定。

## 启动与公司切换

`GET /api/hr/mobile?companyId=<optional>` 返回：

```typescript
{
  user: {id:string,name:string,email:string},
  companies: {id:string,name:string}[],
  company: {id:string,name:string,timezone:string,currency:string} | null,
  membership: {id:string,role:string,personId:string|null} | null,
  permissions: string[],
  profile: {id:string,fullName:string,personCode:string,personnelCode:string,occupation:string,status:string} | null,
  capabilities: {
    canRecordTime:boolean, canReviewTime:boolean, canReadTime:boolean,
    canReadPeople:boolean, canReadSites:boolean, canReadOwnPayroll:boolean,
    canReadPayroll:boolean, faceVerification:string
  } | null,
  summary: {month:string,timeCount:number,normalMinutes:number,otMinutes:number,pendingTimesheets:number} | null
}
```

公司为空时提示联系公司管理员加入，不创建虚构公司。无显式 companyId 时选择第一个有效成员公司；显式传入无权限公司返回 403。统计按当前新加坡月份与本人的角色范围，非作废工时计入分钟；各状态仍需在列表区分，统计不是最终工资依据。

## 分页读取

以下接口均要求 companyId，响应为 `{items:T[],total:number,page:number,pageSize:number}`。page 从 1 开始，pageSize 默认 20、最大 50，非法值返回 400。列表使用稳定次级 ID 排序。

| GET 路径                    | 参数                                                                       | 条目                                                                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/hr/mobile/people`     | date=YYYY-MM-DD（默认今天）、search、page/pageSize                         | id, fullName, personCode, personnelCode, occupation, status, assignedSiteIds:string[]                                                                          |
| `/api/hr/mobile/sites`      | date、search、page/pageSize                                                | id, name, address, status；仅有效工地                                                                                                                          |
| `/api/hr/mobile/timesheets` | month=YYYY-MM（默认本月）、status（可空）、personId（可空）、page/pageSize | 既有 timesheet 字段，加 personName, personCode, personnelCode, siteName                                                                                        |
| `/api/hr/mobile/payrolls`   | month、personId（可空）、page/pageSize                                     | id,personId,personName,personCode,personnelCode,period,status,grossCents,otherDeductionsCents,allocatedCents,netCents,paidCents,unpaidCents,currency,updatedAt |

employee 必须由管理员将账号绑定 hrMembership.personId，只能读取本人资料/工时/已批准工资；传入别人的 personId 会被拒绝。工头只能读取负责且日期有效的人员安排和工时，工资接口拒绝。HR、财务沿用原角色权限，移动接口不会增加权限。工资金额单位是整数分，snapshotJson、内部备注、他人证件字段不会返回。工资已批准不等于已支付。

## 工时命令

继续使用 `POST /api/hr/command`，body 为 `{companyId,action,data}`。以下权限由现有服务执行，employee 不允许这些手工工时代录命令。

- `time.save`：data `{personId,siteId,date,startTime?,endTime?,breakMinutes,normalMinutes,otMinutes,remark,id?,version?,idempotencyKey}`。新建不传 id/version；改草稿/退回项传当前 id/version。起止时间同时填或同时空；如填则普通+加班分钟必须等于结束-开始-休息。跨午夜拆分两天。
- `time.submit`：data `{id,version,idempotencyKey}`，仅 draft。退回后先 `time.save` 保存回 draft，再提交。
- `time.approve`：data `{id,version,idempotencyKey}`，仅 submitted，有 time.approve 权限。
- `time.reject`：data `{id,version,reason,idempotencyKey}`，仅 submitted，reason 必填，有 time.approve 权限。
- `idempotencyKey` 是一次用户意图的稳定随机 ID（8–120字符），网络重试必须复用；同一个 key 改变业务参数会被拒绝。服务器现有 operation receipt 负责去重。
- 成功 data 至少 `{id}`，状态变更后重新读取列表取得新 version。版本冲突、权限变化或范围变化时刷新，不能自动覆盖。

## 管理员账号绑定

现有 `member.save` 新增可空的 `personId`。仍须 `member.write` 且角色授权检查；人员必须属于当前公司。有效 employee 必须绑定，其他角色可选；同公司一个人员只能绑定一个账号。变更写入审计并受成员版本、公司版本及数据库唯一键保护。暂停成员保留关联，转移身份须先由管理员明确解绑，不能靠手机号或姓名自动关联。

人脸核验与打卡由独立端点提供，不能将工时手工登记当作人脸验证完成。`faceVerification` 为 `configured` 或 `unavailable`，只说明服务器配置是否齐全；模型就绪、活体能力、登记审批与打卡状态必须通过人脸端点查询，不能由此字段推断已核验成功。

## 请假申请与审批

`GET /api/hr/mobile/leave?companyId=...&scope=mine|review&status=...&page=1&pageSize=20`

- scope 默认 mine；status 可省略或空，支持 pending/approved/rejected/cancelled；pageSize 最大 50。
- 返回 `{items,total,page,pageSize,canReview}`；外层 canReview 表示角色有审批入口，每条记录的 canReview 才表示当前可审批。
- 每条记录：`{id,personId,personName,leaveType,startOn,endOn,reason,status,reviewReason,version,createdAt,canCancel,canReview}`。
- mine 只返回服务端绑定员工本人；review 仅 admin/hr/foreman。主管必须在申请范围的每一天都有该员工的有效派工，中途断档也不可审批。任何角色都不能审批自己提出或本人对应的申请。

`POST /api/hr/mobile/leave` 接受 `{companyId,action,data}`，返回 `{id}` 后重新读取最新列表/version。

| action | data                                              |
| ------ | ------------------------------------------------- | ------------------- |
| submit | `{leaveType,startOn,endOn,reason,idempotencyKey}` |
| review | `{id,version,decision:"approved"                  | "rejected",reason}` |
| cancel | `{id,version}`                                    |

申请必须有绑定员工，不能指定或伪造 personId/userId。leaveType 是 annual/sick/unpaid/other；日期 ISO YYYY-MM-DD，包含起止日，范围 1–31 个自然日期；申请原因和审批说明均必填 1–1000 字符。pending 可本人撤回或由有权限的其他人批准/驳回；已处理项不能覆写。待审和已批准范围不允许重叠，服务端原子校验防止并发重复。submit 网络重试复用同一 idempotencyKey；不同内容不可复用 key。所有变更保留审计、时间线与版本记录。

此版本记录请假流程，不推算工作日、可用假期余额或自动扣薪。站内收件箱可投影主管待办与本人最近 30 天的处理结果（最多最近 200 条），不输出申请/审批原因，也不会触发外部邮件或 WhatsApp。

## 人脸登记与上下班打卡

`GET /api/hr/face?companyId=...` 返回 `{capabilities,profile,clock,recentPunches}`：

- capabilities 为 `{configured,recognitionReady,livenessAvailable,requireLiveness}`，必须分别判断；无法连接模型服务时不能显示识别成功。
- profile 为 null 或 `{id,status,version,reviewReason,enrolledAt,reviewedAt}`。status 为 pending/active/rejected/revoked；模板从不下发手机。
- clock 为 `{openSession:null|{id,siteId,startedAt}}`，recentPunches 为本人最近 30 次成功打卡。所有时间戳是 Unix 毫秒。
- HR/admin 的 `view=admin` 还返回最近 100 条登记和上下班时段；待审登记含有用于人工核对的审核缩略图。其他角色不能读取该视图。

`POST /api/hr/face` 不使用通用 command 的嵌套 data，顶层是 `{companyId,action,...fields}`：

| action       | 其他字段                             | 结果                                                                                    |
| ------------ | ------------------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| session      | `purpose:"enroll"                    | "clock_in"                                                                              | "clock_out",siteId?`                | `{sessionId,expiresAt,purpose}`，5 分钟有效，与公司/员工/用途/工地/模板版本绑定 |
| enroll       | `sessionId,imageBase64,consent:true` | `{profile,liveness}`，成功只进入 pending                                                |
| verify       | `sessionId,imageBase64`              | `{accepted,matched,score,liveness,punch?,clock,timesheetDraftIds?,requiresTimeReview?}` |
| review       | `id,version,decision:"approve"       | "reject"                                                                                | "revoke",reason,identityConfirmed?` | HR/admin 审核；批准要求 identityConfirmed=true，禁止自审                        |
| cancel_clock | `id,version,reason`                  | HR/admin 关闭漏签退时段；保留原始签到，不伪造核验或生成已批准工时                       |

手机将前摄照片压为 JPEG ≤500 KB，imageBase64 为纯 Base64、最长 700000 字符，不含 `data:` 前缀；接口总 body 上限 750000 字节。会话成功后重放返回同一结果；处理中、失败或过期会话应重新开始。身份不匹配/活体未通过时 accepted=false，不能显示成功打卡。

Node 后端对真实服务返回的 matched、阈值、模型版本及要求的活体结果再次校验。客户端传来的“已识别”“已活体”或自选员工/时间不能决定结果。静态上传照片本身仍没有可信采集时间，短期会话只解决业务请求绑定与重复记账，不能当作完整防翻拍机制。

原始时段超过 36 小时需 HR 纠正。签退保存真实时段，按完整分钟、公司本地日期拆分，仅为当日仍有派工且没有其他有效工时的日期生成 draft；休息与加班须人工核对。已有手工工时不会被覆盖。

## 移动站内收件箱

`GET /api/hr/mobile/inbox?companyId=...&page=1&filter=all|unread|important` 返回：

```typescript
{
  items: {id,kind,severity,sourceType,sourceId,createdAt,readAt,acknowledgedAt,version,data:{name?,date?,status?}}[],
  total:number, unread:number, page:number, pageSize:20, pages:number
}
```

kind 包含 expiry/time/payroll/task/leave，取当前账号实际授权的业务候选；已失去权限或源状态变化后不再可见。旧候选无可靠创建时间时 createdAt=0，客户端应隐藏时间而不是显示 1970 年。

`POST /api/hr/mobile/inbox` 接受 `{companyId,action:"mark_read",id}`，仅标记当前账号当前有权读取的通知，返回 `{id,readAt}`。通知只包含最小展示字段，不返回请假原因、人脸图/模板、渠道配置或发送密钥。请假通知是独立的移动站内投影，不加入外部发送器；读取和标读都不会批准业务单据。

## 0.7.0 实际工时上限与精确例外

`/api/hr/work-limits` 使用同一公司身份。GET 包括 configuration、policies、usage、evaluations、evaluation、exceptions、exception、receipt；usage 必须提供当前有权读取的 timesheetId，不接受任意员工 ID 查询隐藏明细。列表仅返回分页摘要，`sourceCurrent: null` 表示尚未检查；精确详情重新读取当前权限和来源，不能从列表推断可执行。

POST 仍为 `{companyId,action,data}`，最多 256 KiB JSON。preview 不持久化；evaluation.create 明确保留完整规范操作；exception.request/cancel 管理申请；policy.save/publish/deactivate 与 exception.review 由桌面 HR/admin 使用。原始操作中不含旧 idempotencyKey 或 workLimitAuthorization，服务端评估会冻结规范输入和目标版本。

批准例外不执行工时。原申请人使用原业务入口，带 `workLimitAuthorization: {evaluationId,exceptionId}` 和新的执行 idempotencyKey 明确重试；该对象只是记录引用，服务端仍重验全部权限、来源、政策和一次消费条件。C1 保持最多 10 项原子单元，实际考勤派生最多 64 项，两个上限不能互换。

成功可能带 `workLimitWarnings`，这属于已提交结果；C1 的 `outcome: "blocked"` 则不是提交成功。网络失败、5xx 或损坏的应用响应体都可能发生于提交之后，必须保留完整载荷和同一个请求键。网页保留待恢复请求，Android 使用绑定服务/账号/公司/成员/人员/角色/权限的 Keystore 加密记录；恢复前重验身份，不在后台自动执行。

已配置政策时，旧人脸签退仍保存原始采集事实，但跳过自动工时草稿，改由明确的实际考勤派生入口执行上限检查。人脸提交后回执读取失败返回 503，已完成会话可重试回读，不能把它改为 failed 或重新生成打卡。详细 DTO 见 `src/config/hr/work-limits.ts`，实际版本证据见 [C3A 交付](hr-m2c3a-2026-10-27/README.md)。
