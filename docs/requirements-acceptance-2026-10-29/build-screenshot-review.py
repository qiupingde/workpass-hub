import json
from pathlib import Path

root = Path.cwd()
out = root/'docs/requirements-acceptance-2026-10-29'
data = json.loads((out/'matrix.json').read_text(encoding='utf-8'))
# Each line is an independent 2026-10-29 image observation and current-source trace.
# A positive source trace proves only the named capability, not complete parity.
items = [
('部分','公司选择、假期余额与月历','网页有公司、余额及月历；安卓代码已有月份和日期选择、状态筛选及按权限显示的记录。安卓已接入类别和授权团队筛选；API 26 隔离联调实际点击筛选，并核对团队有效日期、租户切换状态与员工无权访问。已实际点击切换公司与退出，中英文三日格显示 0/1/0；月份选择器、其他语言及真实设备仍待验。',['src/blocks/hr/leave-workspace/calendar.tsx','mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveOverview.kt','docs/business-journey-2026-10-29/evidence/browser-journey-result.json','work/business-journey-20261029/android-calendar-filter/evidence.md']),
('部分','报销资格、近期与历史；年/月/次额度、已用和剩余','员工网页可按类别和日期查看资格及月年额度、待批占用和已批准；隔离网页验证零额度显示及超限拒绝，服务与组件测试区分零、不限额和未设置。安卓 API 26 已验证零额度、月年金额、换月及 503 失败恢复；真实浏览器多账号切换、实际切公司菜单、全部语言与真机仍待验。',['src/modules/hr/claims/service.ts','tests/hr-claims-live.test.ts','docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md','work/business-journey-20261029/claim-eligibility-independent.md','work/business-journey-20261029/claim-eligibility-android/evidence.md']),
('部分','报销申请两步、类别名称、单据号、扫描和保存草稿','已有独立申请、草稿、收据与附件。网页验证修改收据、重复核对及提交；同一合成申请的数据库副本在安卓由独立主管审批。安卓 API 26 模拟器另验证一张收据修改、系统选择 PDF 上传、重新核对和提交；API 26 使用完整冻结服务和同一 APK 完成上传响应丢失、两次强制停止及恢复关联的三阶段复测；网页新增未关联上传恢复并通过定向测试，网页文件选择器和恢复实操、OCR、物理清理、真实断网及真实手机尚未验证。',['src/blocks/hr/claims-workspace.tsx','docs/requirements-acceptance-2026-10-29/claim-duplicate-web-journey.md','work/business-journey-20261029/claim-cross-client-qa/evidence.md','work/business-journey-20261029/claim-android-recheck/evidence.md','work/business-journey-20261029/claim-process-recovery/evidence.md','work/business-journey-20261029/claim-web-live/evidence.md']),
('部分','工资条期间、收入扣除、净薪、CPF、假额、银行、分享打印','已支持工资明细发布、已阅、历史假额和员工打印页；隔离网页可查看已公开付款登记但打印操作未完成验证。CPF 自动计算、银行到账和分享能力不能据此视为完成。',['src/blocks/hr/payroll-settlement/detail.tsx','work/business-journey-20261029/payslip-web-live/evidence.md','docs/requirements-acceptance-2026-10-29/payroll-itemised-audit-2026-11-01.md']),
('部分','班次菜单、自动排班、按班次出勤图','有班次发布及排班规划入口；图中的出勤统计图和自动排班所有语义没有本轮证明。',['src/modules/hr/scheduling/commands.ts:36','src/blocks/hr/scheduling-workspace.tsx:99']),
('部分','按日期与条件筛选的班次出勤图、中英文入口','有排班与事件日期筛选；按部门/班次聚合图和语言切换全过程待验。',['src/blocks/hr/attendance-workspace/events.tsx:86','src/blocks/hr/scheduling-workspace.tsx:24']),
('部分','每日出勤的日期、部门、员工、职位、位置差异、照片与分页','事件列表有员工、日期、工地筛选，详情有位置及附件；部门/职位筛选与照片表格展示未找到对应证据。',['src/blocks/hr/attendance-workspace/events.tsx:86','src/blocks/hr/attendance-workspace/event-evidence.tsx:96']),
('部分','个人月表、多次打卡、修订签入退、锁定与异常筛选','现有事件、更正与按日考勤；八次打卡宽表、格内编辑、缺卡/迟到所有筛选未逐项运行。',['src/blocks/hr/attendance-workspace/events.tsx:37','src/blocks/hr/attendance-workspace/corrections.tsx','src/blocks/hr/attendance-workspace/days.tsx']),
('部分','正常/不足/迟到、多档加班、公假和津贴数量','计算引擎分类与工时数量调整存在；固定 OT1/1.5/2/3 列及图中各津贴代码/抵消组合待验。',['src/modules/hr/scheduling/calculation.ts:341','src/modules/hr/work-quantities/math-allowances.ts:26']),
('部分','迟到早退宽限、舍入、最短加班、提前加班、餐卡迟到、半天','班次模型支持舍入、宽限与休息计算；图中每种最短/餐卡/半天组合及复制班次待验。',['src/config/hr/scheduling.ts:22','src/modules/hr/scheduling/calculation.ts:126']),
('部分','七天班次、跨日、午餐、休息日、加班率、公假上限与分段扣减','班次版本、跨日分钟及休息规则有实现；本图全部倍率和扣减组合未完成针对性对照。',['src/config/hr/scheduling.ts:16','src/modules/hr/scheduling/calculation.ts:177','src/modules/hr/scheduling/commands.ts:113']),
('部分','部门人数、工资初始化、入离职率与工资月对比图','已有最多 10 人的窗口预览及逐人草稿批次；隔离 SQLite/D1 验证部分成功与取消。截图的已初始化/未初始化统计及其完整聚合仪表板未对应验收，网页实操和生产数据仍未验。',['src/blocks/hr/workspace/overview.tsx:42','src/blocks/hr/payroll-settlement/batch-candidates.tsx','docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md']),
('部分','身份/准证分类人数、到期名单、转正/培训提醒','人员和准证到期候选可产生提醒；身份分类图、转正/培训各栏和隐藏设置未核验。',['src/server/hr/notifications/candidates.ts:34','src/blocks/hr/workspace/overview.tsx:42']),
('部分','员工基本资料、入职/试用/离职、部门岗位、假期组与子女','人员表单和结束日期存在；婚姻、转正、离职原因和子女等图中完整字段未见对应表单及受控实体。',['src/blocks/hr/workspace/PersonnelForms.tsx:53','src/config/db/hr-core-schema.ts:87','src/blocks/hr/workspace/PersonnelForms.tsx:437']),
('部分','考勤/请假/工资/报销/绩效模块授权、手机登录及黑名单','工号与角色权限已存在；模块开关、绩效与手机号登录不能从角色权限推断；工号登录为用户指定方案。',['src/config/db/hr-core-schema.ts:57','src/modules/hr/core/administration-commands.ts']),
('部分','工资初始化、考勤/报销关联、Excel导入、锁定、银行/CPF提交','已有报销申请及单人工资选择报销的隔离网页动线；最多 10 人的批次支持预览、逐人保存和取消，但不自动纳入报销或数量来源。完整公司算薪、Excel 导入、CPF 官方提交与真实银行结果仍有缺口。',['src/modules/hr/payroll-settlement/sources.ts','docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-result.md','src/blocks/hr/payroll-settlement/batch-candidates.tsx','docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md','src/modules/hr/bank-export/service.ts']),
('部分','津贴代码及 ordinary/additional/no CPF 分类','工资组件和费率存在；没有依据证明截图的每类津贴有完整CPF归类引擎。',['src/modules/hr/payroll-settlement/policy-validation.ts','src/modules/hr/payroll-settlement/validation.ts:50']),
('部分','付款方式、补发日期、工资增减、OT与无薪/缺勤','薪资来源及调整服务存在；任意新来源补发、外币和所有截图字段的处理待专项验证。',['src/modules/hr/payroll-settlement/math.ts','src/modules/hr/payroll-adjustments/original.ts:371','src/blocks/hr/bank-export-workspace/batch-actions.tsx:72']),
('待验证','NS、SDF/FWL、CPF、税前及净薪','有工资计算与公司CPF号码字段；未找到覆盖截图各法定项目的自动计算和解释引擎，不能将普通手工金额视为同等功能。',['src/modules/hr/payroll-settlement/math.ts','src/modules/hr/core/company.ts:59']),
('待验证','CPF TW/OW/AW、年龄、雇主/员工比例与舍入','未找到针对完整截图规则的当前计算证据；不能从示例金额推导公式或合规结论。',['src/modules/hr/payroll-settlement/math.ts','src/modules/hr/core/company.ts:59']),
('待验证','CPF计算详情和年龄分组','此图为S20局部重复；需同一套CPF规则及当前官方样例证明。',['src/modules/hr/payroll-settlement/math.ts','src/modules/hr/core/company.ts:59']),
('部分','工资单打印格式、邮件发送、手机/网页发布','员工工资发布、网页内查看和安卓历史打印预览已有局部证据；最新网页嵌入版打印与 PDF 保存尚未验证，邮件发送及法定字段完整性未完成。',['src/server/hr/employee-payslip.ts','work/business-journey-20261029/payslip-web-live/evidence.md','work/business-journey-20261029/android-payroll-print/design.md']),
('部分','公司付款账户、付款日、GIRO服务、人员/组织筛选与银行格式导出','有受益人、批次、文件和人工登记；具体银行格式、客户银行验收和图中所有组织筛选待验证。',['src/modules/hr/bank-export/service.ts:278','src/blocks/hr/bank-export-workspace/batch-actions.tsx:72','work/business-journey-20261029/finance/assessment.json']),
('部分','入职字段必填设置：本人、配偶、地址、教育、银行、自定义字段','入职草稿和固定清单存在；逐公司按字段指定必填与图中全部领域未找到完整配置证据。',['src/modules/hr/onboarding.ts:44','src/modules/hr/onboarding.ts:211']),
('部分','工资支付多银行/现金/支票和百分比分配','现有员工受益账户及付款账本；同一工资按多个账户/方式的百分比分摊及尾差规则待验。',['src/modules/hr/bank-export/service.ts:278','src/modules/hr/operations/payment-commands.ts:79']),
('部分','多种支付模式及百分比排序保存','与S25同一表格；单一受益账户保存不能证明多账户比例排序及分配。',['src/modules/hr/bank-export/service.ts:278']),
('待验证','CPF在线提交、历史、通知码、付款方式和扣款日期','未找到CPF申报/回执对应业务入口；银行工资付款不代表官方CPF提交，真实外部提交未验证。',['src/modules/hr/core/company.ts:59','src/modules/hr/bank-export/service.ts:278']),
('缺口','MOM在线提交、公司 UEN、职务/员工类型导入验证','现有官方状态字段为人工数据，集成路由返回501；不把截图推断为某具体MOM接口。',['src/modules/hr/core/schemas.ts:126','src/routes/api/hr/integrations.ts:41']),
('待验证','实施讨论、数据迁移、培训、交接支持','仓库有恢复演练文档；客户迁移签收、培训和生产支持属于交付动作，未在本轮验收。',['docs/full-acceptance-2026-10-28/backend/restore/README.md']),
('部分','项目→工作组→工作→员工日报、各OT档金额及分级小计','已有项目工时归属、固定工资手工分配，及单张工资行的普通工时和标准加班分层预览。已有跨工资普通工时和标准加班的部分预览，并新增含固定工资的联合部分预览；其他收入未纳入，整月预览超过20张或来源不支持时拒绝；可分段查看，但各段不能作为同一月度快照。隔离测试核对来源、舍入及权限；截图中的跨员工逐层报表、其他加班档、完整工资成本和历史关账仍未完成。',['src/modules/hr/project-cost/canonical-time-readiness.ts','src/modules/hr/project-cost/hierarchical-wage.ts','src/modules/hr/project-cost/salary-summary.ts','src/modules/hr/project-cost/time-wage-summary.ts','src/modules/hr/project-cost/combined-wage-summary.ts','docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md','docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md','docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md','docs/requirements-acceptance-2026-10-29/project-time-wage-summary-candidate-20261109.md','docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json']),
('部分','项目成本报表的后续页面和多级小计','与S30属于同一报表；已有固定工资部分项目汇总、单工资行分层、工时工资和含固定工资的联合部分预览；联合预览可分段查看，更正前最后一次固定工资归属可只读查看。跨员工和项目层级的完整工资成本、跨段一致的月度小计、导出与更正后的项目归属仍未完成。',['src/modules/hr/project-cost/salary-summary.ts','src/modules/hr/project-cost/hierarchical-wage.ts','src/modules/hr/project-cost/time-wage-summary.ts','src/modules/hr/project-cost/combined-wage-summary.ts','docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md','docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md','docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md']),
('不适用','奖励、增强及补助宣传','画面是商业信息，不是可验收的软件功能；不把截图中的历史条件当作当前补助资格。',[]),
]
assert len(items)==len(data['screenshots'])==32
# These are related acceptance checkpoints, not assertions that a screenshot
# fully specifies the corresponding product behavior. Their status and notes
# are generated from the current matrix, unlike the dated image observations.
related = [
 ['LEV-001','LEV-002','LEV-003'], ['CLM-001','CLM-002','CLM-006'],
 ['CLM-003','CLM-004','CLM-005'], ['PAY-015','PAY-016','PAY-017','PAY-019'],
 ['SHR-001','SHR-009','SHR-010'], ['ATT-008','ATT-015','ACC-012'],
 ['ATT-003','ATT-008','ATT-015'], ['ATT-006','ATT-007','ATT-008','ATT-009'],
 ['SHR-006','SHR-011','ATT-014'], ['SHR-003','SHR-004','SHR-005'],
 ['SHR-002','SHR-006','SHR-008'], ['PAY-007','PAY-018'],
 ['DOC-003','DOC-004','DOC-009','EMP-014'], ['EMP-006','EMP-014','EMP-016'],
 ['ACC-004','ACC-006','ACC-007'], ['PAY-007','PAY-008','PAY-024','INT-001'],
 ['PAY-009','PAY-019','PAY-020'], ['PAY-010','PAY-011','LEV-007'],
 ['PAY-019','PAY-020','PAY-021'], ['PAY-019'], ['PAY-019'],
 ['PAY-015','PAY-016','INT-010'], ['BNK-001','BNK-003','BNK-004','BNK-005'],
 ['EMP-005','EMP-016'], ['PAY-012','PAY-023'], ['PAY-023'],
 ['INT-001','BNK-013'], ['INT-002','INT-003'], ['OPS-001','OPS-002','OPS-003'],
 ['COST-001','COST-002','COST-003','COST-004'], ['COST-003','COST-005','COST-006'],
 ['OPS-004'],
]
checkpoint_by_id = {row['id']: row for row in data['checkpoints']}
assert len(related) == len(items)
assert all(key in checkpoint_by_id for group in related for key in group)
rows=['# 32 张竞品原图与当前产品逐图复核','', '2026-10-29 逐张打开原始像素；S01、S02、S03、S04、S12、S16 和 S22 已按后续新增局部证据更新，其余条目仍是当时记录，应结合检查点矩阵查看最新状态。结论分为“部分”“缺口”“待验证”“不适用”，其中部分只意味着所写子功能有证据；未进行完整浏览器、Android 或外部服务复验。截图仅证明画面可见，不证明竞品内部规则。', '', '工作区正在并行开发；引用的代码可能继续变化。代码静态证据不能代替对应角色端到端验收。', '']
for shot,(status,visible,current,paths),checkpoint_ids in zip(data['screenshots'],items,related):
    source='../../'+shot['path']
    rows += [f"<a id=\"{shot['id'].lower()}\"></a>", '', f"## [{shot['id']}]({source}) · {status}", '', f'**图中可见：**{visible}。', '', f'**当前对应与限制：**{current}', '']
    links=[]
    for ref in paths:
        path,sep,line=ref.rpartition(':')
        if not sep or not line.isdigit(): path,line=ref,''
        assert (root/path).is_file(),ref
        links.append(f'[{path}]({"../../"+path+("#L"+line if line else "")})')
    if links: rows += ['**代码或运行证据：**'+'；'.join(links)+'。','']
    rows += ['**相关检查点及当前状态：** '+ '；'.join(
        f"[{key} · {checkpoint_by_id[key]['currentStatus']}](checkpoints.md#{key.lower()})"
        for key in checkpoint_ids) + '。这些关联供追溯，不能证明截图全部细节已验收。', '']
(out/'screenshots-review.md').write_text('\n'.join(rows),encoding='utf-8')
print('32 original images reviewed; current evidence links validated.')
