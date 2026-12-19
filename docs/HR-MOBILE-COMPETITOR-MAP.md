# 从 INFOTECH HRMS 到 WorkPass Android 的功能映射

## 最新状态（2026-10-27）

最新验证版本为 **Android 0.7.0**。C2 已补分层排班的授权来源、锁定/未安排状态和独立历史读取；本批 C3A 补实际跨工地工时上限、安全累计、精确例外及原操作明确重试。后端、桌面与 Android 的验证分开记录，管理配置仍由桌面承担，不能把手机只读来源页面称为手机排班管理。见 [C2 汇总](hr-m2c2-2026-10-27/README.md)、[C3A 汇总](hr-m2c3a-2026-10-27/README.md)和 [Android 0.7.0 证据](hr-m2c3a-2026-10-27/android/README.md)。

以下原 App 证据和功能表保留 **2026-10-26 审计时点**，后续补充段也各自保留当批范围；其中旧“尚无”结论不能直接当成当前缺口。完整对标仍未完成，当前子条件及剩余工作以 [C3A 需求追溯](hr-m2c3a-2026-10-27/requirements-scope.md)与 [完整交付计划](HR-COMPLETION-PLAN.md)为准。没有据静态原 App 证据推断其后台规则，也没有把本地业务验证当作真实人脸、现场定位或生产验收。

## 原始研究与历史映射

研究日期：2026-10-26。参考对象是今天拆解的 **INFOTECH HRMS 2.0.261020**（包名 `com.infotech.mobileattendancenew`），目标是据其员工任务和业务流程设计我们的 Kotlin Android 客户端。本文记录原 App 证据、本项目实际代码和明确缺口；没有复制原 App 的 Java、SO、商业 SDK、图片或品牌界面，也不宣称全量复刻。

原 App 研究来自静态 DEX/资源与已完成的本机原生库分析：未登录原系统、未请求其后台。类名、DTO 字段、调用关系可证明客户端存在相应实现线索，不能证明某个客户运行时一定开通该模块，更不能恢复原厂数据库或规则。下文提出的新实体、审批状态和接口均属于 WorkPass 的独立设计。

> 状态时点说明（2026-10-27）：下表保留 2026-10-26 的研究与实现审计，不应将当时“无 GPS/离线队列/补卡”的缺口直接当作当前工作区结论。M2-A 已提交推送为 66afe34；M2-B 原始考勤、GPS/围栏、更正及Android持久队列已通过本批后端、Web和中英文Android模拟器验收，已提交并推送为30947b1；见[当前需求追溯](hr-m2b-2026-10-27/requirements-scope.md)与[Android 0.4.0正式证据](hr-m2b-2026-10-27/android/README.md)。合成GPS的mock标记原样保留，不能宣称真实现场定位/真人核验通过。本说明不追改原App研究证据，不将M2-C、M1扩展和M3–M6改为已完成。

M2-C1已实现可恢复批量手工工时：跨页固定名单、服务器输入草稿、模板与逐人例外、完整预览、最多10项单元保存/另提交和失败恢复。[本批需求范围](hr-m2c1-2026-10-27/requirements-scope.md)与[Web实操](hr-m2c1-2026-10-27/web-results.md)记录26人/排除1/25条提交、真实冲突零写入及最终构建恢复/刷新；后端16个不同案例双库各通过，最终HR回归522/522。[Android 0.5.0正式报告](hr-m2c1-2026-10-27/android/README.md)确认中文25条、英文26条submitted，真实回应截断/强停/原键恢复及最终中文回读通过；100个不同JVM两变体各通过、Keystore3/3、lint各0错误/29既有警告。本批限定范围已验证。本批源码与证据由同一 Git 提交归档，具体提交状态以分支历史为准；完整M2-C排班/津贴/累计、M1扩展和M3–M6继续保留。

## 使用的本机证据

这些研究产物与仓库同在 `outputs/`，不是仓库内的源代码依赖：

| 编号 | 证据文件及定位                                                                                                | 能证明什么                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| E1   | `../INFOTECH_HRMS_recovered/evidence/feature-code-map.json`：`features[feature_id=dashboard]`，文件行 69/1698 | 首页模块显示模型和模块点击分发；`UpgradedAppDashboard.N`、`onApplicationModuleClicked`、`checkLeaveLicense` |
| E2   | 同文件 `leave-submit` / `leave-duration` / `leave-approval`，行 2799/3385/3721                                | 请假表单提交、独立时长计算、主管/HR审批请求                                                                 |
| E3   | 同文件 `attendance-clock` / `attendance-sync`，行 7101/8531                                                   | 带照片/不带照片打卡分支，本地记录及上报同步                                                                 |
| E4   | 同文件 `payslip`，行 8870/9334                                                                                | 工资单列表、详情、收入扣款展示与独立确认动作                                                                |
| E5   | 同文件 `employee-profile`，行 9491                                                                            | 个人资料编辑与分区审批线索                                                                                  |
| E6   | `../HRMS_业务实体参考.json`：建议实体、原始身份与授权字段证据；行 230/304/469/527、8371、8947、9475           | 概念实体建议；登录通知开关、人脸要求、签入/签出通知字段。建议实体不是原厂表结构                             |
| E7   | `../INFOTECH_HRMS_native/evidence/face_flow_verified.json`：`functions` NF01–NF06                             | Luxand 模板提取/比对 JNI，`Live.nativeLoadModel/nativeDetectYuv` 的原生处理线索；均为静态证据               |

主 APK SHA-256：`b908235cbf4105be1fdc93c71bd38eba72ff35ca4dd37fe12517acd7d9088652`。E1–E5 的方法偏移属于 `classes6.dex`，例如首页点击 `0x2b464c`、请假审批 `0x2f8ae8`、打卡动作 `0x587304`、工资单确认 `0x318550`；它们是追溯证据的位置，不用于生成我们的应用逻辑。

## 功能、用户任务与当前落点

“已接入”表示能在当前代码找到真实页面、接口和业务处理，不等于已完成所有手机/生产环境验收。表中状态是本轮查阅快照，新增流程应同步更新。

| 原 App 的入口/证据                                                                                    | 用户真正要完成的任务                             | WorkPass 实体与接口                                                                                        | Android 当前页面                                                                           | 当前实现与缺口                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首页模块 `UpgradedDashboardObject(moduleID,moduleName,imageName)`；`onApplicationModuleClicked`；E1   | 登录后马上知道自己能做什么、有哪些待办           | `user`、`hrCompany`、`hrMembership.personId/role`；`GET /api/hr/mobile` 返回角色能力、本人档案和统计       | `WorkPassApp.kt` 的 `HomeScreen`：问候、月份工时、人脸卡、请假、待审数、未读数             | 已有按身份显示的员工任务入口，主管另有请假审核入口；待审和未读数读取实际业务。原 App 的商业模块授权不作为本轮收费开关实现                                                                 |
| `Attendance.clockMyTimeAction`、`AttendancePresenter.postClockWithPhoto/postClockWithoutPhoto`；E3    | 选择工作地点、签到/签退、知道是否成功            | `hrFaceSession`、`hrFacePunch`、`hrClockSession`；`POST /api/hr/face` 的 `session` / `verify`              | 首页 `FaceAttendanceCard` + `FaceCaptureScreen`                                            | 已接入真实服务器验证和原始时间记录；按派工限制地点。还没有 GPS/地理围栏、Wi-Fi、排班迟到规则，不能把“选了工地”说成“已验证在工地”                                                          |
| 原 SDK `GetFaceTemplate` / `MatchFaces`；原活体 `nativeDetectYuv`；`faceReconizationRequiredC`；E6/E7 | 首次登记自己；打卡时证明与登记人员一致           | `hrFaceProfile`；`/api/hr/face` 登记、HR review、撤销；内部 `/v1/templates`、`/v1/verify`                  | 摄像头登记、待审/拒绝/通过状态；HR 网页审核                                                | 已使用独立 YuNet/SFace + MiniFASNet 实际推理；模板加密保存，批准禁止自审。身份比对与 PAD 分开；静态 PAD 不证明实时拍摄，原 App 的完整服务器复核算法也不可由这些符号推定                   |
| `ClockInObject.isSynced`、`saveDataLocally`、`syncAttendance/sendAttendance`；E3                      | 网络断开时知道哪些打卡没有送达，恢复后可安全处理 | 已有短期服务端会话、完成结果复用和唯一打卡约束；没有离线可信采集实体                                       | 当前提示网络/验证失败后重新拍摄                                                            | 具有请求重试的幂等保护，尚无离线打卡队列。下一版若支持离线，要区分“本机待上传”和“服务器已确认”，不能离线先显示考勤成功                                                                    |
| E6 `AttendanceCorrection` 是根据原始/更正字段提出的业务建模建议，不是已恢复原数据库                   | 漏打卡、错时间后提交原因，查看处理结果           | 当前保留原始 `hrClockSession/hrFacePunch`，HR 可取消异常会话；尚无员工更正申请实体/API                     | 尚无“补卡/考勤异常”页                                                                      | 现有手工工时与原始打卡分开，跨午夜生成待审草稿且不覆盖手工工时；仍缺员工申请→主管核对→HR改正并保留前后快照的闭环                                                                          |
| `LeaveApplyForm` → `ApplyRequest` → `Post.LeaveApply`；E2                                             | 看可请的假种，填写时间/原因，提交并跟踪          | 独立 `hrLeaveRequest`；`GET/POST /api/hr/mobile/leave`，提交/取消/审核动作、版本与审计记录                 | `LeaveScreen.kt`：新申请、我的申请、状态筛选、取消未审申请                                 | 已实现年假/病假/无薪假/其他，整日日期范围、单级审批；与通用 leave 档案记录分开。尚无附件、余额账本、半天/小时假或假额扣减                                                                 |
| `ExcludeRequest/ExcludeResult`、`fetchTotalDays`；E2                                                  | 提交前知道这次涉及哪些日期、是否冲突             | 后端校验 1–31 个日历日期及与待审/已批准申请重叠；没有假期计量引擎或余额实体                                | 申请表明确整日日期范围和本轮规则                                                           | 当前按包含起止日在内的日历日期申请，不推算应扣假额。休息日、节假日、年假发放、结转、半天/小时及算薪规则尚未实现                                                                           |
| `LeaveApprovalDetails.approveLeave`、`LeaveApprovalRequest` 的决策/意见/主管/代理字段；E2             | 主管在自己的人员范围批准或拒绝，员工看到原因     | `hrLeaveRequest` 的 `pending → approved/rejected/cancelled`；服务端 `reviewScope` 与事务内复核、审计时间线 | `LeaveScreen` 的待我审核视图，网页 `leave-workspace.tsx`；工时仍由 `TimesheetsScreen` 处理 | 已实现 HR/管理员公司范围审核、工头完整申请日期的有效派工范围审核，禁止账号或员工身份自审，记录审核意见；代理、多级审批和批准后撤回尚未实现                                                |
| `PayslipMainActivity`、`PayslipDetailActivity.getData/populateData/acknowledgeButton`；E4             | 按月看自己的工资组成、实发状态，确认已阅         | `hrPayroll`、工资快照、收入扣款明细、付款；`GET /api/hr/mobile/payrolls`                                   | `PayrollScreen`：按月已批准工资，金额与已付/未付                                           | 列表已接入；Android 金额改为采用后端批准快照。尚缺原生工资明细/下载以及单独“签收已阅”记录；签收不能改变实际付款状态                                                                       |
| `LoginResult.notificationStatus`、`UserProfileObject.clkInNotification/clkOutNotification`；E6        | 收到待处理事项和审批结果，再进入相应业务         | 复用 `hrNotification` 保存本人已读；窄接口 `GET/POST /api/hr/mobile/inbox`，请假待办/结果只做站内投影      | `InboxScreen.kt`：未读数、全部/未读/重要筛选、分页、标读、业务入口                         | 已有真实业务来源；主管仅见当前可审核待办，员工见本人近 30 天结果，请假投影最多最新 200 条。标读不审批，不调用外发队列，不返回渠道/供应商配置；原证据不能证明原 App 消息中心布局或推送协议 |
| `PersonalParticularsActivity.saveUserDetails`、`ApprovalDetailActivity`；E5                           | 查看本人资料，提出修改而不直接篡改 HR 档案       | `hrPerson`、`hrEmployment`、`hrMembership`；移动本人资料只读                                               | `ProfileScreen`，公司/角色/个人身份与退出                                                  | 已有身份与资料最小展示；尚无分区资料变更申请和前后版本审批                                                                                                                                |
| 报销草稿/提交/审批独立功能；E1 与 feature `claim-*`                                                   | 整理凭据、提交费用、跟踪批准金额                 | 当前预支/工资/付款是另外的业务实体，不能当报销单                                                           | 没有报销页                                                                                 | 后续可设计 `ClaimReport/ClaimLine/ApprovalAction`，本轮不为凑模块数量放置空功能入口                                                                                                       |

## 员工、工头/主管、HR 应如何分工

员工首页先服务本人任务：今天的签到状态、请假入口与进行中的申请、自己的工资、自己的通知。只有显式绑定 `hrMembership.personId` 后才有员工身份；登录用户 ID 与员工档案 ID 不混用。菜单是否展示由后端能力返回，实际接口仍逐次校验权限。

工头的主要任务是查看负责工地和有效派工期间的人员、登记/提交工时、核对异常。当前工头没有 `time.approve`，所以不能因“主管端”这个名称就赋予全公司工时审批权。本轮请假单独实现审核角色和 `reviewScope`：工头对申请涉及的每一个日历日期都必须有该员工的有效派工，日期有缺口即不可审核；HR/管理员在本公司范围内审核，均禁止自审。请假待办直接复用同一范围判断。

HR 维护人事档案、公司规则、账号绑定、登记审核、异常处理和审批追溯。人脸登记的申请者不能自审；请假也应遵守相同的身份分离原则。工资批准、工资发布/查看、签收和付款应保持独立记录。

## 本轮已补齐的两个真实流程

### 1. 员工请假 → 授权主管/HR 审批 → 员工结果

本轮据原 App 的提交、计算、审批分离方式实现了明确范围的第一版：四种假别、整日日期范围、单级审批和授权范围检查。申请涵盖 1–31 个日历日期；暂不计算法定额度、剩余年假或自动扣薪，也不把日历日期数宣称为应扣工作日数。

实际实体为 `hrLeaveRequest(companyId, personId, userId, leaveType, startOn, endOn, reason, status, reviewReason, reviewedBy, reviewedAt, version)`，另有创建/更新时间；审计时间线保存提交和决策事件。它独立于既有 HR 档案记录，并未创建 `LeaveSegment` 或余额账本。后续应在明确公司政策后设计 `LeaveAccount/LeaveBalanceEntry`、小时假和附件，不把这些未实现内容列作当前能力。

实际接口统一为 `GET/POST /api/hr/mobile/leave`。GET 提供 `mine/review` 范围、状态筛选和分页；POST 为 `submit/review/cancel`。服务器从登录态绑定确定申请人；提交携带幂等键，审核和取消携带当前版本。状态是 `pending → approved/rejected`，本人未处理申请可变为 `cancelled`；当前不支持直接撤回已批准申请。

已实现的验收范围：员工 A 看不到 B 的请假；未授权或仅覆盖部分日期的工头不能审批；同一账号或员工身份不能自审；待审/已批准申请的重叠日期被拦；提交重试复用结果；取消/批准采用版本与事务保护；审核意见可回看；批准不会改写原始打卡、生成工资或记录付款。Android 已有申请表、我的申请、审核列表与状态/意见展示。

### 2. 移动通知收件箱 → 待办/结果 → 原业务详情

本轮复用已有通知候选和已读记录，增加移动端收件箱与未读数，并为请假增加仅站内的待批/结果投影。返回范围由当前公司、账号、员工绑定和有效审核权限决定；不会把旧通知保存的敏感内容直接返回。当前请假投影最多取最新 200 条，本人结果仅近 30 天；这是有界工作收件箱，不是完整历史档案。人脸登记结果仍从本人登记状态读取，尚未新增为通知事件。

已验证：跨公司或其他用户通知不可标读；撤销成员身份、员工绑定或工头派工后不再返回原来可见的事项；同一事件保持稳定 ID，重复标读保留原时间；标读不会批准请假；真实提交→主管待办→审核→员工结果可闭环。业务入口重新请求原接口鉴权，不能仅凭通知 ID 操作原单。此实现不触发队列或外发，测试断言外部请求与投递记录均为零。

随后可扩展“漏打卡/异常时段更正”与工资单详情/签收。优先顺序基于今天可验证的 App 功能证据和 WorkPass 已有基础，不依赖猜测原厂后台实现。

## 本轮完成与验证范围

本轮已落地员工账号关联、角色隔离的移动接口、Kotlin 页面、真实本机人脸服务、HR 登记审核、原始打卡→工时草稿、整日请假审批和站内收件箱。跨午夜保留原始签到/签退；只为具有有效派工且没有既有手工工时的日期生成草稿，异常交 HR 核对。

本子任务已执行真实模型测试 22 项、人脸业务授权与并发测试 13 项、移动收件箱测试 9 项，并通过 TypeScript 检查。人脸业务测试使用 HTTP stub，仅验证业务规则；模型测试是真实本机推理，但小样本不能代表识别准确率。收件箱测试包含真实请假命令流和已读不审批断言。完整后端测试、Android 构建和真机验收由整体验收分别记录，不以模块入口数量代替可运行流程。

详细依据见 `HR-FACE-RESEARCH.md`、`HR-MOBILE-API.md`、`mobile/android/README.md`。原 App 的通知开关、客户端离线存储和商业 SDK 只作为产品与架构研究线索，没有成为 WorkPass 的运行依赖。
