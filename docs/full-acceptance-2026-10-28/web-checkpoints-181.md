# 后台网页版：181项检查点逐条台账

本台账逐条保留历史181项的ID、原要求与原位置，按2026-10-28当前实现重新判断。**当前仍未完整对齐所有要求；这是一份需求审计，不是“181项全部测试通过”证明。** 原材料、旧矩阵与历史执行证据保持不变；本轮103需求/32图复核草稿已纠正假额快照误判。

[机器可读完整台账](web-checkpoints-181.json)包含每条菜单、路由、服务、实体、源码路径/本次哈希、具体缺口及证据；[原Word与32图复核](web-requirements-review.md)保留原始条目和截图定位。

源码基线为 `535b65fbfa83ae889a7c6e087ceb1014551af150`，另有本轮视觉/导航工作区修改。本次只读审核，没有重跑测试。引用历史执行证据保留各自候选归属；当前哈希只用于静态核对。

特别纠正：工资批准时已经保存并展示 `leaveSnapshot`，PL01–PL10覆盖已入账/未入账假额与来源保护。本轮103复核草稿曾把“工资假额快照”误列为缺项，现已同步更正；下表LEV-008、PAY-017按实际实现记录。历史快照与当前余额按时点解释，现代PDF/分享缺项仍保留。

状态含义：

- **已实现仍待特定验收**：当前代码已承载该条业务主条件，并列出实际已验收子条件；仍需所列环境/业务/界面验收。不是全功能通过。
- **部分**：只具备部分子条件；具体缺项必须保留，不能以相关服务或测试总数补齐。
- **未实现**：缺少该条核心业务实体/服务/入口；列出的相邻模块仅帮助定位边界。
- **外部条件**：依赖真实机构/客户/现场验收；如同时缺开发会在本行明确说明，不能理解为只等外部审批。

下表的“证据”均限定到所写子条件。`静态`或测试定义不能替代真实界面/业务验收；没有证据的缺项不补造。新视觉Web/Android尚在归档的报告不纳入本台账结论。

## 入口、实体和代码索引

| 编码 | 当前菜单/路由 | 服务与实体 | 当前代码 |
| --- | --- | --- | --- |
| ONB | /hr → 新建入职/入职草稿；/hr | /api/hr/command: onboarding.*；/api/hr/ipa/preview；hrOnboardingDraft；hrPerson；hrApplication | [onboarding.ts](../../src/modules/hr/onboarding.ts)；[ipa-parser.ts](../../src/modules/hr/ipa-parser.ts)；[editor.tsx](../../src/blocks/hr/onboarding/editor.tsx) |
| PERSON | /hr → 人员 → 档案/雇佣/资料；/hr | /api/hr/command: person.save / employment.save / record.save；hrPerson；hrEmployment；hrRecord | [hr-core-schema.ts](../../src/config/db/hr-core-schema.ts)；[schemas.ts](../../src/modules/hr/core/schemas.ts)；[PersonnelForms.tsx](../../src/blocks/hr/workspace/PersonnelForms.tsx) |
| APPLICATION | /hr → 申请/人员申请历史；/hr | /api/hr/command: application.*；hrApplication | [applications-commands.ts](../../src/modules/hr/core/applications-commands.ts)；[transitions.ts](../../src/modules/hr/core/transitions.ts) |
| ROLE | /hr → 团队 → 账号/派工；/hr | /api/hr/command: member.save / assignment.save；/api/hr/mobile（bootstrap）；hrMembership；hrAssignment | [permissions.ts](../../src/config/hr/permissions.ts)；[TeamForms.tsx](../../src/blocks/hr/workspace/TeamForms.tsx)；[administration-commands.ts](../../src/modules/hr/core/administration-commands.ts) |
| DOCUMENT | /hr → 文件/到期；人员 → 资料；/hr | /api/hr/documents；/api/hr/command: record.save；hrDocument；hrRecord；deadline projection | [documents.ts](../../src/server/hr/documents.ts)；[hr-deadlines.ts](../../src/lib/hr-deadlines.ts)；[types.ts](../../src/config/hr/types.ts) |
| TIMELINE | /hr → 人员 → 时间线/审计；/hr | /api/hr/workspace；hrAuditLog；person timeline projection | [timeline.tsx](../../src/blocks/hr/workspace/timeline.tsx)；[workspace.ts](../../src/modules/hr/core/workspace.ts) |
| LEAVE | 请假 → 配置/申请/审批/月历；/hr-leave | /api/hr/leave-management；/api/hr/mobile/leave；hrLeaveWorkflow；hrLeavePolicy；hrLeaveManagedRequest；hrLeaveRequest | [leave-management.ts](../../src/config/hr/leave-management.ts)；[shared.ts](../../src/modules/hr/leave-management/shared.ts)；[calendar.ts](../../src/modules/hr/leave-management/calendar.ts)；[workflow-editor.tsx](../../src/blocks/hr/leave-workspace/workflow-editor.tsx) |
| ENTITLEMENT | 假期权益 → 账户/授予/到期/结转/撤销；/hr-leave-entitlements | /api/hr/leave-entitlements；hrLeaveEntitlementAccount；hrLeaveEntitlementLot；hrLeaveEntitlementEvent | [leave-entitlements.ts](../../src/config/hr/leave-entitlements.ts)；[revocations.ts](../../src/modules/hr/leave-entitlements/revocations.ts) |
| SCHEDULE | 班次与排班 → 班次/安排/模拟；/hr-scheduling | /api/hr/scheduling；hrScheduleShift；hrScheduleShift（同链revision）；hrScheduleAssignment | [scheduling.ts](../../src/config/hr/scheduling.ts)；[index.ts](../../src/modules/hr/scheduling/index.ts) |
| ROSTER | 排班计划 → 团队/计划/日例外；/hr-roster | /api/hr/roster；hrSchedulePlan；hrSchedulePlanItem；hrScheduleTeam | [roster.ts](../../src/config/hr/roster.ts)；[index.ts](../../src/modules/hr/roster/index.ts) |
| PLANNING | 约束排班 → 技能/约束/需求/建议/预测；/hr-roster-planning | /api/hr/roster-planning；hrSchedulePlanningRun；planning skill/profile/demand | [roster-planning.ts](../../src/config/hr/roster-planning.ts)；[solver.ts](../../src/modules/hr/roster-planning/solver.ts)；[plans.ts](../../src/modules/hr/roster-planning/plans.ts) |
| LIMIT | 工时上限 → 策略/评估/例外；/hr-work-limits | /api/hr/work-limits；hrWorkLimitPolicy；hrWorkLimitEvaluation；hrWorkLimitException | [work-limits.ts](../../src/config/hr/work-limits.ts)；[index.ts](../../src/modules/hr/work-limits/index.ts) |
| QTY | 计量与津贴 → 策略/算例/计量单；/hr-work-quantities | /api/hr/work-quantities；work quantity policy/statement/source claim | [work-quantities.ts](../../src/config/hr/work-quantities.ts)；[math-adjustments.ts](../../src/modules/hr/work-quantities/math-adjustments.ts)；[math-allowances.ts](../../src/modules/hr/work-quantities/math-allowances.ts) |
| HOLIDAY | 个人公假 → 政策/权益/替代日；/hr-holiday-observances | /api/hr/holiday-observances；holiday observance policy/account/event | [holiday-observances.ts](../../src/config/hr/holiday-observances.ts)；[index.ts](../../src/modules/hr/holiday-observances/index.ts) |
| ATTENDANCE | 考勤 → 事件/异常/更正/计算；/hr-attendance | /api/hr/attendance；/api/hr/attendance-files；hrAttendanceEvent；hrAttendanceCorrection；attendance calculation | [attendance.ts](../../src/config/hr/attendance.ts)；[index.ts](../../src/modules/hr/attendance/index.ts) |
| TIME | /hr → 工时；主管工作台 → 工时；/hr | /api/hr/command: timesheet.*；hrTimesheet | [time-commands.ts](../../src/modules/hr/operations/time-commands.ts)；[hr-operations-schema.ts](../../src/config/db/hr-operations-schema.ts) |
| BATCH | 批量工时 → 名单/模板/例外/预览/保存/提交；/hr-time-batches | /api/hr/time-batches；hrTimeBatch；hrTimeBatchItem；unit receipt | [time-batches.ts](../../src/config/hr/time-batches.ts)；[index.ts](../../src/modules/hr/time-batches/index.ts) |
| FACE | 人脸 → 登记/审核；员工打卡；/hr-face | /api/hr/face；face enrollment/reference/verification session | [service.ts](../../src/modules/hr/face/service.ts)；[hr-face-schema.ts](../../src/config/db/hr-face-schema.ts) |
| PAYROLL | 工资结算 → 政策/来源/预览/批准/发布/详情；/hr-payroll-settlement | /api/hr/payroll-settlement；/api/hr/payroll-windows；/api/hr/payslip；hrPayroll；payroll calculation/window/publication；approval leaveSnapshot | [payroll-settlement.ts](../../src/config/hr/payroll-settlement.ts)；[payroll-windows.ts](../../src/config/hr/payroll-windows.ts)；[approval-leave.ts](../../src/modules/hr/payroll-settlement/approval-leave.ts)；[read-payrolls.ts](../../src/modules/hr/payroll-settlement/read-payrolls.ts) |
| ADJUST | 工资更正 → 原单/预览/独立批准/发布/资金历史；/hr-payroll-adjustments | /api/hr/payroll-adjustments；hrPayrollAdjustment；hrPayrollLineage；hrPayrollObligation；cash return | [payroll-adjustments.ts](../../src/config/hr/payroll-adjustments.ts)；[reads.ts](../../src/modules/hr/payroll-adjustments/reads.ts)；[financial.ts](../../src/modules/hr/payroll-adjustments/financial.ts) |
| FINANCE | /hr → 财务 → 工资/预支/付款；/hr | /api/hr/command: payroll.* / advance.* / payment.*；/api/hr/workspace；hrAdvance；hrAllocation；hrPayment；hrPayroll | [payment-commands.ts](../../src/modules/hr/operations/payment-commands.ts)；[advance-commands.ts](../../src/modules/hr/operations/advance-commands.ts)；[hr-operations-schema.ts](../../src/config/db/hr-operations-schema.ts) |
| BANK | 银行批量付款 → 配置/收款账户/批次/文件/对账；/hr/bank-exports | /api/hr/bank-exports；hrBankProfile；hrBankBeneficiary；hrPayrollPaymentBatch；hrPayrollPaymentItem；bank export artifact | [bank-export.ts](../../src/config/hr/bank-export.ts)；[service.ts](../../src/modules/hr/bank-export/service.ts)；[reconciliation.ts](../../src/modules/hr/bank-export/reconciliation.ts)；[README.md](../../src/modules/hr/bank-export/formats/README.md)；[batch-creator.tsx](../../src/blocks/hr/bank-export-workspace/batch-creator.tsx) |
| CLAIMS | 无报销专用入口； | 未实现独立报销分类/申请/额度/支付实体 | [types.ts](../../src/config/hr/types.ts)；[hr-operations-schema.ts](../../src/config/db/hr-operations-schema.ts) |
| REPORT | 无完整成本/工资比较报表；仅/hr概览和明细；/hr | /api/hr/workspace（仅现有概览）；未实现完整cost/report projection | [overview.tsx](../../src/blocks/hr/workspace/overview.tsx)；[queries.ts](../../src/modules/hr/operations/queries.ts) |
| STATUTORY | 无法定算薪/申报专用入口； | 未实现CPF/SDL/FWL法定引擎 | [payroll-settlement.ts](../../src/config/hr/payroll-settlement.ts)；[integrations.ts](../../src/routes/api/hr/integrations.ts) |
| INTEGRATION | 集成状态说明；无已开通官方业务页； | /api/hr/integrations（planned/disabled）；只预留协议，无官方业务闭环 | [integrations.ts](../../src/routes/api/hr/integrations.ts) |
| AGENT | /hr → AI助手；/hr | /api/hr/agent；/api/hr/agent-file；agent proposal/action/file | [agent-types.ts](../../src/config/hr/agent-types.ts)；[agent.ts](../../src/routes/api/hr/agent.ts) |
| NOTIFY | /hr → 通知中心 → 渠道/绑定/规则/历史；/hr | /api/hr/notifications；notification channel/binding/rule/delivery | [notification-types.ts](../../src/config/hr/notification-types.ts)；[notification-center.tsx](../../src/blocks/hr/notification-center.tsx)；[BindingWizard.tsx](../../src/blocks/hr/notification-center/BindingWizard.tsx) |
| VISUAL | /hr及各专业工作台；Android原生界面；/hr | 按各业务API；无独立UX服务；navigation/UI state | [navigation.tsx](../../src/blocks/hr/workspace/navigation.tsx)；[foreman-navigation.tsx](../../src/blocks/hr/foreman-navigation.tsx)；[primitives.tsx](../../src/blocks/hr/workspace/primitives.tsx) |
| OPS | 运维/培训/客户验收文档；非HR业务菜单； | deployment/backup/training acceptance；非业务实体 | [HR-COMPLETION-PLAN.md](../../docs/HR-COMPLETION-PLAN.md) |

## 证据索引

| 编码 | 来源及限制 |
| --- | --- |
| AUD | [本轮原Word与32截图逐项静态复核；缺项不是通过用例](web-requirements-review.md) |
| OLD | [历史测试与源码索引；仅支持条目注明的既有子条件，不声称本轮重跑](../qa-2026-10-26/TEST-EVIDENCE.md) |
| ROLE | [本轮C3真实HTTP RH01–RH12，具体引用见每行](backend/results.md) |
| RESTORE | [本轮隔离SQLite在线备份/恢复及文件只读回验](backend/restore/README.md) |
| FACE | [本轮真实模型与服务联调；非实体手机/真人攻击认证](face/README.md) |
| WEB | [已冻结C3真实浏览器证据；不包含正在进行的新视觉候选](web/README.md) |
| VISUAL | [本轮生产diff只读评审36+3输入；不是界面验收通过证明](independent-review.md) |
| M1 | [可编辑条件顺序审批、余额、日历与真实Web子链](../hr-m1-2026-10-27/README.md) |
| ENT | [假额lot/原假额返还/到期结转阶段证据](../hr-m2c3d-2026-10-28/README.md) |
| HOL | [个人公假与共享来源、历史保护阶段证据](../hr-m2c3e-2026-10-28/requirements-scope.md) |
| SCHED | [七日班次、分钟/休息/OT边界与冻结版本](../hr-m2a-2026-10-27/requirements-scope.md) |
| M2B | [真实考勤/GPS/更正/离线证据及未覆盖边界](../hr-m2b-2026-10-27/requirements-scope.md) |
| BATCH | [批量工时单元原子、固定名单、恢复与实际子链](../hr-m2c1-2026-10-27/requirements-scope.md) |
| ROSTER | [团队计划、日例外、锁和来源优先级](../hr-m2c2-2026-10-27/requirements-scope.md) |
| LIMIT | [实际累计上限与独立精确例外审批](../hr-m2c3a-2026-10-27/README.md) |
| QTY | [分段/抵消/四单位津贴及生效费率，后续金额采用见M3A](../hr-m2c3b-2026-10-27/requirements-scope.md) |
| PLAN | [技能/人数/休息约束排班与有界求解](../hr-m2c3c-2026-10-27/requirements-scope.md) |
| M3A | [来源工资、输入/费率/采用及冻结子条件](../hr-m3a-2026-10-28/README.md) |
| M3B1 | [工资窗口/共享舍入/发布/来源保护](../hr-m3b1-2026-10-28/README.md) |
| M3B2 | [单原单重估；AS/容量与根独立AL/AR分开来源，不加总](../hr-m3b2-2026-10-28/backend-results.md) |
| BANK | [具体测试定义；已保存执行见M3B2 root-results，非银行认证](../../tests/hr-bank-export.test.ts) |
| FORMAT | [序列化实际范围、规范限制；测试定义hr-bank-formats.test.ts](../../src/modules/hr/bank-export/formats/README.md) |
| LEAVESNAP | [PL01–PL10实际定义；冻结假额非当前余额，非本审计重新运行](../../tests/hr-payroll-leave-snapshot.test.ts) |

## 人员与雇佣（17项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| EMP-001<br>W3:T06:R002 | 在同一公司通过手录、护照及任一IPA版本建档，后续补充资料继续维护同一personId，不重复创建人员。 | **部分**；入口 ONB。手工、护照及单份IPA进入入职草稿并可关联既有人。 | 双IPA同人合并和跨入口重复冲突仍需完整闭环。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；onboarding既有建档/查重；不证明双IPA合并 |
| EMP-002<br>W3:T06:R003 | 拖入雇主版或工人版IPA后自动识别类型；显示提取来源与待核对字段，无法识别时仍可手动建档。 | **已实现仍待特定验收**；入口 ONB。IPA类型识别、来源字段和人工复核/回退存在。 | 待真实扫描质量、两版本版式及浏览器上传逐类验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；ipa-parser/onboarding既有测试；未做真实OCR准确率承诺 |
| EMP-003<br>W3:T06:R004 | 同一人的两版IPA合并核对，姓名、护照、FIN、工资冲突逐项提示；不以低置信度值静默覆盖已核对资料。 | **未实现**；入口 ONB。可分别保存原件；没有双版本字段级合并界面。 | 需同人匹配、字段来源优先级、冲突选择及人工确认记录。 | [AUD](web-requirements-review.md)；当前入职模型及原字段逐项对照 |
| EMP-004<br>W3:T06:R005 | 向导未完成可暂存、关闭并继续；未完成状态和缺失资料可见，完成前不冒充资料齐全。 | **已实现仍待特定验收**；入口 ONB。服务器草稿、重新打开、就绪检查和确认建档具备。 | 待新视觉候选逐一验收关页/恢复及未完成提示。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；onboarding草稿/提交测试及旧Web证据 |
| EMP-005<br>W3:T06:R006 | 按公司与阶段设置必填、选填和延期补件理由；历史档案不因新增必填项被无提示阻断。 | **部分**；入口 ONB。有固定准备清单、缺项阻止和草稿保存。 | 没有按公司、阶段配置必填/可延后字段的规则编辑器。 | [AUD](web-requirements-review.md)；固定readiness与Word要求对照 |
| EMP-006<br>W3:T06:R007 | 保存编号、英文及中文名、生日性别、国籍、婚姻、母国地址、国际手机号、紧急联系人和转工原雇主；保留护照核验来源。 | **部分**；入口 PERSON。已有姓名、国籍、性别、出生、护照、FIN/WP、电话等。 | 中文名、种族婚姻、档案邮箱、地址、紧急联系人等字段不足。 | [ROLE](backend/results.md)、[AUD](web-requirements-review.md)；RH05验证人员写权限；不证明全部字段已具备 |
| EMP-007<br>W3:T06:R008 | 孟加拉等国护照可保存父母姓名；按国家文档差异扩展字段，缺少该字段不影响其他国籍建档。 | **未实现**；入口 PERSON。通用资料可存说明，未有父母姓名专用规则。 | 需按国籍显示/校验父母字段及可搜索历史。 | [AUD](web-requirements-review.md)；hrPerson字段与原Word对照 |
| EMP-008<br>W3:T06:R009 | 人员编号、护照及FIN重复受到公司范围校验；相同人员跨公司归属采用明确授权，不自动共享资料。 | **部分**；入口 PERSON,ROLE。护照/FIN公司内约束及跨公司访问保护存在。 | 人员编号未有同等唯一约束；跨公司复用/共享人员需明确业务模型。 | [ROLE](backend/results.md)；RH03/RH04验证绑定与跨公司拒绝 |
| EMP-009<br>W3:T06:R010 | 从护照起建时可创建WP申请，记录申请日、WP号、工种、主承包商、经办人与回执原件。 | **部分**；入口 APPLICATION。申请保存WP、职业、日期、办理人及关联文档。 | 主承包商/入境等结构化字段与阶段完整性尚缺。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[AUD](web-requirements-review.md)；申请固定字段、阶段及旧测试 |
| EMP-010<br>W3:T06:R011 | IPA批准记录FIN、行业、签发截止、征费、保证金传送编号和薪资结构；能辨别每项来自雇主版还是工人版。 | **部分**；入口 ONB,PERSON。IPA可带入FIN、行业、Levy、SB及工资条款并人工核对。 | 双IPA每字段来源和冲突合并未实现；不能把总JSON当完成。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[AUD](web-requirements-review.md)；IPA提取/工资条款字段核对 |
| EMP-011<br>W3:T06:R012 | 薪资资料保存基本工资、固定津贴、宿舍及其他扣款、每周工时、工作天数、日薪时薪和OT单价，并记录生效日期。 | **部分**；入口 PAYROLL,PERSON。薪资条款及生效政策可保存明确分钟/小时单价、津贴和OT。 | 没有从IPA周工时/天数自动推导时薪的完整可配置公式及全字段联动。 | [M3A](../hr-m3a-2026-10-28/README.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；明确费率版本与津贴按日采用；非自动IPA换算 |
| EMP-012<br>W3:T06:R013 | 申请阶段可追踪新申请、IPA批准、签发前准备、准证签发及实体卡签收；缺少必需信息时给出可理解的阻断原因。 | **已实现仍待特定验收**；入口 APPLICATION。固定申请阶段、转换守卫、缺资料原因与审计可读。 | 待真实业务各阶段用户验收；该流程不是任意审批设计器。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[ROLE](backend/results.md)；application.transition既有用例；RH05真实caseworker建申请 |
| EMP-013<br>W3:T06:R014 | 签发前可登记保证金、医疗保险、PCP、体检结果、Onboard预订、入境日期、CSOC及宿舍床位，并关联附件。 | **部分**；入口 PERSON,DOCUMENT。保险、保证金、PCP、体检、Onboard和证书可存资料/附件。 | 入境日期、床位及专用阶段字段/校验仍不完整。 | [AUD](web-requirements-review.md)；通用record类型不等于专用业务实体 |
| EMP-014<br>W3:T06:R015 | 签发后保存WP签发到期、入职、合同、雇佣类型、主管、收款账号；转正、鞋码和其他技能证书可后补。 | **部分**；入口 PERSON,BANK。雇佣、合同资料、证书及加密收款银行账户已存在。 | 雇佣类型、试用转正、主管/鞋码等专用字段和联动不全。 | [BANK](../../tests/hr-bank-export.test.ts)、[AUD](web-requirements-review.md)；beneficiary版本加密与雇佣字段静态核对 |
| EMP-015<br>W3:T06:R016 | 宿舍入住退宿和适用人员的6ME体检形成独立日期记录；查询历史不被当前地址或最新体检覆盖。 | **部分**；入口 PERSON,DOCUMENT。住宿/体检可保存通用日期记录与历史附件。 | 未有完整住宿迁移、床位和6ME专用周期/状态管理。 | [AUD](web-requirements-review.md)；record种类和deadline来源核查 |
| EMP-016<br>W3:T06:R017 | 家庭子女、教育、工作经历、自定义字段可按需要启用，资料敏感性、附件和最少必填说明明确。 | **部分**；入口 PERSON。教育证书等可用分类资料保存。 | 家庭/子女完整结构与公司自定义字段配置未实现。 | [AUD](web-requirements-review.md)；hrPerson/detailsJson不是字段配置器 |
| EMP-017<br>W3:T06:R018 | 日周年度标准工时、假期日历、兼职、职位组和人员类别独立配置，并按生效日期影响后续计算。 | **部分**；入口 SCHEDULE,QTY。周班表、日历、生效版本及四单位津贴数量具备。 | 兼职身份、工作组/工作类别和全年标准工时管理不完整。 | [SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；M2A周表与C3B单位/费率；不覆盖缺失组织模型 |

## 账号与角色（12项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| ACC-001<br>W3:T07:R002 | HR从已有人员档案单独开通员工账号，员工身份绑定personId与companyId，无法凭员工编号自行认领他人资料。 | **部分**；入口 ROLE。管理员可把已注册账号绑定公司和人员。 | 不是HR从人员档案直接发起完整开通/邀请流程。 | [ROLE](backend/results.md)；RH01/RH03真实成员和唯一绑定 |
| ACC-002<br>W3:T07:R003 | 单人及批量发邀请前显示选中人数、公司和缺失联系方式；跨页选人不误选未授权人员。 | **未实现**；入口 ROLE。团队有成员保存，未有员工邀请批次。 | 需单个/批量邀请、收件人预览、固定选择范围和失败处理。 | [AUD](web-requirements-review.md)；member.save边界核查 |
| ACC-003<br>W3:T07:R004 | 邀请链接或二维码有失效时间、单次消费和撤销；重复使用、篡改公司或人员参数均失败且保留日志。 | **未实现**；入口 ROLE。无员工激活链接/二维码实体。 | 需有效期、一次性消费、撤销、重发及审计。 | [AUD](web-requirements-review.md)；通知绑定token不能当员工激活 |
| ACC-004<br>W3:T07:R005 | 员工没有邮箱仍可用经核验手机号或公司代码加员工号激活；不把普通工号当作密码。 | **未实现**；入口 ROLE。当前依赖既有登录账号。 | 未支持无邮箱的手机或公司+工号安全激活。 | [AUD](web-requirements-review.md)；账号绑定契约核查 |
| ACC-005<br>W3:T07:R006 | 短信或其他激活渠道未开通时可由HR现场发放一次性激活信息；默认公共密码及全员共用账号不可用。 | **未实现**；入口 ROLE。未提供现场一次性员工激活。 | 需HR身份核验、一次性凭据、限时及审计。 | [AUD](web-requirements-review.md)；现有成员编辑并非现场核验流程 |
| ACC-006<br>W3:T07:R007 | 员工只看自己已开放的考勤、假期、报销、工资单及通知，直接改URL或调用API也不能读同事记录。 | **部分**；入口 ROLE,LEAVE,PAYROLL。本人考勤/请假/通知及已发布工资有身份和发布限制。 | 报销模块缺失；完整个人资料可见/可改边界还需专项。 | [ROLE](backend/results.md)、[WEB](web/README.md)；RH04/RH08–10；员工发布/撤回/已阅真实读写 |
| ACC-007<br>W3:T07:R008 | 模块开关、登录停用和业务数据范围分别执行；关闭工资单模块不影响必要的打卡权限。 | **部分**；入口 ROLE。成员启停和业务权限在服务端检查。 | 没有员工各业务模块独立开关及与登录启停分离的配置。 | [ROLE](backend/results.md)；RH09/RH12撤权；不证明模块开关 |
| ACC-008<br>W3:T07:R009 | 换手机、手机号变更及密码重置需重新验证；HR强制重置和人工找回带原因与审计，不能改掉他人的绑定。 | **部分**；入口 ROLE。基础登录/密码功能及成员审计存在。 | 手机号/设备更换和HR人工恢复的完整验证流程未交付。 | [AUD](web-requirements-review.md)；auth基础能力与HR成员流程区分 |
| ACC-009<br>W3:T07:R010 | 离职或停用会撤销会话和新打卡权限；历史工资单访问是否保留按政策配置，不删除财务证据。 | **部分**；入口 ROLE。停用或重绑后HR数据及原回执立即拒绝。 | 结束雇佣不自动停用成员；全局会话吊销及离职历史开放政策缺失。 | [ROLE](backend/results.md)；RH09–12停用、重绑、恢复及最小回执 |
| ACC-010<br>W3:T07:R011 | 无手机人员仍可由工头人工录工时或在共享设备签到签退；共享设备不暴露上一人的工资和档案。 | **部分**；入口 ATTENDANCE,ROLE。工头可在授权范围人工录工时，无需员工手机。 | 共享设备切人、登出及残留隐私的正式流程未验收。 | [ROLE](backend/results.md)、[BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)；RH06及C1人工批次；非共享设备认证 |
| ACC-011<br>W3:T07:R012 | 同一账号兼任工头与员工时可切换个人和管理工作区；个人操作不继承全组敏感工资权限。 | **部分**；入口 ROLE,ATTENDANCE。foreman可有person绑定并按本人/分配范围读取。 | 尚需完整双身份切换入口与全部页面隐私的用户验收。 | [ROLE](backend/results.md)；六角色bootstrap和工头范围；非全界面双身份验收 |
| ACC-012<br>W3:T07:R013 | 员工端按实际人员语言提供清晰文案和大触控区；第一期中英文完整，后续东南亚语言可扩展。 | **部分**；入口 VISUAL。中文/英文及当前大按钮、空态、原生手机界面具备。 | 其他语言未交付；当前各角色全页面视觉验收按另行报告，不在此静态签收。 | [VISUAL](independent-review.md)；本轮生产视觉评审；不冒用正在写的候选报告 |

## 人脸与身份（12项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| BIO-001<br>W3:T08:R002 | HR核验真人后登记人脸参考及人员绑定；录入头像或指纹参考号不自动标记为通过人脸注册。 | **部分**；入口 FACE。登记申请、服务端参考人脸绑定及HR独立审核存在。 | 真实本人现场证件核验和登记运营需客户实测。 | [FACE](face/README.md)；真实Node/Python登记→HR批准→打卡；未代替现场身份认证 |
| BIO-002<br>W3:T08:R003 | 登记界面说明采集用途、保存及替代方式，记录告知版本和适用处理依据；未启用人脸仍能走人工流程。 | **部分**；入口 FACE。有用途同意及人工替代路径。 | 完整保留期、适用依据版本、撤回后处理与运营告知仍不足。 | [AUD](web-requirements-review.md)、[FACE](face/README.md)；当前consent/手工路径；不作法律合规签收 |
| BIO-003<br>W3:T08:R004 | 打卡时1比1校验当前登录员工与登记参考；活体检测和人脸匹配结果分别保存，不在全体人员中猜测身份。 | **已实现仍待特定验收**；入口 FACE。登录绑定后的1:1比对与独立PAD检查在服务端执行。 | 需真实设备/人群阈值及生产部署验收。 | [FACE](face/README.md)；22项真实模型测试及真实服务链 |
| BIO-004<br>W3:T08:R005 | 遮挡、低光、施工安全装备及不同肤色设备实测通过率、误拒和人工回退；阈值由试点确定并留版本。 | **外部条件**；入口 FACE。有本地模型与合成/受测图片基线。 | 未完成PPE、肤色、低光、多设备真实样本准确率评测。 | [FACE](face/README.md)；模型测试不是现场分群误识/拒识统计 |
| BIO-005<br>W3:T08:R006 | 服务端验证检测会话、有效期、随机挑战与人员绑定；伪造浏览器success、重复提交照片或回放会话不能直接成功。 | **部分**；入口 FACE。会话绑定、有效期、一次性消费及重复提交保护存在。 | 无动态随机挑战；新会话重复图片攻击不能据旧会话防重即视为解决。 | [FACE](face/README.md)；实际打卡重复链；随机挑战缺项保留 |
| BIO-006<br>W3:T08:R007 | 照片、视频或屏幕翻拍攻击有活体策略；无法判断时进入复核，不能自动扣工资或标记旷工。 | **部分**；入口 FACE,ATTENDANCE。静态PAD和手工/补卡替代存在，失败不直接罚薪。 | 照片/屏幕/视频/注入攻击需真实攻击集与活体方案验收。 | [FACE](face/README.md)、[M2B](../hr-m2b-2026-10-27/requirements-scope.md)；服务失败边界及补卡；非活体认证 |
| BIO-007<br>W3:T08:R008 | 相机或定位拒绝、网络失败给出下一步和人工申请入口；不通过反复弹权限窗形成死循环。 | **已实现仍待特定验收**；入口 FACE,ATTENDANCE。权限或网络失败显示原因，可走人工记录/更正。 | 待真实Android机型拒绝相机/GPS、断网和恢复全路径验收。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)、[FACE](face/README.md)；M2B补卡与离线阶段；本轮服务链 |
| BIO-008<br>W3:T08:R009 | 记录定位坐标、精度、时间、工地围栏版本与偏差；仅坐标接近不等于证明真人在现场。 | **已实现仍待特定验收**；入口 ATTENDANCE。GPS精度/采集时效/围栏版本、位置判断与身份判断分开。 | 待真实工地围栏和设备漂移验收；mock标记不是可信设备证明。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；EVT/GPS/围栏边界与R系列读取测试 |
| BIO-009<br>W3:T08:R010 | 设备Face ID或Touch ID仅作为账号设备验证，不冒充工人与档案人脸的比对证据。 | **已实现仍待特定验收**；入口 FACE。采用业务人脸参考绑定，不把设备解锁当员工身份。 | 此为架构约束；没有额外交付设备FaceID登录功能。 | [FACE](face/README.md)；真实服务1:1输入与身份绑定核对 |
| BIO-010<br>W3:T08:R011 | 参考脸重录要HR审批或现场核验，撤销旧参考；新旧版本、原因、操作人和时间可调查。 | **已实现仍待特定验收**；入口 FACE。重新登记由HR审核，参考版本/撤销和操作者有审计。 | 待真实人员更换、误登记撤销、历史展示的运营验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[FACE](face/README.md)；face生命周期/撤权测试及本轮登记链 |
| BIO-011<br>W3:T08:R012 | 生物数据和照片私有存储、按权限访问、设置保留与删除任务；删除模板不删掉必要的考勤业务结果。 | **部分**；入口 FACE,DOCUMENT。生物模板加密，原件/附件鉴权，访问范围受限。 | 自动保留/删除任务及全系统删除证明未实现。 | [FACE](face/README.md)、[RESTORE](backend/restore/README.md)；恢复文件受权读取不证明自动清理 |
| BIO-012<br>W3:T08:R013 | 识别供应商停用、额度不足或超时不拖垮考勤；显示待复核且保留工头人工登记，试点数据不上公共模型。 | **部分**；入口 FACE,ATTENDANCE。模型失败关闭验证，不伪造通过，人工工时/补卡仍可用。 | 无第三方额度/超时自动生成待核队列的完整策略。 | [FACE](face/README.md)、[M2B](../hr-m2b-2026-10-27/requirements-scope.md)；模型失败边界与人工更正独立 |

## 考勤与工时（17项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| ATT-001<br>W3:T09:R002 | 工头可对责任工地人员手工录入起止及工时、提交审核；用户不使用人脸或手机时仍可完成结算来源登记。 | **已实现仍待特定验收**；入口 TIME。工头按日期工地范围录入、保存草稿、提交并由他人审核。 | 待客户真实工地人员例外验收。 | [ROLE](backend/results.md)、[BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)；RH06真实工头录入；C1手工来源/提交 |
| ATT-002<br>W3:T09:R003 | 手工签到和手工签退保留独立入口及来源标记；不能用已填总工时冒充实时原始签到签退事件。 | **已实现仍待特定验收**；入口 ATTENDANCE。签到、签退独立事件且明确手工/人脸来源。 | 待真实手机时钟和长时后台条件。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；BE01/03/06/08及两端四动作 |
| ATT-003<br>W3:T09:R004 | 本人手机签到及签退产生唯一原始事件，包含人员、公司、工地、设备、采集及接收时间和证据状态。 | **已实现仍待特定验收**；入口 ATTENDANCE。事件UUID、绑定身份、公司工地、设备声明、双时间和证据保存。 | 设备/时钟为采集声明，不是可信硬件证明。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；BE01/02/04/05与R01/R11 |
| ATT-004<br>W3:T09:R005 | 同一人同日可在多个工地工作并保存多段工时；明确时间段跨工地重叠时服务端阻止提交。 | **已实现仍待特定验收**；入口 ATTENDANCE,TIME。多段和跨工地有单开放段及重叠守卫。 | 多工地现场切换UI仍需专项用户验收。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；BE06/07/08实际服务守卫 |
| ATT-005<br>W3:T09:R006 | 跨夜22时到次日06时明确所属业务日和假期归属；现有拆两日方案可用，新增单段跨夜须独立验收。 | **已实现仍待特定验收**；入口 ATTENDANCE,SCHEDULE,PAYROLL。跨夜按实际日期拆分，日历/假期来源与工资来源保留。 | 超支持窗口/DST歧义明确阻断；待真实夜班全链验收。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)、[SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[M3A](../hr-m3a-2026-10-28/README.md)；R02/R03/R12、P18–20及source按日采用 |
| ATT-006<br>W3:T09:R007 | 支持一日多次签到签退及休息配对，不限制为仅一组；漏签、重复签、顺序异常给出人工处理入口。 | **已实现仍待特定验收**；入口 ATTENDANCE。多次上下班和休息配对、错误码及补卡路径具备。 | 不等于硬件餐卡设备或任意餐次规则已验证。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；R02/R07/R09与真实四动作 |
| ATT-007<br>W3:T09:R008 | 原始打卡与修正工时分别显示；修正留原值、改后值、原因、附件和审批，不改写原始设备证据。 | **已实现仍待特定验收**；入口 ATTENDANCE。更正前后值、原因、私有附件、独立审批保留原事件。 | 待客户实际附件/多人审核运营验收。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；BE10/12/13、Web W03/W04及私有附件SHA回读 |
| ATT-008<br>W3:T09:R009 | 日月视图可筛缺卡、迟到、早退、工时不足、缺勤和待复核，点击能查看触发规则和关联原始记录。 | **部分**；入口 ATTENDANCE。有日/月异常列表、具体配对原因及来源跳转。 | 独立GPS异常分组、全部异常筛选与大规模UI还不完整。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；R06–09/R12；不把无数据自动判旷工 |
| ATT-009<br>W3:T09:R010 | 补建缺失日期只生成待处理占位，不自动制造已出勤或缺勤结论；撤回补建不删除原始事件。 | **已实现仍待特定验收**；入口 ATTENDANCE,ROSTER。缺数据占位、撤回、明确未工作/未安排与真实事件分开。 | 待客户按月批处理缺日的操作验收。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)、[ROSTER](../hr-m2c2-2026-10-27/requirements-scope.md)；BE16撤回不删后来事件；C2锁/日例外 |
| ATT-010<br>W3:T09:R011 | 工头只能录入和提交负责范围内人员；调工地后旧记录仍保留原归属，HR审核范围由服务端控制。 | **已实现仍待特定验收**；入口 ATTENDANCE,ROLE。当前及历史读取重验整段日期/工地授权，HR审核另守卫。 | 待客户实际组织派工边界。 | [ROLE](backend/results.md)、[M2B](../hr-m2b-2026-10-27/requirements-scope.md)；RH06及R01–05/R11含跨夜中间日 |
| ATT-011<br>W3:T09:R012 | 批量录工时先选公司工地日期和人员，再统一填模板、逐人例外和预览；保存草稿及提交失败均可恢复。 | **已实现仍待特定验收**；入口 BATCH。工地/日期、跨页名单、模板、逐人例外、预览与草稿恢复具备。 | 限定单自然日手工批次，不支持任意离线批量审批。 | [BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)；WEB-C1-01–05、BE01/05/06 |
| ATT-012<br>W3:T09:R013 | 批量提交验证整批冲突并返回具体人员原因；重复点击和网络重试不重复建工时，原子性策略明确。 | **已实现仍待特定验收**；入口 BATCH。逐人错误、固定最多10项单元原子、整批部分成功及同键恢复。 | 需明确单元与整批边界；客户中断环境待验收。 | [BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)；WEB-C1-03/04/07、BE03/04/06/09及真实恢复 |
| ATT-013<br>W3:T09:R014 | 已批准工时不可直接覆盖；作废需理由及审计，有结算来源时给出调整路径。 | **部分**；入口 TIME,ADJUST。批准/采用来源防覆盖，作废需原因；费率更正独立保留历史。 | 已结算工时数量变化/来源替换的完整补发调整仍缺。 | [M3A](../hr-m3a-2026-10-28/README.md)、[M3B1](../hr-m3b1-2026-10-28/README.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；来源保护与旧入口守卫；不泛化费率更正为所有工时更正 |
| ATT-014<br>W3:T09:R015 | 工资组成引用具体批准工时版本；工时更正不会默改已批准工资，调整后能追溯原记录。 | **部分**；入口 PAYROLL,ADJUST。工资冻结具体来源版本、防重复采用，费率更正有原单链。 | 尚无所有已采用工时/数量变化的完整重算调整链。 | [M3A](../hr-m3a-2026-10-28/README.md)、[M3B1](../hr-m3b1-2026-10-28/README.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；source bridge/window protection与AS来源回归 |
| ATT-015<br>W3:T09:R016 | 日明细按日期、人员、工地和异常筛选，可查看所选工地与实际位置、照片权限、备注及分页。 | **部分**；入口 ATTENDANCE,DOCUMENT。人员日期工地事件分页、原始/有效证据及私有附件可读。 | 任意跨月组合查询、Web打卡附照及全部列表规模仍待补齐。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)、[RESTORE](backend/restore/README.md)；R01/R05/R11与恢复4个考勤附件读取 |
| ATT-016<br>W3:T09:R017 | 离线事件保留设备时间与服务器接收时间，恢复后按幂等键补传；未经服务端验证不显示为验证成功。 | **已实现仍待特定验收**；入口 ATTENDANCE。Android持久离线手工事件、原幂等信封和双时间补传存在。 | Web无离线持久采集；实体手机长休眠/重启仍待专项。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)；中英断网→强停→补传ID/time/hash不变 |
| ATT-017<br>W3:T09:R018 | 工地切换先结束前一工作段或明确转场流程；交通和休息时间是否计费由规则解释，避免重复计算。 | **部分**；入口 ATTENDANCE,QTY。先结束再换工地，休息并集、不把间隔自动算工作。 | 交通段/带薪休息专用资格及计费规则未完整建模。 | [M2B](../hr-m2b-2026-10-27/requirements-scope.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；开放段守卫和数量来源；非交通模型 |

## 班次与排班（12项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| SHR-001<br>W3:T10:R002 | 班次有编号名称、启用、生效日期及复制，复制后生成独立版本，不能改变旧工时已采用的规则。 | **已实现仍待特定验收**；入口 SCHEDULE。班次代码/名称/启停、生效发布版本、复制及精确来源冻结具备。 | 独立复制与停用后所有UI入口仍需专项验收。 | [SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[M3A](../hr-m3a-2026-10-28/README.md)；B01/B08与正式来源采用保护 |
| SHR-002<br>W3:T10:R003 | 每周各日配置上班下班、跨夜、半天、休息日和多段休息，预览至少包含正常工作日、休息日和公共假期。 | **部分**；入口 SCHEDULE,ATTENDANCE。七日、跨夜、短时半天表达、多休息和日类型预览具备。 | 无独立半天类型/计薪政策；全部餐卡组合未逐一验收。 | [SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[M2B](../hr-m2b-2026-10-27/requirements-scope.md)；P15–20及真实事件配对；不混同硬件餐卡 |
| SHR-003<br>W3:T10:R004 | 迟到早退可配置宽限、计量单位及取整；展示扣减解释，启用前经过适用性核验，不能默认惩罚性扣款。 | **已实现仍待特定验收**；入口 SCHEDULE,QTY。宽限异常与计薪分钟分开；显式分段/取整规则需算例再发布。 | 待客户规则资格确认，软件可算不等于扣款合法。 | [SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；P11/P12、Q01/Q02原生算例及边界 |
| SHR-004<br>W3:T10:R005 | 普通及提前加班分别配置最短时长、取整单位和方向；15分钟边界前后各测一次，未授权提前到岗不自动计薪。 | **已实现仍待特定验收**；入口 SCHEDULE,QTY。提前/延后门槛、独立取整及未确认OT隔离，来源可追溯。 | 需客户明确何时授权加班；未自动推定早到应付。 | [SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；P06–10与confirmed/candidate桶 |
| SHR-005<br>W3:T10:R006 | 午晚餐可按实际打卡配对或固定规则扣休息，缺餐卡进入异常；同一休息不被重复扣除。 | **部分**；入口 ATTENDANCE,SCHEDULE。真实休息配对与固定休息取并集，不重复扣除。 | 截图餐卡编号2/3、4/5、6/7及每餐缺卡策略没有完整配置。 | [SCHED](../hr-m2a-2026-10-27/requirements-scope.md)、[M2B](../hr-m2b-2026-10-27/requirements-scope.md)；P02/P03/P13及R02/R07/R09 |
| SHR-006<br>W3:T10:R007 | 正常、休息日、公共假期和多种加班档位分开计算；1.0到3.0及固定金额均有条件和法定适用说明。 | **部分**；入口 QTY,PAYROLL。正常/早晚OT/休息日/PH桶及显式生效费率映射已具备。 | 任意OT1–3别名、完整支付资格/法定倍率引擎仍缺。 | [QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)、[M3A](../hr-m3a-2026-10-28/README.md)；Q04和工资premium来源；无默认法律费率 |
| SHR-007<br>W3:T10:R008 | 迟到抵消加班、公共假期抵消等竞品选项默认不直接照搬；规则获确认且提供合法计算例子后才能启用。 | **已实现仍待特定验收**；入口 QTY。迟到/早退和实际PH分钟抵消可显式配置，强制算例和发布版本。 | 待客户政策审议；PH权益余额与实际PH分钟不是同一来源。 | [QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；Q03真实Web晚OT60→35；Q04数学断言，非PH全UI验收 |
| SHR-008<br>W3:T10:R009 | 最大工时、加班上限及分段扣减的单位明确；超限仅提示或阻止哪一步可配置并有审批记录。 | **已实现仍待特定验收**；入口 LIMIT,QTY,PLANNING。实际累计上限、阶段警告/阻止、精确独立例外及分段分钟规则具备。 | 计划预测与实际累计分开；待客户选定规则及合法性核验。 | [LIMIT](../hr-m2c3a-2026-10-27/README.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)、[PLAN](../hr-m2c3c-2026-10-27/requirements-scope.md)；C3A跨工地450边界、Q02分段、C3C计划硬约束 |
| SHR-009<br>W3:T10:R010 | 员工、团队及工地排班支持生效区间、复制周期、停用和冲突检测；临时安排优先级清晰且可追溯。 | **已实现仍待特定验收**；入口 ROSTER,SCHEDULE。人员/团队/工地计划、复制、优先级、日例外、有效期与锁具备。 | 需要客户排班冲突策略验收；不能直接覆盖历史采用。 | [ROSTER](../hr-m2c2-2026-10-27/requirements-scope.md)；C2发布/复制/冲突/锁和历史来源测试 |
| SHR-010<br>W3:T10:R011 | 自动排班需明确技能、工地、休息及人数约束；无可行结果时列出冲突，不任意覆盖人工排班。 | **已实现仍待特定验收**；入口 PLANNING。技能/人数/工地/休息及计划上限有界求解，完整建议明确发布。 | 100人/200需求/1000槽边界；预算耗尽不等于无解，非无限优化器。 | [PLAN](../hr-m2c3c-2026-10-27/requirements-scope.md)；PS内核/343穷举、Web76槽、PX01容量与不可行诊断 |
| SHR-011<br>W3:T10:R012 | 轮班餐费交通健康等津贴按次数、天数、小时或固定额配置，来源工时和生效费率能查到。 | **已实现仍待特定验收**；入口 QTY,PAYROLL。次/天/小时/固定周期精确数量、发生键去重、生效费率及工资采用具备。 | 客户餐补/交通/健康资格须显式配置；非自动推断资格。 | [QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)、[M3A](../hr-m3a-2026-10-28/README.md)；Q06–09四单位、期中费率分行与金额来源 |
| SHR-012<br>W3:T10:R013 | 批量更新可排除日期和锁定记录；更新前显示影响人数天数，不能触及已结算历史。 | **已实现仍待特定验收**；入口 ROSTER,PLANNING。批量固定名单、排除、锁、影响预览与历史采用保护具备。 | 计划发布原子与手工工时分单元原子不可混为一谈。 | [ROSTER](../hr-m2c2-2026-10-27/requirements-scope.md)、[PLAN](../hr-m2c3c-2026-10-27/requirements-scope.md)；C2保护人工/明确未安排；C3C W04/W10 |

## 请假与假额（8项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| LEV-001<br>W3:T11:R002 | 年假、病假、住院假和其他假期定义适用人员、资格起日、计量单位和附件要求。 | **部分**；入口 LEAVE,ENTITLEMENT。annual/sick/unpaid/other、资格、生效和日/半日/小时规则可配。 | 无独立住院假；MC诊所/日期/天数/迟补证明闭环未齐。 | [M1](../hr-m1-2026-10-27/README.md)、[ENT](../hr-m2c3d-2026-10-28/README.md)；M1单位预览与C3D资格/假额；不是全部假种 |
| LEV-002<br>W3:T11:R003 | 余额显示已获、已用、预占、剩余和到期；按比例、结转、过期及人工调整都有来源流水。 | **已实现仍待特定验收**；入口 ENTITLEMENT。已入账、预占、已用、到期、结转、手工调整和来源台账可核对。 | 自动资格不是全套法律规则；待客户具体比例与期初余额验收。 | [ENT](../hr-m2c3d-2026-10-28/README.md)；C3D分钟/日lot、grant/expiry/carry及独立不变量 |
| LEV-003<br>W3:T11:R004 | 月历可切换公司月份和类别；按权限显示团队休假，不向普通员工公开同事病因或医疗附件。 | **部分**；入口 LEAVE。授权公司月历及本人/工头/审批范围过滤具备。 | 服务月历主参数是month；独立类别、团队组合筛选仍需完善。 | [M1](../hr-m1-2026-10-27/README.md)；真实月历与服务scope；不把授权范围当筛选控件 |
| LEV-004<br>W3:T11:R005 | 按整天、半天或小时申请时检查重叠和班次，休息日及公共假期是否占额由规则确定。 | **已实现仍待特定验收**；入口 LEAVE,HOLIDAY。日/半日/小时、重叠、周日历、公假与个人公假解析具备。 | 待客户不同班次/跨年组合用户验收；无未经确认的法定默认。 | [M1](../hr-m1-2026-10-27/README.md)、[HOL](../hr-m2c3e-2026-10-28/requirements-scope.md)；M1预览/冲突与C3E共享来源 |
| LEV-005<br>W3:T11:R006 | 提交、批准、驳回、取消和撤回分别处理额度占用；并发申请不会让可用余额穿透。 | **已实现仍待特定验收**；入口 LEAVE,ENTITLEMENT。提交预占、顺序条件审批、驳回撤回释放及已批整单撤销返还具备。 | 1–5步骤/最多8路由、all/any；不是任意表达式/加签代理流程。 | [M1](../hr-m1-2026-10-27/README.md)、[ENT](../hr-m2c3d-2026-10-28/README.md)；两级Web审批与C3D原假额返还/到期量，不是现金退款 |
| LEV-006<br>W3:T11:R007 | 病假单MC可私有上传和授权查看；补件和逾期有状态，普通工头仅见必要出勤信息。 | **部分**；入口 LEAVE,DOCUMENT。一般文件私有访问、请假审核和最小主管范围具备。 | 专用MC附件、诊所/天数与迟补证明状态未完整实现。 | [M1](../hr-m1-2026-10-27/README.md)、[OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；一般文档鉴权不替代MC业务闭环 |
| LEV-007<br>W3:T11:R008 | 批准无薪假与工资扣款关联；同一假期不同时按缺勤和无薪假重复扣减。 | **已实现仍待特定验收**；入口 LEAVE,PAYROLL。来源工资按批准无薪假与缺勤并集去重，并冻结解释。 | 仅来源算薪路径；旧人工工资不自动拥有相同算法。 | [M3A](../hr-m3a-2026-10-28/README.md)；unpaid/absence来源及相交去重用例 |
| LEV-008<br>W3:T11:R009 | 员工能查申请历史、审批意见及当期余额快照；工资单上的假期余额口径与页面相符。 | **已实现仍待特定验收**；入口 LEAVE,ENTITLEMENT,PAYROLL。审批历史、当前假额与批准时工资leaveSnapshot均存在。 | 须解释当前与冻结时点；旧工资无快照时明确缺失，待全面UI验收。 | [M1](../hr-m1-2026-10-27/README.md)、[ENT](../hr-m2c3d-2026-10-28/README.md)、[LEAVESNAP](../../tests/hr-payroll-leave-snapshot.test.ts)；PL01–10已入账/未入账、phantom守卫；纠正旧报告误称无快照 |

## 报销（9项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| CLM-001<br>W3:T12:R002 | 分类保存每年、每月、每次额度及不限额标志；不限额、零额度和未配置三个状态不混淆。 | **未实现**；入口 CLAIMS。无报销额度分类实体；通用记录不能代替。 | 需年/月/次额度与无限、零、未配三态。 | [AUD](web-requirements-review.md)；无对应报销服务/页面 |
| CLM-002<br>W3:T12:R003 | 按入职等规则产生比例额度，并区分已报、待批占用和已支付；跨年度申请按归属日期计算。 | **未实现**；入口 CLAIMS。无报销资格及额度账本。 | 需比例计提、待批占用、已支付和跨年归属。 | [AUD](web-requirements-review.md)；leave假额不能冒充报销额度 |
| CLM-003<br>W3:T12:R004 | 两步申请可存草稿继续填写；种类、名称、单据号码日期、金额和附件按类型校验。 | **未实现**；入口 CLAIMS。无报销两步草稿表单。 | 需种类、名称、单据日期编号、金额和分类附件校验。 | [AUD](web-requirements-review.md)；无对应报销服务/页面 |
| CLM-004<br>W3:T12:R005 | 收据识别仅填建议值并提示需核对；无法OCR或多张附件时可手动填写，不自动提交或批准。 | **未实现**；入口 CLAIMS。IPA/PDF提取可用，但没有收据OCR建议流程。 | 需多附件识别、人工核对、手填及禁止自动批准。 | [AUD](web-requirements-review.md)；通用AI不等于报销OCR |
| CLM-005<br>W3:T12:R006 | 重复单据号、日期金额组合及相同附件提示核查；跨公司不泄露他人报销内容。 | **未实现**；入口 CLAIMS。无报销重复单据检查。 | 需号码/日期金额/附件摘要提示及公司隔离。 | [AUD](web-requirements-review.md)；通用文件哈希不等于报销重复核查 |
| CLM-006<br>W3:T12:R007 | 员工查看资格、近期和历史，审批人看到授权待办及数量；代申请与本人申请区分操作者。 | **未实现**；入口 CLAIMS。无报销本人资格/历史/代申请/审批待办。 | 需员工与经办角色、待办计数及最小权限。 | [AUD](web-requirements-review.md)；请假审批不自动覆盖报销 |
| CLM-007<br>W3:T12:R008 | 批准驳回撤销时更新预占及实用额度，并发多单超限要拦截；批准后编辑通过版本或调整单处理。 | **未实现**；入口 CLAIMS。无报销批准与额度状态机。 | 需并发超限守卫、驳回/撤销释放及批准后更正。 | [AUD](web-requirements-review.md)；现有工资原子性不能算报销已完成 |
| CLM-008<br>W3:T12:R009 | 报销选择随工资支付或单独付款，一笔不可两边重复发；工资与报销之间保留金额来源分配。 | **未实现**；入口 CLAIMS,PAYROLL。工资有来源体系，尚无报销来源采用。 | 需随薪/单付分配、防重复实付与追溯。 | [AUD](web-requirements-review.md)；PAY来源不含报销业务实体 |
| CLM-009<br>W3:T12:R010 | 里程报销保留单位、里程、单价与计算依据；外币收据保留原币和确认汇率，支付仍遵循公司SGD口径。 | **未实现**；入口 CLAIMS。无里程/外币收据计算模型。 | 需单位、里程、单价、原币与确认汇率。 | [AUD](web-requirements-review.md)；SGD工资不等于外币报销换算 |

## 工资与预支付款（25项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| PAY-001<br>W3:T13:R002 | 每笔预支有人员、金额、日期、用途、状态、经办和凭证；余额能展开查看每笔抵扣及退款。 | **已实现仍待特定验收**；入口 FINANCE。预支状态、经办凭证及抵扣/返款关联可追溯。 | 待客户实际凭证和余额操作验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；advance/payment既有测试与AL固定A保护 |
| PAY-002<br>W3:T13:R003 | 一笔预支可分配到多张工资，多笔预支也可抵扣同一工资；从任一端均可反查关联和金额。 | **已实现仍待特定验收**；入口 FINANCE。预支↔工资多对多分配及反查保留。 | 待新视觉候选从两端逐笔反查UI验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；allocation回归及原结算抵扣不可释放 |
| PAY-003<br>W3:T13:R004 | 草稿预占与正式抵扣分开，批准时原子转入；并发批准、撤销及重复请求不能超出可用本金。 | **已实现仍待特定验收**；入口 FINANCE。草稿预占与正式结算分开，批准/撤销原子守卫及幂等。 | 需客户并行业务运行验收；测试不代表任意数据库SLA。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；advance并发与AL05/AL06既有入口保护 |
| PAY-004<br>W3:T13:R005 | 预支申请、批准额度与实际付款分开；若需分次发放，只有有效实付额进入可抵扣本金。 | **已实现仍待特定验收**；入口 FINANCE。申请/批准与实付分开，仅实付进入本金且可分次支付。 | 待客户实际出款凭证核验；本地登记不是银行转账。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；advance disbursement及本金/超额测试 |
| PAY-005<br>W3:T13:R006 | 工资有基本工资、津贴、其他收入、扣减和预支抵扣明细，金额以整数分保存并统一显示S$。 | **已实现仍待特定验收**；入口 PAYROLL,FINANCE。工资收入、津贴、扣减与预支分行，整数分及SGD展示。 | 缺完整法定项目算法，不影响本项基础金额模型已存在。 | [M3A](../hr-m3a-2026-10-28/README.md)、[M3B1](../hr-m3b1-2026-10-28/README.md)；冻结行/金额及按日来源、舍入守卫 |
| PAY-006<br>W3:T13:R007 | 工资期间支持明确起止及月中月末或补发类型；同一来源不在多个正式批次重复结算。 | **部分**；入口 PAYROLL,ADJUST。明确起止窗口、独立postingMonth/payOn、防重复来源及费率差额。 | 未采用来源补发及多人多原单批次仍缺。 | [M3B1](../hr-m3b1-2026-10-28/README.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；WB窗口及单originalPayrollId更正 |
| PAY-007<br>W3:T13:R008 | 工资批次初始化前预览人员、未批准来源和排除原因；复制上一期不会复制实付或已完成抵扣。 | **未实现**；入口 PAYROLL。有单人来源预览，未有公司工资批次初始化。 | 需全名单排除原因、未批来源清单、复制规则且不复制现金。 | [AUD](web-requirements-review.md)；单人预览不能当多人初始化 |
| PAY-008<br>W3:T13:R009 | 批准考勤、无薪假及报销可按明确规则生成工资组成；保存来源版本和计算说明，无法自动算时允许有权人工调整。 | **部分**；入口 PAYROLL。已批工时、计量、无薪假/缺勤来源及人工计算行可冻结。 | 无报销来源；已采用数量改动补发尚不完整。 | [M3A](../hr-m3a-2026-10-28/README.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；source bridges与AS多种来源；报销无实体 |
| PAY-009<br>W3:T13:R010 | 工资项目采用稳定ID及版本，定义收入扣款、单位、计税与CPF工资类别；改名称不改变历史含义。 | **部分**；入口 PAYROLL。工资规则/行和费率有稳定标识、版本、收入扣款及单位。 | 计税、CPF OW/AW/TW等完整项目分类引擎未实现。 | [M3A](../hr-m3a-2026-10-28/README.md)、[QTY](../hr-m2c3b-2026-10-27/requirements-scope.md)；源政策版本，不等于法定工资项目目录 |
| PAY-010<br>W3:T13:R011 | 加薪补发保留生效日期、原工资标准、差额期间和原结算引用；重复重算不多产生补发。 | **部分**；入口 ADJUST。单原单按生效日改费率，保留原行与差额，重复目标不重补。 | 未采用来源补发、多原单/任意手工差额仍待M3B2b。 | [M3B2](../hr-m3b2-2026-10-28/backend-results.md)、[WEB](web/README.md)；AS来源、AL03/04与真实+100草稿→独立批准 |
| PAY-011<br>W3:T13:R012 | 工资批准与实际支付分开，已批准未付款、部分付款、全部付款可明确区分。 | **已实现仍待特定验收**；入口 PAYROLL,FINANCE。批准与现金分离，未付/部分/全付及更正后的有效余额可读。 | 含隐藏更正时只能显示不可用；待客户真实支付对账。 | [M3B2](../hr-m3b2-2026-10-28/backend-results.md)、[ROLE](backend/results.md)；AL01–04/07；RH07–10发布与隔离 |
| PAY-012<br>W3:T13:R013 | 一张工资可分次付款，付款可冲正并关联原记录；阻止超付，已付款工资不可直接作废。 | **已实现仍待特定验收**；入口 FINANCE,ADJUST。分次付款、真实冲正、防超付/重复和已付款作废守卫具备。 | 待真实付款凭证运营验收。 | [M3B2](../hr-m3b2-2026-10-28/backend-results.md)；AL01/02/04/05/14/16及银行相互保护 |
| PAY-013<br>W3:T13:R014 | 付款登记可按公司要求增加草稿与复核；现有登记即入账行为不能宣称已支持双人复核。 | **未实现**；入口 FINANCE。当前付款登记即入账，不能称双人复核。 | 需独立付款草稿、复核状态/权限及再确认原子入账。 | [AUD](web-requirements-review.md)；payment-commands状态边界 |
| PAY-014<br>W3:T13:R015 | 锁定及解锁工资需权限和原因；批准后重算生成更正版本，已付历史及银行文件快照保持不变。 | **部分**；入口 PAYROLL,ADJUST。批准来源锁与有理由作废/费率更正，原单/银行文件不变。 | 公司级封账/解封及任意已批来源重算版本尚缺。 | [M3B1](../hr-m3b1-2026-10-28/README.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；source保护、immutable银行工件；非公司封账 |
| PAY-015<br>W3:T13:R016 | 生成符合MOM要求的工资条，包含工资及加班期间、单价工时、各项收入扣减、实付日期及净薪。 | **部分**；入口 PAYROLL。现代明细可读周期、数量、单价、收入扣减及当前结算。 | 未完成完整MOM项目法定验证和现代可打印PDF工资条。 | [M3A](../hr-m3a-2026-10-28/README.md)、[M3B1](../hr-m3b1-2026-10-28/README.md)、[AUD](web-requirements-review.md)；源明细不是法定工资条认证 |
| PAY-016<br>W3:T13:R017 | 生成、发布到员工、撤回、打印PDF和邮件投递分别有状态；员工只看已发布且获授权的版本。 | **部分**；入口 PAYROLL,ADJUST。生成、批准、独立发布/撤回、员工精确版本/已阅具备。 | 现代PDF、邮件投递及独立交付状态缺失；旧HTML不支持新窗口。 | [WEB](web/README.md)、[M3B1](../hr-m3b1-2026-10-28/README.md)；真实发布→已阅→撤回隐藏→再发布；非打印/邮件验收 |
| PAY-017<br>W3:T13:R018 | 工资条显示预支分期标记和来源、假期余额及脱敏账号；分享或下载链接有权限和过期限制。 | **部分**；入口 PAYROLL,FINANCE。预支来源及批准时假额快照已存在，银行账号有脱敏读取。 | 工资条分期标记、完整脱敏账户组合及过期分享/下载仍未齐。 | [LEAVESNAP](../../tests/hr-payroll-leave-snapshot.test.ts)、[BANK](../../tests/hr-bank-export.test.ts)、[AUD](web-requirements-review.md)；PL01–10；纠正旧报告的假额快照缺失判断 |
| PAY-018<br>W3:T13:R019 | 工资工作台可比较本期上期人数、工资项目及净额；零基数不显示无意义增长率，金额可下钻来源。 | **未实现**；入口 REPORT。现有概览只是基础计数/金额。 | 缺本期上期人数、项目、净额比较与零基数规则及下钻报表。 | [AUD](web-requirements-review.md)；overview不等于薪资分析工作台 |
| PAY-019<br>W3:T13:R020 | CPF按当期SC或PR身份及适用规则计算，保留OW AW TW基数和舍入；外籍非PR不照抄截图CPF扣款。 | **未实现**；入口 STATUTORY。无CPF自动工资计算引擎。 | 需SC/PR身份生效、OW/AW/TW、当期规则和舍入审计。 | [AUD](web-requirements-review.md)；明确费率政策不能冒充法定引擎 |
| PAY-020<br>W3:T13:R021 | SDL按适用范围包含外国员工，保留单人计算及公司汇总舍入；不能沿用原需求只限本地人的描述。 | **未实现**；入口 STATUTORY。无SDL单人计算/公司汇总引擎。 | 需适用范围、上下限、舍入和来源版本；不照抄旧本地人限定。 | [AUD](web-requirements-review.md)；未调用外部法规推定实现 |
| PAY-021<br>W3:T13:R022 | FWL及其他法定雇主成本与员工扣款分账；不能用任意工资项目把禁止转嫁的费用扣给工人。 | **未实现**；入口 STATUTORY。可存Levy资料，不具备完整雇主法定成本分账。 | 需FWL等与员工扣款严格分离和禁止转嫁守卫。 | [AUD](web-requirements-review.md)；资料金额不是法定成本账本 |
| PAY-022<br>W3:T13:R023 | 宿舍及其他扣款记录依据、适用限制、同意和必要通知；不能简单用所有扣款不超过50%代替完整规则。 | **未实现**；入口 STATUTORY,PERSON。有普通住宿/扣款资料，缺合规扣款业务模型。 | 需依据、同意、通知及类别限制，不能只用统一50%上限。 | [AUD](web-requirements-review.md)；通用扣款行不能证明法律规则实现 |
| PAY-023<br>W3:T13:R024 | 多次发薪及两账户现金支票分配有规则、生效期和舍入处理；所有分配之和等于该次应付，余额不漏发或超发。 | **部分**；入口 FINANCE,BANK。可多次付款，单工资余额和银行预留受保护。 | 两银行+现金/支票比例分配、生效规则和分配舍入未实现。 | [M3B2](../hr-m3b2-2026-10-28/backend-results.md)、[BANK](../../tests/hr-bank-export.test.ts)；分次现金/银行互斥不等于多渠道分配计划 |
| PAY-024<br>W3:T13:R025 | 工资Excel导入先映射预览及逐行报错，确认后写入；相同批次重复导入不重复工资或覆盖已锁定记录。 | **未实现**；入口 PAYROLL。无工资Excel映射/试导/批次导入入口。 | 需逐行错误、原文件/批次ID、防重复与锁定保护。 | [AUD](web-requirements-review.md)；现有创建命令非导入模块 |
| PAY-025<br>W3:T13:R026 | 工资计算可展开输入、费率、规则版本、来源和人工调整理由；当前金额快照不等于已有完整法定算薪引擎。 | **已实现仍待特定验收**；入口 PAYROLL,ADJUST。冻结输入、费率、分段、来源版本、人工理由及更正结果可展开。 | 依支持来源计算，不是完整法定算薪；待客户源数据验收。 | [M3A](../hr-m3a-2026-10-28/README.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)、[WEB](web/README.md)；AS来源/容量和真实分页、原单/目标预览 |

## 成本与报表（6项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| COST-001<br>W3:T14:R002 | 按项目、工作组、工作、人员和日期汇总正常及各档加班小时，支持逐层展开与小计。 | **未实现**；入口 REPORT。有工时和站点基础列表，无完整成本层级报表。 | 需项目→Job Group→Job→人员正常/各档OT与小计。 | [AUD](web-requirements-review.md)；Word及S17–19逐字段核对 |
| COST-002<br>W3:T14:R003 | 同一人跨工地工时计入实际工作段所在项目；按历史生效费率计价，不依当前工地回填。 | **部分**；入口 REPORT,TIME,PAYROLL。工作段按实际工地保存，工资历史费率有来源。 | 缺把二者按项目实际日汇总的成本投影与报表。 | [M3A](../hr-m3a-2026-10-28/README.md)、[AUD](web-requirements-review.md)；来源具备不代表成本报表已交付 |
| COST-003<br>W3:T14:R004 | 正常及加班小时乘对应单价可追溯，每人工作组项目小计与公司合计一致；明确小数小时和时分的换算。 | **部分**；入口 REPORT,PAYROLL。支持工时×明确费率的工资明细及精确换算。 | 缺工作组/项目/公司逐级一致小计和完整成本展现。 | [M3A](../hr-m3a-2026-10-28/README.md)、[AUD](web-requirements-review.md)；金额引擎局部与报表要求分开 |
| COST-004<br>W3:T14:R005 | 工资成本、雇主法定成本、其他分摊和客户收费分别保存；不能用客户收费单价改掉员工工资。 | **未实现**；入口 REPORT,STATUTORY。没有工资/雇主成本/分摊/客户收费四套成本域。 | 需独立费率和分配账本，客户价格不得改员工工资。 | [AUD](web-requirements-review.md)；当前字段不足以承载成本域 |
| COST-005<br>W3:T14:R006 | 长报表支持期间、人员、工地筛选，导出带生成时间、口径、版本和连续页码，跨页不遗漏小计。 | **未实现**；入口 REPORT。无专用连续分页成本报表/导出。 | 需日期人员工地筛选、口径版本、生成时间和跨页小计。 | [AUD](web-requirements-review.md)；列表分页不能算成本报告完成 |
| COST-006<br>W3:T14:R007 | 批准数据和未批准估算可分开查询；工资冲正后用调整链反映成本变化，不把旧报表改成无法复核的结果。 | **部分**；入口 REPORT,ADJUST。工资版本、冲正与更正链保存历史。 | 缺批准/估算分开查询的成本投影及历史报告版本。 | [M3B2](../hr-m3b2-2026-10-28/backend-results.md)、[AUD](web-requirements-review.md)；资金历史不等于成本报表历史 |

## 文件与提醒（9项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| DOC-001<br>W3:T15:R002 | 雇主版工人版IPA、护照、WP正反面、合同、保险、证书及MC等按人员和业务关联保存私有原件。 | **部分**；入口 DOCUMENT。人员/申请私有原件、类型和业务关联可存。 | MC专门关联/校验未全；WP正反等类型的完整UI逐类验收待补。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[RESTORE](backend/restore/README.md)；documents权限测试；恢复仅4个考勤附件实际GET |
| DOC-002<br>W3:T15:R003 | 任一阶段可补传新版本并查看旧版和提取来源；替换扫描件不删除原审计和已核对值的依据。 | **已实现仍待特定验收**；入口 DOCUMENT,ONB。supersedes版本链及来源原件保留，提取建议需核对。 | 待客户多阶段替换/旧原件查看的完整用户验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；hr-documents/onboarding-files版本与权限测试 |
| DOC-003<br>W3:T15:R004 | 准证签发后以有效WP到期提醒为主，历史IPA签发截止不再作为未完成任务重复催办。 | **已实现仍待特定验收**；入口 DOCUMENT。签发WP后的有效截止替代旧IPA催办，其他新申请独立。 | 待客户续签多申请实际业务验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；hr-deadlines最新WP/旧IPA用例 |
| DOC-004<br>W3:T15:R005 | 到期列表支持类型、紧急程度、负责人与分页，成百条也能搜索；同一事项不反复生成未区分的重复提醒。 | **部分**；入口 DOCUMENT。提醒分类、紧急度、分页、去重及来源跳转存在。 | 负责人组合筛选、全部百条列表规模仍待完善。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；deadline/notifications既有测试；无全规模UI签收 |
| DOC-005<br>W3:T15:R006 | 公司可设提醒窗口，隐藏或稍后提醒需理由及恢复时间；已过期项目不因误点而永久消失。 | **部分**；入口 DOCUMENT,NOTIFY。通知规则窗口与个人偏好可配。 | 缺业务事项带理由的稍后提醒/恢复期限闭环。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[AUD](web-requirements-review.md)；规则偏好不是事项snooze状态 |
| DOC-006<br>W3:T15:R007 | 个人时间线能筛选工资、预支、申请、续签、证件、工时和变更，点击事件回到有权访问的关联明细。 | **已实现仍待特定验收**；入口 TIMELINE。人员事件分类和关联原记录权限跳转存在。 | 待全事件组合及新模块时间线覆盖确认。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；timeline授权解析；不自动推定每个新增模块均已接入 |
| DOC-007<br>W3:T15:R008 | 变更日志保存操作者、公司、对象、时间、前后值、原因和关联请求；敏感信息按角色过滤。 | **已实现仍待特定验收**；入口 ROLE,TIMELINE。追加审计保存操作者、公司、对象、版本/前后及原因。 | 待客户审计导出/保留策略；敏感字段仍按角色裁剪。 | [ROLE](backend/results.md)、[OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；RH拒绝/成功读写及既有audit权限 |
| DOC-008<br>W3:T15:R009 | 员工自身资料更新可提交审核；批准前当前资料不被替换，银行卡或人脸改动有更严格核验。 | **部分**；入口 PERSON,FACE,BANK。人脸更换需HR审核，银行账户有版本和权限。 | 员工通用资料/银行卡自助提交再审批未实现。 | [FACE](face/README.md)、[BANK](../../tests/hr-bank-export.test.ts)、[AUD](web-requirements-review.md)；HR直接保存账户不是员工变更申请 |
| DOC-009<br>W3:T15:R010 | 护照保险保证金PCP证书合同与适用体检各有日期和提醒，结束或作废版本不继续误报。 | **部分**；入口 DOCUMENT,PERSON。护照、IPA/WP和指定资料记录日期进入到期来源。 | 文档expiresOn单独不触发提醒；6ME专用与资料作废过滤不足。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[AUD](web-requirements-review.md)；collectDeadlines实际来源及旧WEB-018边界 |

## 银行批量工资（31项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| BNK-001<br>W3:T16:R002 | 公司配置付款银行、SG渠道、产品、格式版本与付款账户；不能只选银行名称后套一个通用CSV。 | **部分**；入口 BANK。公司银行、渠道、格式版本、批准依据及加密付款账户已可配置。 | 七行默认仍待银行确认；不是选银行即有当前可上传模板。 | [BANK](../../tests/hr-bank-export.test.ts)；profile和serializer契约；未做银行认可验收 |
| BNK-002<br>W3:T16:R003 | 收款银行账号及必要分行代码保持字符串和前导零，修改带生效日期及复核，历史批次保留原值。 | **部分**；入口 BANK。账户字符串/前导零、加密、版本、脱敏和冻结快照具备。 | 独立生效日期/双人账户变更复核未完整实现。 | [BANK](../../tests/hr-bank-export.test.ts)；profiles/beneficiaries versioned encrypted测试 |
| BNK-003<br>W3:T16:R004 | 付款批次只选择已批准可付款工资，显示应付、已付、其他活动批次预留和本次付款，不能重复占用。 | **已实现仍待特定验收**；入口 BANK,ADJUST。只选已批SGD有效应付，显示已付/预留，创建时冻结实际余额。 | 待真实银行业务验收；更正损坏关联失败关闭。 | [BANK](../../tests/hr-bank-export.test.ts)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；only approved/freezing/concurrent测试及AL08/09/12、AR01 |
| BNK-004<br>W3:T16:R005 | 按个人公司工地组分类筛选并跨页选择；冻结时保存选中ID集合，不让后续筛选变化增加收款人。 | **部分**；入口 BANK。跨页选中固定工资ID，创建上限50项并冻结。 | 当前客户端列表分页；人员/工地/类别组合筛选及大规模服务分页不全。 | [BANK](../../tests/hr-bank-export.test.ts)、[AUD](web-requirements-review.md)；batch-creator selected ID保留；不虚构筛选控件 |
| BNK-005<br>W3:T16:R006 | 文件生成前检查公司账户、收款人、银行代码、用途、日期、币种、金额、单笔限额及银行允许字符。 | **部分**；入口 BANK。模板和快照校验账户、BIC、SGD、金额、日期、字符/字节限制。 | 具体银行限额/用途/订阅格式须取得规范逐一配置验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)、[BANK](../../tests/hr-bank-export.test.ts)；generic/UOB/Maybank边界测试非银行认证 |
| BNK-006<br>W3:T16:R007 | 内部复核Excel与银行上传文件使用不同入口和标记；未验证格式不能下载带银行可上传承诺的文件。 | **部分**；入口 BANK。导出有格式/风险标记与启用门槛，未确认不冒称当前认证。 | 缺独立内部复核Excel/无银行配置清单完整入口。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)、[AUD](web-requirements-review.md)；格式门槛不是内部复核报表 |
| BNK-007<br>W3:T16:R008 | 每种格式验证字段顺序或固定位置、长度、必填、枚举、编码、字节、分隔、换行、头尾和控制合计。 | **部分**；入口 BANK。声明式CSV/定宽、字节、编码、头尾与合计及两个历史子集已实现。 | 没有各家现行格式全覆盖；企业配置正确还需银行校验回执。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；golden bytes/位置/长度/控制合计自动化 |
| BNK-008<br>W3:T16:R009 | 金额按银行规范输出十进制或隐含小数，不含S$、千位分隔和公式；0.01及最大金额边界通过。 | **已实现仍待特定验收**；入口 BANK。整数分转隐含小数/十进制，不带币符/千分位/公式，边界校验。 | 仍须按实际银行模板选定输出格式。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；0.01、溢出、正整数及纯金额测试 |
| BNK-009<br>W3:T16:R010 | 长姓名、中文、逗号引号、换行及不允许字符明确报错或按已确认规则转换；原文和实际导出值可复核。 | **已实现仍待特定验收**；入口 BANK。Unicode/控制字符/CSV公式/超字节拒绝，不静默截断转写。 | 银行实际允许字符需客户确认；原文与冻结工件对照待现场验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；长名、编码/字符边界及无静默修复 |
| BNK-010<br>W3:T16:R011 | 值日、预计到账日、工作日和银行截止时间分开；已过时或公共假期不被静默改成另一天。 | **部分**；入口 BANK。显式付款日、配置工作日/假期限制，非法日拒绝不改写。 | 未完整区分值日/预计到账/实时截止时间和各银行日历。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；日期限制与UOB历史规则；非当前银行cut-off认证 |
| BNK-011<br>W3:T16:R012 | 同批次重复下载返回同一内容和摘要；修改金额日期人员需作废旧草稿并创建有版本的新文件。 | **已实现仍待特定验收**；入口 BANK,ADJUST。固定字节/摘要重下载，修改另建批次，工资更正不重写文件。 | 待真实网银下载/保存流程验收。 | [BANK](../../tests/hr-bank-export.test.ts)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；concurrent exports、frozen accounts、AL09原工件不变 |
| BNK-012<br>W3:T16:R013 | 冻结明细含工资及账号版本、模板版本、总笔数总金额、文件摘要和操作者；下载审计独立记录。 | **已实现仍待特定验收**；入口 BANK。冻结工资/账户/模板及总额笔数，工件摘要和下载审计具备。 | 待客户审核记录/保留策略及实际文件交接。 | [BANK](../../tests/hr-bank-export.test.ts)；artifact冻结和撤权中途下载拒绝 |
| BNK-013<br>W3:T16:R014 | 银行上传、待授权、已授权、处理中和逐笔成功失败可分别记录，导出或上传均不能直接生成实付。 | **部分**；入口 BANK。prepared/exported/submitted与逐项posted/released分开，提交不入现金。 | 缺网银待授权/已授权/处理中/失败等完整状态及在线同步。 | [BANK](../../tests/hr-bank-export.test.ts)；submitted is not payment/partial reconciliation |
| BNK-014<br>W3:T16:R015 | 银行结果导入校验银行批号、逐笔引用、金额币种账号与付款批次，重复回执不能重复核销。 | **部分**；入口 BANK。人工凭银行引用和证据逐项对账，幂等不重复入账。 | 没有银行回执文件解析、批号/账号/币种自动逐项匹配导入。 | [BANK](../../tests/hr-bank-export.test.ts)；reconcileItem幂等；不是结果文件导入 |
| BNK-015<br>W3:T16:R016 | 部分成功只将成功明细关联正式付款；失败重试创建关联新指令，处理中或结果未知先对账不盲目重发。 | **部分**；入口 BANK。仅已对账项入实付，未付预留保留，可重开错误对账。 | 缺银行失败明细状态及关联重试指令自动流程。 | [BANK](../../tests/hr-bank-export.test.ts)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；partial reconciliation/AL11–13；不盲目释放未知结果 |
| BNK-016<br>W3:T16:R017 | 取消文件、网银撤回、银行止付及实付冲正分开处理；本地取消不宣称已阻止银行出款。 | **部分**；入口 BANK。本地取消需未提交或银行取消证据，实付冲正/重开独立。 | 不会替用户执行网银撤回/止付；真实状态还需银行确认。 | [BANK](../../tests/hr-bank-export.test.ts)；exported cancellation和reopen守卫 |
| BNK-017<br>W3:T16:R018 | 导出、复核、下载和回执权限独立；工头和普通员工不能访问公司工资文件或他人完整账号。 | **部分**；入口 BANK,ROLE。建批/导出/下载/提交/对账有分立权限键，工头员工无文件权限。 | 没有独立银行文件双人复核状态；固定角色未提供任意分权配置。 | [BANK](../../tests/hr-bank-export.test.ts)、[ROLE](backend/results.md)；explicit authority/下载撤权测试；RH角色边界 |
| BNK-018<br>W3:T16:R019 | 批量付款冻结及预留并发安全，同一工资在人工付款和银行批次之间不得超付；冲正只释放实际可释放余额。 | **已实现仍待特定验收**；入口 BANK,ADJUST。批次预留与手工付款/更正共用原子金额约束，冲正保护真实余额。 | 仅受测SQLite/本地D1；云端SLA及真实对账待验收。 | [BANK](../../tests/hr-bank-export.test.ts)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；concurrent batch/payment、AL08/09/11–14/16 |
| BNK-019<br>W3:T16:R020 | 银行提供非执行测试模式时使用测试模式并留截图或校验回执；没有安全测试方式时止于离线校验，不发起真实付款。 | **外部条件**；入口 BANK。目前仅离线序列化与本地业务验收，无真实转账。 | 需客户银行提供非执行测试环境/校验回执；没有则保持离线。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；未取得任何银行安全测试认可 |
| BNK-020<br>W3:T16:R021 | 单个适配器异常不影响工资审核或人工付款，未配置银行时可导出明确标为内部核对的付款清单。 | **部分**；入口 BANK,FINANCE。serializer失败不提交金额，人工付款链独立。 | 无银行配置下独立内部核对付款清单仍缺。 | [BANK](../../tests/hr-bank-export.test.ts)、[AUD](web-requirements-review.md)；render失败回滚不等于内部清单交付 |
| BNK-021<br>W3:T16:R022 | DBS 和 POSB单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。DBS/POSB在七行目录，未含已认可现行默认布局。 | 需客户IDEAL UFF/产品版本、原模板及安全样例验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；readiness=requires_bank_confirmation |
| BNK-022<br>W3:T16:R023 | OCBC单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。OCBC在目录，仅能用确认后的声明式profile。 | 需Velocity订阅渠道当前规范、模板及回执。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；无已认证OCBC默认适配 |
| BNK-023<br>W3:T16:R024 | UOB单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。有显式确认门槛的UOB v3.04 GIRO历史子集。 | 须确认当前渠道接受旧布局和1055字节padding；不含FAST/advice。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；UOB golden位置/hash通过非Infinity认可 |
| BNK-024<br>W3:T16:R025 | Standard Chartered 渣打单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。SCB在目录，未含当前SG工资默认格式。 | 需Straight2Bank当前映射、截止及结果规范和安全验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；requires_bank_confirmation，未取得回执 |
| BNK-025<br>W3:T16:R026 | HSBC 汇丰单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。HSBC在目录，声明式profile不代表客户已开通。 | 需SG Message Implementation Guide及客户格式验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；无已认证HSBCnet工资模板 |
| BNK-026<br>W3:T16:R027 | Maybank单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。有Maybank 2018标准APS+ ASCII历史子集及门槛。 | 需当前渠道、ASCII/CRLF/字段确认；不含增强APS+/2E。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；历史子集字节通过非当前银行认可 |
| BNK-027<br>W3:T16:R028 | CIMB单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。CIMB在目录，未具备已验证当前客户模板。 | 需SG BizChannel规格及结果格式、安全验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)；requires_bank_confirmation |
| BNK-028<br>W3:T16:R029 | Citibank 花旗单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。Citi尚未在当前七行可配置目录。 | 除取得SG客户规范外还需实现/注册适配器并安全验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)、[AUD](web-requirements-review.md)；当前目录不包含Citi；外部条件不掩盖开发缺项 |
| BNK-029<br>W3:T16:R030 | Bank of China 中国银行单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。中国银行尚未在当前七行可配置目录。 | 需SG客户原始模板、实现/注册、字段验证与安全验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)、[AUD](web-requirements-review.md)；当前目录不包含BOC |
| BNK-030<br>W3:T16:R031 | ICBC 工商银行单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。工商银行尚未在当前七行可配置目录。 | 需客户工资Excel规范、实现/注册和安全验收。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)、[AUD](web-requirements-review.md)；当前目录不包含ICBC |
| BNK-031<br>W3:T16:R032 | HL Bank单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。 | **外部条件**；入口 BANK。HL Bank尚未在当前七行可配置目录。 | 需实际上传模板、实现/注册及安全验收；手册不等于布局。 | [FORMAT](../../src/modules/hr/bank-export/formats/README.md)、[AUD](web-requirements-review.md)；当前目录不包含HL Bank |

## 集成与AI（11项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| INT-001<br>W3:T17:R002 | CPF申报与工资银行转账独立，记录雇主编号、申报期间、文件版本、提交授权、受理回执及实际缴款结果。 | **未实现**；入口 INTEGRATION,STATUTORY。公司可存CPF编号，但没有申报文件/状态链。 | 需独立期间、授权、受理回执与实际缴款；不能当工资转账。 | [AUD](web-requirements-review.md)；integrations接口未开通此能力 |
| INT-002<br>W3:T17:R003 | 先确认截图为哪项MOM服务；OED字段验证和提交记录不冒充IPA或WP Online申请步骤。 | **未实现**；入口 INTEGRATION。截图服务归属已研究，没有OED提交实现。 | 需确认实际MOM服务及字段、回执；不能混作WP Online。 | [AUD](web-requirements-review.md)；S16/S24原图对照和planned接口 |
| INT-003<br>W3:T17:R004 | WP Online浏览器插件仅预留协议；未来按用户授权填表和回传申请回执，不宣称已获得MOM接口权限。 | **已实现仍待特定验收**；入口 INTEGRATION。浏览器插件协议明确planned/disabled，POST拒绝未开通摄取。 | 本项仅承诺预留；未来真实WP Online操作仍需独立开发/授权。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；integrations GET说明与POST501测试 |
| INT-004<br>W3:T17:R005 | 会计、IRAS或Aspire等集成分别说明凭证映射、资质、环境和失败补偿，不因菜单存在就标已完成。 | **未实现**；入口 INTEGRATION。未有会计、IRAS或Aspire已交付连接。 | 需分别定义凭证映射、资质、环境和失败补偿。 | [AUD](web-requirements-review.md)；菜单/接口占位不是接入 |
| INT-005<br>W3:T17:R006 | AI查询提醒、绑定进度、发送历史及其他获授权记录无需额外确认，仍执行服务端角色及公司范围检查。 | **已实现仍待特定验收**；入口 AGENT,NOTIFY。授权只读查询不再额外确认，服务重验公司角色。 | 仅既有工具范围；新模块未自动全部接入AI。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；agent matrix只读与通知查询测试 |
| INT-006<br>W3:T17:R007 | AI修改、绑定、发消息及其他写操作先形成具体提案；未确认、文字声称已确认或篡改提案均不能执行。 | **已实现仍待特定验收**；入口 AGENT,NOTIFY。写操作形成不可变提案，必须显式确认，文本声称确认无效。 | 待真实模型/渠道运行验收；不扩展成任意代码执行。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；agent提案篡改/确认权限/写入测试 |
| INT-007<br>W3:T17:R008 | 取消或过期提案不能重放；确认时重新校验权限与版本，绑定变更影响和发送对象内容明确可审阅。 | **已实现仍待特定验收**；入口 AGENT,NOTIFY。取消/过期拒绝重放，确认时重验版本、权限、目标与内容。 | 待实际用户绑定/发信运营验收；本轮不发真实消息。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；proposal lifecycle、版本和撤权测试 |
| INT-008<br>W3:T17:R009 | AI表单可在聊天中完成有类型输入和预览；字段校验及提交权限与手工页面一致，附件内容不能成为系统命令。 | **部分**；入口 AGENT。已有action可在聊天中类型化填写、预览、校验并隔离附件指令。 | 新请假/排班/工资全部动作并未覆盖，不能代替所有后台表单。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)、[AUD](web-requirements-review.md)；agent action目录/表单范围 |
| INT-009<br>W3:T17:R010 | PDF附件提取后保留原件和来源，提交资料变更前逐项确认；API密钥仅服务端保存，不出现在页面或导出资料。 | **已实现仍待特定验收**；入口 AGENT,DOCUMENT。原件与提取来源保留，确认再修改，密钥服务端保存与脱敏。 | 真实扫描质量、模型服务和生产密钥运维另验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；PDF边界/文件鉴权/密钥DTO测试 |
| INT-010<br>W3:T17:R011 | 邮件和WhatsApp没开通时站内通知继续可用；未配置渠道显示待开通或不可发送，不把模拟记录当作真实送达。 | **已实现仍待特定验收**；入口 NOTIFY。未配置外发时站内通知可用，外部渠道明确不可发送。 | 未完成客户邮件/WhatsApp真实送达验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；notifications/mobile-inbox未配置与状态测试 |
| INT-011<br>W3:T17:R012 | WhatsApp从零开通及员工绑定有分步引导、状态与失败重试，确认授权后才修改或发送；本轮不发真实消息。 | **部分**；入口 NOTIFY,AGENT。渠道状态、绑定向导、确认提案和失败处理代码存在。 | 客户WhatsApp正式开通、模板审批/配额和现场送达未验收。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；notification引导/绑定测试；本轮无真实外发 |

## 交互与规模（8项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| UX-001<br>W3:T18:R002 | 500人及更多记录用搜索与分页选择，保留姓名编号及工地消歧，不要求在普通长下拉框中翻找。 | **部分**；入口 VISUAL,PERSON。多个专用模块已有服务端搜索分页和固定名单选择。 | 旧workspace/银行候选仍有全列表；所有500人选择场景未整体验收。 | [BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)、[PLAN](../hr-m2c3c-2026-10-27/requirements-scope.md)、[AUD](web-requirements-review.md)；C1的106/1000名单与C3C26跨页；不代表全页面 |
| UX-002<br>W3:T18:R003 | 用5000人员和至少10万条工时压测查询与筛选，服务端分页和索引生效，手机不一次下载整公司敏感列表。 | **部分**；入口 VISUAL。有专模块容量测试/索引与员工最小范围读取。 | 尚无全产品5000人员+10万工时查询/过滤压力验收和SLA。 | [BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)、[PLAN](../hr-m2c3c-2026-10-27/requirements-scope.md)、[M3B2](../hr-m3b2-2026-10-28/backend-results.md)；明确局部容量样本，不等于原规模场景 |
| UX-003<br>W3:T18:R004 | 工资区按结算、预支、付款及报表分栏，团队工地区用二级菜单；关键操作不被同页大量卡片埋没。 | **部分**；入口 VISUAL,PAYROLL。工资/预支/付款和团队二级菜单、独立专业工作台已具备。 | 业务报表仍缺；全部关键入口可用性需实际用户验收。 | [VISUAL](independent-review.md)、[WEB](web/README.md)；本轮导航9路由保持与旧C3真实入口 |
| UX-004<br>W3:T18:R005 | 320到430像素宽手机检验菜单表单聊天抽屉和表格，页面无整体横溢；必要宽表只在自身区域横向查看。 | **部分**；入口 VISUAL。响应布局及手机原生组件存在，主管导航已修复换行。 | 320–430全宽度/字体/聊天抽屉全矩阵本审计未执行。 | [VISUAL](independent-review.md)；两次生产只读评审，不冒称新候选截图全部通过 |
| UX-005<br>W3:T18:R006 | 日期时间使用手机可操作控件、大点击区和可输入替代，少量选项直显，不滥用多次点击的下拉框。 | **部分**；入口 VISUAL。原生日期/时间及按钮选择、可输入表单具备。 | 每个后台表单在手机上的可替代输入/点击区仍待逐项验收。 | [VISUAL](independent-review.md)、[M1](../hr-m1-2026-10-27/README.md)；M1日期/半天实操只覆盖该链 |
| UX-006<br>W3:T18:R007 | 中英菜单验证错误空状态和AI提案无漏译；新加坡时区统一，界面金额使用S$，文件按银行规范输出纯金额。 | **部分**；入口 VISUAL,BANK。中英、公司时区与S$显示，银行纯数输出约束存在。 | 所有菜单/错误/空态/AI提案无漏译仍需整体验收。 | [VISUAL](independent-review.md)、[FORMAT](../../src/modules/hr/bank-export/formats/README.md)；视觉源审查及格式测试，非全页翻译签收 |
| UX-007<br>W3:T18:R008 | 筛选和翻页保留上下文，空数据、加载、失败和部分结果明确；重复点击不重复提交财务或考勤。 | **部分**；入口 VISUAL,BATCH,ADJUST。专业模块保留筛选分页，空态/错误、单元部分结果和原信封恢复。 | 旧页与全模块上下文恢复需逐页验收，不能由单链恢复泛化。 | [BATCH](../hr-m2c1-2026-10-27/requirements-scope.md)、[WEB](web/README.md)；C1中断恢复与工资更正分页/已阅恢复 |
| UX-008<br>W3:T18:R009 | 跨人员档案从AI跳转携带正确身份与公司上下文；有权者可打开，无权者不泄露档案是否存在。 | **已实现仍待特定验收**；入口 AGENT,ROLE。AI来源跳转解析绑定正确公司/人员并由服务端授权。 | 待客户真实多公司导航场景；不能仅凭链接拥有读取权限。 | [OLD](../qa-2026-10-26/TEST-EVIDENCE.md)；agent授权来源解析及旧Web跨人跳转 |

## 迁移、培训与上线（4项）

| ID / 原位置 | 原要求（逐字保留） | 当前状态、入口和已具备条件 | 具体缺口或仍需验收 | 对应证据 |
| --- | --- | --- | --- | --- |
| OPS-001<br>W3:T19:R002 | 实施前确认公司工地人员、旧工时和余额的迁移模板，试导后对笔数金额附件抽样核对并留签收。 | **未实现**；入口 OPS。有数据库迁移工程，未交付客户旧业务资料导入签收。 | 需人员/工地/工时/期初余额模板、试导、金额附件抽查和签收。 | [AUD](web-requirements-review.md)、[RESTORE](backend/restore/README.md)；数据库恢复不等于客户业务迁移 |
| OPS-002<br>W3:T19:R003 | HR财务工头和员工分角色培训，覆盖无手机、漏卡、拒识、工资抵扣和银行拒单等例外。 | **外部条件**；入口 OPS。已有分角色功能和测试用合成账号。 | 需客户HR/财务/工头/员工培训及无手机/漏卡/拒识/银行拒单演练签收。 | [ROLE](backend/results.md)；六角色测试不是客户培训记录 |
| OPS-003<br>W3:T19:R004 | 上线前备份迁移演练、权限校验、运维监控、支持联系人和数据恢复责任明确，培训与交接记录可查。 | **部分**；入口 OPS,ROLE。本机在线备份→新库恢复、引用文件复制和只读回验完成。 | 生产D1/R2/Windows ACL灾备、监控告警、联系人和恢复责任未正式验收。 | [RESTORE](backend/restore/README.md)、[ROLE](backend/results.md)；137表/506对象/13303行、5文件、10只读HTTP；有明确未覆盖 |
| OPS-004<br>W3:T19:R005 | 奖励或补助商业说明单独维护并定期核对，不能承诺仅满足旧PSG门槛即可获得当前补助。 | **外部条件**；入口 OPS。未承诺旧PSG条件即可获补助。 | 需独立商业说明与当期官方条件定期核对；本次需求审计不重新申请/咨询。 | [AUD](web-requirements-review.md)；不以旧截图/门槛作当前补助承诺 |

## 下一批优先补齐

1. 人员固定字段与组织模型：中文名/地址/紧急联系人、雇佣类型/转正/主管、工作组/工作；同时定义迁移模板。
2. 后台工资比较与成本报表：先定义项目→工作组→工作→人员和工资/雇主成本/客户收费的分账，再做筛选、小计、版本和导出。
3. 请假剩余业务：住院假与MC证明闭环、日历组合筛选；任意代理/加签/转交属于流程扩展，不应宣传已有。
4. 工资后续闭环：公司批次初始化、未采用来源补发/数量变化更正、封账解封、Excel导入、现代PDF/邮件和付款复核。
5. 独立报销模块：分类额度→草稿/凭证→审批/额度账→随薪或单付防重；不要借用通用记录冒充完成。
6. 账号邀请/激活、住宿/6ME、法定引擎与银行/官方集成，分别按真实业务和外部条件验收。

完整ID集合与原文一致性由生成脚本断言检查：181个唯一ID、原顺序、原要求和原位置均保留。状态计数仅供索引，不转换为交付完成百分比。
