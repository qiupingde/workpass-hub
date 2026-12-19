# 32 张竞品原图与当前产品逐图复核

2026-10-29 逐张打开原始像素；S01、S02、S03、S04、S12、S16 和 S22 已按后续新增局部证据更新，其余条目仍是当时记录，应结合检查点矩阵查看最新状态。结论分为“部分”“缺口”“待验证”“不适用”，其中部分只意味着所写子功能有证据；未进行完整浏览器、Android 或外部服务复验。截图仅证明画面可见，不证明竞品内部规则。

工作区正在并行开发；引用的代码可能继续变化。代码静态证据不能代替对应角色端到端验收。

<a id="s01"></a>

## [S01](../../materials/competitor-screenshots/微信图片_20261026102352_27_2.png) · 部分

**图中可见：**公司选择、假期余额与月历。

**当前对应与限制：**网页有公司、余额及月历；安卓代码已有月份和日期选择、状态筛选及按权限显示的记录。安卓已接入类别和授权团队筛选；API 26 隔离联调实际点击筛选，并核对团队有效日期、租户切换状态与员工无权访问。已实际点击切换公司与退出，中英文三日格显示 0/1/0；月份选择器、其他语言及真实设备仍待验。

**代码或运行证据：**[src/blocks/hr/leave-workspace/calendar.tsx](../../src/blocks/hr/leave-workspace/calendar.tsx)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveOverview.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveOverview.kt)；[docs/business-journey-2026-10-29/evidence/browser-journey-result.json](../../docs/business-journey-2026-10-29/evidence/browser-journey-result.json)；[work/business-journey-20261029/android-calendar-filter/evidence.md](../../work/business-journey-20261029/android-calendar-filter/evidence.md)。

**相关检查点及当前状态：** [LEV-001 · 部分验证](checkpoints.md#lev-001)；[LEV-002 · 部分验证](checkpoints.md#lev-002)；[LEV-003 · 部分验证](checkpoints.md#lev-003)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s02"></a>

## [S02](../../materials/competitor-screenshots/微信图片_20261026102634_28_2.png) · 部分

**图中可见：**报销资格、近期与历史；年/月/次额度、已用和剩余。

**当前对应与限制：**员工网页可按类别和日期查看资格及月年额度、待批占用和已批准；隔离网页验证零额度显示及超限拒绝，服务与组件测试区分零、不限额和未设置。安卓 API 26 已验证零额度、月年金额、换月及 503 失败恢复；真实浏览器多账号切换、实际切公司菜单、全部语言与真机仍待验。

**代码或运行证据：**[src/modules/hr/claims/service.ts](../../src/modules/hr/claims/service.ts)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md](../../docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md)；[work/business-journey-20261029/claim-eligibility-independent.md](../../work/business-journey-20261029/claim-eligibility-independent.md)；[work/business-journey-20261029/claim-eligibility-android/evidence.md](../../work/business-journey-20261029/claim-eligibility-android/evidence.md)。

**相关检查点及当前状态：** [CLM-001 · 部分验证](checkpoints.md#clm-001)；[CLM-002 · 部分验证](checkpoints.md#clm-002)；[CLM-006 · 部分验证](checkpoints.md#clm-006)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s03"></a>

## [S03](../../materials/competitor-screenshots/微信图片_20261026102658_29_2.png) · 部分

**图中可见：**报销申请两步、类别名称、单据号、扫描和保存草稿。

**当前对应与限制：**已有独立申请、草稿、收据与附件。网页验证修改收据、重复核对及提交；同一合成申请的数据库副本在安卓由独立主管审批。安卓 API 26 模拟器另验证一张收据修改、系统选择 PDF 上传、重新核对和提交；API 26 使用完整冻结服务和同一 APK 完成上传响应丢失、两次强制停止及恢复关联的三阶段复测；网页新增未关联上传恢复并通过定向测试，网页文件选择器和恢复实操、OCR、物理清理、真实断网及真实手机尚未验证。

**代码或运行证据：**[src/blocks/hr/claims-workspace.tsx](../../src/blocks/hr/claims-workspace.tsx)；[docs/requirements-acceptance-2026-10-29/claim-duplicate-web-journey.md](../../docs/requirements-acceptance-2026-10-29/claim-duplicate-web-journey.md)；[work/business-journey-20261029/claim-cross-client-qa/evidence.md](../../work/business-journey-20261029/claim-cross-client-qa/evidence.md)；[work/business-journey-20261029/claim-android-recheck/evidence.md](../../work/business-journey-20261029/claim-android-recheck/evidence.md)；[work/business-journey-20261029/claim-process-recovery/evidence.md](../../work/business-journey-20261029/claim-process-recovery/evidence.md)；[work/business-journey-20261029/claim-web-live/evidence.md](../../work/business-journey-20261029/claim-web-live/evidence.md)。

**相关检查点及当前状态：** [CLM-003 · 部分验证](checkpoints.md#clm-003)；[CLM-004 · 存在缺口](checkpoints.md#clm-004)；[CLM-005 · 部分验证](checkpoints.md#clm-005)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s04"></a>

## [S04](../../materials/competitor-screenshots/微信图片_20261026102829_30_2.png) · 部分

**图中可见：**工资条期间、收入扣除、净薪、CPF、假额、银行、分享打印。

**当前对应与限制：**已支持工资明细发布、已阅、历史假额和员工打印页；隔离网页可查看已公开付款登记但打印操作未完成验证。CPF 自动计算、银行到账和分享能力不能据此视为完成。

**代码或运行证据：**[src/blocks/hr/payroll-settlement/detail.tsx](../../src/blocks/hr/payroll-settlement/detail.tsx)；[work/business-journey-20261029/payslip-web-live/evidence.md](../../work/business-journey-20261029/payslip-web-live/evidence.md)；[docs/requirements-acceptance-2026-10-29/payroll-itemised-audit-2026-11-01.md](../../docs/requirements-acceptance-2026-10-29/payroll-itemised-audit-2026-11-01.md)。

**相关检查点及当前状态：** [PAY-015 · 存在缺口](checkpoints.md#pay-015)；[PAY-016 · 部分验证](checkpoints.md#pay-016)；[PAY-017 · 部分验证](checkpoints.md#pay-017)；[PAY-019 · 存在缺口](checkpoints.md#pay-019)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s05"></a>

## [S05](../../materials/competitor-screenshots/微信图片_20261026103407_31_2.png) · 部分

**图中可见：**班次菜单、自动排班、按班次出勤图。

**当前对应与限制：**有班次发布及排班规划入口；图中的出勤统计图和自动排班所有语义没有本轮证明。

**代码或运行证据：**[src/modules/hr/scheduling/commands.ts](../../src/modules/hr/scheduling/commands.ts#L36)；[src/blocks/hr/scheduling-workspace.tsx](../../src/blocks/hr/scheduling-workspace.tsx#L99)。

**相关检查点及当前状态：** [SHR-001 · 部分验证](checkpoints.md#shr-001)；[SHR-009 · 部分验证](checkpoints.md#shr-009)；[SHR-010 · 部分验证](checkpoints.md#shr-010)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s06"></a>

## [S06](../../materials/competitor-screenshots/微信图片_20261026103440_32_2.png) · 部分

**图中可见：**按日期与条件筛选的班次出勤图、中英文入口。

**当前对应与限制：**有排班与事件日期筛选；按部门/班次聚合图和语言切换全过程待验。

**代码或运行证据：**[src/blocks/hr/attendance-workspace/events.tsx](../../src/blocks/hr/attendance-workspace/events.tsx#L86)；[src/blocks/hr/scheduling-workspace.tsx](../../src/blocks/hr/scheduling-workspace.tsx#L24)。

**相关检查点及当前状态：** [ATT-008 · 部分验证](checkpoints.md#att-008)；[ATT-015 · 部分验证](checkpoints.md#att-015)；[ACC-012 · 部分验证](checkpoints.md#acc-012)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s07"></a>

## [S07](../../materials/competitor-screenshots/微信图片_20261026103500_33_2.png) · 部分

**图中可见：**每日出勤的日期、部门、员工、职位、位置差异、照片与分页。

**当前对应与限制：**事件列表有员工、日期、工地筛选，详情有位置及附件；部门/职位筛选与照片表格展示未找到对应证据。

**代码或运行证据：**[src/blocks/hr/attendance-workspace/events.tsx](../../src/blocks/hr/attendance-workspace/events.tsx#L86)；[src/blocks/hr/attendance-workspace/event-evidence.tsx](../../src/blocks/hr/attendance-workspace/event-evidence.tsx#L96)。

**相关检查点及当前状态：** [ATT-003 · 部分验证](checkpoints.md#att-003)；[ATT-008 · 部分验证](checkpoints.md#att-008)；[ATT-015 · 部分验证](checkpoints.md#att-015)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s08"></a>

## [S08](../../materials/competitor-screenshots/微信图片_20261026103622_34_2.png) · 部分

**图中可见：**个人月表、多次打卡、修订签入退、锁定与异常筛选。

**当前对应与限制：**现有事件、更正与按日考勤；八次打卡宽表、格内编辑、缺卡/迟到所有筛选未逐项运行。

**代码或运行证据：**[src/blocks/hr/attendance-workspace/events.tsx](../../src/blocks/hr/attendance-workspace/events.tsx#L37)；[src/blocks/hr/attendance-workspace/corrections.tsx](../../src/blocks/hr/attendance-workspace/corrections.tsx)；[src/blocks/hr/attendance-workspace/days.tsx](../../src/blocks/hr/attendance-workspace/days.tsx)。

**相关检查点及当前状态：** [ATT-006 · 部分验证](checkpoints.md#att-006)；[ATT-007 · 部分验证](checkpoints.md#att-007)；[ATT-008 · 部分验证](checkpoints.md#att-008)；[ATT-009 · 部分验证](checkpoints.md#att-009)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s09"></a>

## [S09](../../materials/competitor-screenshots/微信图片_20261026103725_35_2.png) · 部分

**图中可见：**正常/不足/迟到、多档加班、公假和津贴数量。

**当前对应与限制：**计算引擎分类与工时数量调整存在；固定 OT1/1.5/2/3 列及图中各津贴代码/抵消组合待验。

**代码或运行证据：**[src/modules/hr/scheduling/calculation.ts](../../src/modules/hr/scheduling/calculation.ts#L341)；[src/modules/hr/work-quantities/math-allowances.ts](../../src/modules/hr/work-quantities/math-allowances.ts#L26)。

**相关检查点及当前状态：** [SHR-006 · 部分验证](checkpoints.md#shr-006)；[SHR-011 · 部分验证](checkpoints.md#shr-011)；[ATT-014 · 部分验证](checkpoints.md#att-014)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s10"></a>

## [S10](../../materials/competitor-screenshots/微信图片_20261026103932_36_2.png) · 部分

**图中可见：**迟到早退宽限、舍入、最短加班、提前加班、餐卡迟到、半天。

**当前对应与限制：**班次模型支持舍入、宽限与休息计算；图中每种最短/餐卡/半天组合及复制班次待验。

**代码或运行证据：**[src/config/hr/scheduling.ts](../../src/config/hr/scheduling.ts#L22)；[src/modules/hr/scheduling/calculation.ts](../../src/modules/hr/scheduling/calculation.ts#L126)。

**相关检查点及当前状态：** [SHR-003 · 部分验证](checkpoints.md#shr-003)；[SHR-004 · 部分验证](checkpoints.md#shr-004)；[SHR-005 · 部分验证](checkpoints.md#shr-005)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s11"></a>

## [S11](../../materials/competitor-screenshots/微信图片_20261026104010_37_2.png) · 部分

**图中可见：**七天班次、跨日、午餐、休息日、加班率、公假上限与分段扣减。

**当前对应与限制：**班次版本、跨日分钟及休息规则有实现；本图全部倍率和扣减组合未完成针对性对照。

**代码或运行证据：**[src/config/hr/scheduling.ts](../../src/config/hr/scheduling.ts#L16)；[src/modules/hr/scheduling/calculation.ts](../../src/modules/hr/scheduling/calculation.ts#L177)；[src/modules/hr/scheduling/commands.ts](../../src/modules/hr/scheduling/commands.ts#L113)。

**相关检查点及当前状态：** [SHR-002 · 部分验证](checkpoints.md#shr-002)；[SHR-006 · 部分验证](checkpoints.md#shr-006)；[SHR-008 · 部分验证](checkpoints.md#shr-008)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s12"></a>

## [S12](../../materials/competitor-screenshots/微信图片_20261026104208_38_2.png) · 部分

**图中可见：**部门人数、工资初始化、入离职率与工资月对比图。

**当前对应与限制：**已有最多 10 人的窗口预览及逐人草稿批次；隔离 SQLite/D1 验证部分成功与取消。截图的已初始化/未初始化统计及其完整聚合仪表板未对应验收，网页实操和生产数据仍未验。

**代码或运行证据：**[src/blocks/hr/workspace/overview.tsx](../../src/blocks/hr/workspace/overview.tsx#L42)；[src/blocks/hr/payroll-settlement/batch-candidates.tsx](../../src/blocks/hr/payroll-settlement/batch-candidates.tsx)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)。

**相关检查点及当前状态：** [PAY-007 · 存在缺口](checkpoints.md#pay-007)；[PAY-018 · 部分验证](checkpoints.md#pay-018)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s13"></a>

## [S13](../../materials/competitor-screenshots/微信图片_20261026104244_39_2.png) · 部分

**图中可见：**身份/准证分类人数、到期名单、转正/培训提醒。

**当前对应与限制：**人员和准证到期候选可产生提醒；身份分类图、转正/培训各栏和隐藏设置未核验。

**代码或运行证据：**[src/server/hr/notifications/candidates.ts](../../src/server/hr/notifications/candidates.ts#L34)；[src/blocks/hr/workspace/overview.tsx](../../src/blocks/hr/workspace/overview.tsx#L42)。

**相关检查点及当前状态：** [DOC-003 · 部分验证](checkpoints.md#doc-003)；[DOC-004 · 部分验证](checkpoints.md#doc-004)；[DOC-009 · 部分验证](checkpoints.md#doc-009)；[EMP-014 · 部分验证](checkpoints.md#emp-014)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s14"></a>

## [S14](../../materials/competitor-screenshots/微信图片_20261026104328_40_2.png) · 部分

**图中可见：**员工基本资料、入职/试用/离职、部门岗位、假期组与子女。

**当前对应与限制：**人员表单和结束日期存在；婚姻、转正、离职原因和子女等图中完整字段未见对应表单及受控实体。

**代码或运行证据：**[src/blocks/hr/workspace/PersonnelForms.tsx](../../src/blocks/hr/workspace/PersonnelForms.tsx#L53)；[src/config/db/hr-core-schema.ts](../../src/config/db/hr-core-schema.ts#L87)；[src/blocks/hr/workspace/PersonnelForms.tsx](../../src/blocks/hr/workspace/PersonnelForms.tsx#L437)。

**相关检查点及当前状态：** [EMP-006 · 部分验证](checkpoints.md#emp-006)；[EMP-014 · 部分验证](checkpoints.md#emp-014)；[EMP-016 · 存在缺口](checkpoints.md#emp-016)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s15"></a>

## [S15](../../materials/competitor-screenshots/微信图片_20261026104358_41_2.png) · 部分

**图中可见：**考勤/请假/工资/报销/绩效模块授权、手机登录及黑名单。

**当前对应与限制：**工号与角色权限已存在；模块开关、绩效与手机号登录不能从角色权限推断；工号登录为用户指定方案。

**代码或运行证据：**[src/config/db/hr-core-schema.ts](../../src/config/db/hr-core-schema.ts#L57)；[src/modules/hr/core/administration-commands.ts](../../src/modules/hr/core/administration-commands.ts)。

**相关检查点及当前状态：** [ACC-004 · 部分验证](checkpoints.md#acc-004)；[ACC-006 · 部分验证](checkpoints.md#acc-006)；[ACC-007 · 存在缺口](checkpoints.md#acc-007)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s16"></a>

## [S16](../../materials/competitor-screenshots/微信图片_20261026104526_42_2.png) · 部分

**图中可见：**工资初始化、考勤/报销关联、Excel导入、锁定、银行/CPF提交。

**当前对应与限制：**已有报销申请及单人工资选择报销的隔离网页动线；最多 10 人的批次支持预览、逐人保存和取消，但不自动纳入报销或数量来源。完整公司算薪、Excel 导入、CPF 官方提交与真实银行结果仍有缺口。

**代码或运行证据：**[src/modules/hr/payroll-settlement/sources.ts](../../src/modules/hr/payroll-settlement/sources.ts)；[docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-result.md](../../docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-result.md)；[src/blocks/hr/payroll-settlement/batch-candidates.tsx](../../src/blocks/hr/payroll-settlement/batch-candidates.tsx)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)；[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts)。

**相关检查点及当前状态：** [PAY-007 · 存在缺口](checkpoints.md#pay-007)；[PAY-008 · 部分验证](checkpoints.md#pay-008)；[PAY-024 · 存在缺口](checkpoints.md#pay-024)；[INT-001 · 存在缺口](checkpoints.md#int-001)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s17"></a>

## [S17](../../materials/competitor-screenshots/微信图片_20261026104612_43_2.png) · 部分

**图中可见：**津贴代码及 ordinary/additional/no CPF 分类。

**当前对应与限制：**工资组件和费率存在；没有依据证明截图的每类津贴有完整CPF归类引擎。

**代码或运行证据：**[src/modules/hr/payroll-settlement/policy-validation.ts](../../src/modules/hr/payroll-settlement/policy-validation.ts)；[src/modules/hr/payroll-settlement/validation.ts](../../src/modules/hr/payroll-settlement/validation.ts#L50)。

**相关检查点及当前状态：** [PAY-009 · 存在缺口](checkpoints.md#pay-009)；[PAY-019 · 存在缺口](checkpoints.md#pay-019)；[PAY-020 · 存在缺口](checkpoints.md#pay-020)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s18"></a>

## [S18](../../materials/competitor-screenshots/微信图片_20261026104625_44_2.png) · 部分

**图中可见：**付款方式、补发日期、工资增减、OT与无薪/缺勤。

**当前对应与限制：**薪资来源及调整服务存在；任意新来源补发、外币和所有截图字段的处理待专项验证。

**代码或运行证据：**[src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/payroll-adjustments/original.ts](../../src/modules/hr/payroll-adjustments/original.ts#L371)；[src/blocks/hr/bank-export-workspace/batch-actions.tsx](../../src/blocks/hr/bank-export-workspace/batch-actions.tsx#L72)。

**相关检查点及当前状态：** [PAY-010 · 部分验证](checkpoints.md#pay-010)；[PAY-011 · 部分验证](checkpoints.md#pay-011)；[LEV-007 · 部分验证](checkpoints.md#lev-007)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s19"></a>

## [S19](../../materials/competitor-screenshots/微信图片_20261026104803_45_2.png) · 待验证

**图中可见：**NS、SDF/FWL、CPF、税前及净薪。

**当前对应与限制：**有工资计算与公司CPF号码字段；未找到覆盖截图各法定项目的自动计算和解释引擎，不能将普通手工金额视为同等功能。

**代码或运行证据：**[src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/core/company.ts](../../src/modules/hr/core/company.ts#L59)。

**相关检查点及当前状态：** [PAY-019 · 存在缺口](checkpoints.md#pay-019)；[PAY-020 · 存在缺口](checkpoints.md#pay-020)；[PAY-021 · 存在缺口](checkpoints.md#pay-021)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s20"></a>

## [S20](../../materials/competitor-screenshots/微信图片_20261026104817_46_2.png) · 待验证

**图中可见：**CPF TW/OW/AW、年龄、雇主/员工比例与舍入。

**当前对应与限制：**未找到针对完整截图规则的当前计算证据；不能从示例金额推导公式或合规结论。

**代码或运行证据：**[src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/core/company.ts](../../src/modules/hr/core/company.ts#L59)。

**相关检查点及当前状态：** [PAY-019 · 存在缺口](checkpoints.md#pay-019)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s21"></a>

## [S21](../../materials/competitor-screenshots/微信图片_20261026104825_47_2.png) · 待验证

**图中可见：**CPF计算详情和年龄分组。

**当前对应与限制：**此图为S20局部重复；需同一套CPF规则及当前官方样例证明。

**代码或运行证据：**[src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/core/company.ts](../../src/modules/hr/core/company.ts#L59)。

**相关检查点及当前状态：** [PAY-019 · 存在缺口](checkpoints.md#pay-019)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s22"></a>

## [S22](../../materials/competitor-screenshots/微信图片_20261026104922_48_2.png) · 部分

**图中可见：**工资单打印格式、邮件发送、手机/网页发布。

**当前对应与限制：**员工工资发布、网页内查看和安卓历史打印预览已有局部证据；最新网页嵌入版打印与 PDF 保存尚未验证，邮件发送及法定字段完整性未完成。

**代码或运行证据：**[src/server/hr/employee-payslip.ts](../../src/server/hr/employee-payslip.ts)；[work/business-journey-20261029/payslip-web-live/evidence.md](../../work/business-journey-20261029/payslip-web-live/evidence.md)；[work/business-journey-20261029/android-payroll-print/design.md](../../work/business-journey-20261029/android-payroll-print/design.md)。

**相关检查点及当前状态：** [PAY-015 · 存在缺口](checkpoints.md#pay-015)；[PAY-016 · 部分验证](checkpoints.md#pay-016)；[INT-010 · 部分验证](checkpoints.md#int-010)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s23"></a>

## [S23](../../materials/competitor-screenshots/微信图片_20261026105153_49_2.png) · 部分

**图中可见：**公司付款账户、付款日、GIRO服务、人员/组织筛选与银行格式导出。

**当前对应与限制：**有受益人、批次、文件和人工登记；具体银行格式、客户银行验收和图中所有组织筛选待验证。

**代码或运行证据：**[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts#L278)；[src/blocks/hr/bank-export-workspace/batch-actions.tsx](../../src/blocks/hr/bank-export-workspace/batch-actions.tsx#L72)；[work/business-journey-20261029/finance/assessment.json](../../work/business-journey-20261029/finance/assessment.json)。

**相关检查点及当前状态：** [BNK-001 · 部分验证](checkpoints.md#bnk-001)；[BNK-003 · 部分验证](checkpoints.md#bnk-003)；[BNK-004 · 部分验证](checkpoints.md#bnk-004)；[BNK-005 · 部分验证](checkpoints.md#bnk-005)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s24"></a>

## [S24](../../materials/competitor-screenshots/微信图片_20261026105423_51_2.png) · 部分

**图中可见：**入职字段必填设置：本人、配偶、地址、教育、银行、自定义字段。

**当前对应与限制：**入职草稿和固定清单存在；逐公司按字段指定必填与图中全部领域未找到完整配置证据。

**代码或运行证据：**[src/modules/hr/onboarding.ts](../../src/modules/hr/onboarding.ts#L44)；[src/modules/hr/onboarding.ts](../../src/modules/hr/onboarding.ts#L211)。

**相关检查点及当前状态：** [EMP-005 · 部分验证](checkpoints.md#emp-005)；[EMP-016 · 存在缺口](checkpoints.md#emp-016)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s25"></a>

## [S25](../../materials/competitor-screenshots/微信图片_20261026105733_52_2.png) · 部分

**图中可见：**工资支付多银行/现金/支票和百分比分配。

**当前对应与限制：**现有员工受益账户及付款账本；同一工资按多个账户/方式的百分比分摊及尾差规则待验。

**代码或运行证据：**[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts#L278)；[src/modules/hr/operations/payment-commands.ts](../../src/modules/hr/operations/payment-commands.ts#L79)。

**相关检查点及当前状态：** [PAY-012 · 部分验证](checkpoints.md#pay-012)；[PAY-023 · 存在缺口](checkpoints.md#pay-023)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s26"></a>

## [S26](../../materials/competitor-screenshots/微信图片_20261026105826_53_2.png) · 部分

**图中可见：**多种支付模式及百分比排序保存。

**当前对应与限制：**与S25同一表格；单一受益账户保存不能证明多账户比例排序及分配。

**代码或运行证据：**[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts#L278)。

**相关检查点及当前状态：** [PAY-023 · 存在缺口](checkpoints.md#pay-023)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s27"></a>

## [S27](../../materials/competitor-screenshots/微信图片_20261026105857_54_2.png) · 待验证

**图中可见：**CPF在线提交、历史、通知码、付款方式和扣款日期。

**当前对应与限制：**未找到CPF申报/回执对应业务入口；银行工资付款不代表官方CPF提交，真实外部提交未验证。

**代码或运行证据：**[src/modules/hr/core/company.ts](../../src/modules/hr/core/company.ts#L59)；[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts#L278)。

**相关检查点及当前状态：** [INT-001 · 存在缺口](checkpoints.md#int-001)；[BNK-013 · 存在缺口](checkpoints.md#bnk-013)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s28"></a>

## [S28](../../materials/competitor-screenshots/微信图片_20261026110211_57_2.png) · 缺口

**图中可见：**MOM在线提交、公司 UEN、职务/员工类型导入验证。

**当前对应与限制：**现有官方状态字段为人工数据，集成路由返回501；不把截图推断为某具体MOM接口。

**代码或运行证据：**[src/modules/hr/core/schemas.ts](../../src/modules/hr/core/schemas.ts#L126)；[src/routes/api/hr/integrations.ts](../../src/routes/api/hr/integrations.ts#L41)。

**相关检查点及当前状态：** [INT-002 · 待验证](checkpoints.md#int-002)；[INT-003 · 部分验证](checkpoints.md#int-003)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s29"></a>

## [S29](../../materials/competitor-screenshots/微信图片_20261026110330_58_2.png) · 待验证

**图中可见：**实施讨论、数据迁移、培训、交接支持。

**当前对应与限制：**仓库有恢复演练文档；客户迁移签收、培训和生产支持属于交付动作，未在本轮验收。

**代码或运行证据：**[docs/full-acceptance-2026-10-28/backend/restore/README.md](../../docs/full-acceptance-2026-10-28/backend/restore/README.md)。

**相关检查点及当前状态：** [OPS-001 · 待外部验收](checkpoints.md#ops-001)；[OPS-002 · 待外部验收](checkpoints.md#ops-002)；[OPS-003 · 待外部验收](checkpoints.md#ops-003)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s30"></a>

## [S30](../../materials/competitor-screenshots/微信图片_20261026111358_59_2.png) · 部分

**图中可见：**项目→工作组→工作→员工日报、各OT档金额及分级小计。

**当前对应与限制：**已有项目工时归属、固定工资手工分配，及单张工资行的普通工时和标准加班分层预览。已有跨工资普通工时和标准加班的部分预览，并新增含固定工资的联合部分预览；其他收入未纳入，整月预览超过20张或来源不支持时拒绝；可分段查看，但各段不能作为同一月度快照。隔离测试核对来源、舍入及权限；截图中的跨员工逐层报表、其他加班档、完整工资成本和历史关账仍未完成。

**代码或运行证据：**[src/modules/hr/project-cost/canonical-time-readiness.ts](../../src/modules/hr/project-cost/canonical-time-readiness.ts)；[src/modules/hr/project-cost/hierarchical-wage.ts](../../src/modules/hr/project-cost/hierarchical-wage.ts)；[src/modules/hr/project-cost/salary-summary.ts](../../src/modules/hr/project-cost/salary-summary.ts)；[src/modules/hr/project-cost/time-wage-summary.ts](../../src/modules/hr/project-cost/time-wage-summary.ts)；[src/modules/hr/project-cost/combined-wage-summary.ts](../../src/modules/hr/project-cost/combined-wage-summary.ts)；[docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md)；[docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)；[docs/requirements-acceptance-2026-10-29/project-time-wage-summary-candidate-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-time-wage-summary-candidate-20261109.md)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json)。

**相关检查点及当前状态：** [COST-001 · 存在缺口](checkpoints.md#cost-001)；[COST-002 · 部分验证](checkpoints.md#cost-002)；[COST-003 · 存在缺口](checkpoints.md#cost-003)；[COST-004 · 存在缺口](checkpoints.md#cost-004)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s31"></a>

## [S31](../../materials/competitor-screenshots/微信图片_20261026111358_60_2.png) · 部分

**图中可见：**项目成本报表的后续页面和多级小计。

**当前对应与限制：**与S30属于同一报表；已有固定工资部分项目汇总、单工资行分层、工时工资和含固定工资的联合部分预览；联合预览可分段查看，更正前最后一次固定工资归属可只读查看。跨员工和项目层级的完整工资成本、跨段一致的月度小计、导出与更正后的项目归属仍未完成。

**代码或运行证据：**[src/modules/hr/project-cost/salary-summary.ts](../../src/modules/hr/project-cost/salary-summary.ts)；[src/modules/hr/project-cost/hierarchical-wage.ts](../../src/modules/hr/project-cost/hierarchical-wage.ts)；[src/modules/hr/project-cost/time-wage-summary.ts](../../src/modules/hr/project-cost/time-wage-summary.ts)；[src/modules/hr/project-cost/combined-wage-summary.ts](../../src/modules/hr/project-cost/combined-wage-summary.ts)；[docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md)；[docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)。

**相关检查点及当前状态：** [COST-003 · 存在缺口](checkpoints.md#cost-003)；[COST-005 · 存在缺口](checkpoints.md#cost-005)；[COST-006 · 存在缺口](checkpoints.md#cost-006)。这些关联供追溯，不能证明截图全部细节已验收。

<a id="s32"></a>

## [S32](../../materials/competitor-screenshots/微信图片_20261026111707_61_2.png) · 不适用

**图中可见：**奖励、增强及补助宣传。

**当前对应与限制：**画面是商业信息，不是可验收的软件功能；不把截图中的历史条件当作当前补助资格。

**相关检查点及当前状态：** [OPS-004 · 待验证](checkpoints.md#ops-004)。这些关联供追溯，不能证明截图全部细节已验收。
