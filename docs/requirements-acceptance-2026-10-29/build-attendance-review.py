import json
from pathlib import Path
out=Path('docs/requirements-acceptance-2026-10-29/attendance-review.json')
log='docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap'
ops='docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap'
pay='docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap'
def item(status,note,*paths):return {'status':status,'note':note,'evidence':list(paths)}
p='部分验证';g='存在缺口';u='待验证'
rows={
'ATT-001':item(p,'隔离服务测试覆盖工头范围、工时审核及金额上限；实际工地人工录入至工资完整用户动线待验。',ops,'tests/hr-operations.test.ts:649'),
'ATT-002':item(p,'原始事件模型区分类型和来源并验证手工签到竞争；实时手工两个入口及所有界面流程未逐项验收。',log,'tests/hr-attendance.test.ts:434','src/blocks/hr/attendance-workspace/events.tsx'),
'ATT-003':item(p,'服务测试覆盖事件幂等、采集/接收和状态；真实手机端设备时间及可用性尚未验证。',log,'tests/hr-attendance.test.ts:370','src/blocks/hr/attendance-workspace/event-evidence.tsx:21'),
'ATT-004':item(p,'隔离服务测试同日跨工地工作、返回及重叠阻止；真实现场切换页面待验。',ops,'tests/hr-operations.test.ts:751'),
'ATT-005':item(p,'隔离服务的合成 22:00–06:00 夜班与跨午夜休息已验证打卡同步、排班计算、分日工时草稿、角色审批及工资预览来源；本次日期跨月。未验证真实设备、网络客户端、真实场所或其他时区，仍为部分验证。',log,'tests/hr-scheduling-calculation.test.ts:428','tests/hr-attendance.test.ts','docs/requirements-acceptance-2026-10-29/overnight-payroll-journey.md','docs/requirements-acceptance-2026-10-29/evidence/overnight-payroll-sqlite-20261102.log.txt','docs/requirements-acceptance-2026-10-29/evidence/overnight-payroll-d1-20261102.log.txt'),
'ATT-006':item(p,'模拟四事件考勤保留签到、休息、签退并处理顺序；任意多段、所有餐卡硬件与异常用户流程待验。',log,'tests/hr-attendance.test.ts:301','tests/hr-attendance.test.ts:491'),
'ATT-007':item(p,'测试覆盖修正后重算和下游已提交时阻止修正，原始证据独立；真实附件及多角色实际操作待验。',log,'tests/hr-attendance.test.ts:663','tests/hr-attendance.test.ts:717'),
'ATT-008':item(p,'事件列表日期/人员/工地筛选和证据详情存在；缺卡、迟到、早退、缺勤等全部筛选及日月大规模界面需单独验。','src/blocks/hr/attendance-workspace/events.tsx:86','src/blocks/hr/attendance-workspace/days.tsx'),
'ATT-009':item(p,'隔离测试验证补建占位取消时保留原始状态、撤回后可再建；月度批处理实际操作未验。',log,'tests/hr-attendance.test.ts:843','tests/hr-attendance.test.ts:1704'),
'ATT-010':item(p,'服务测试覆盖工头有效日期和工地权限；真实派工变更与历史访问的完整界面未验。',ops,'tests/hr-operations.test.ts:649'),
'ATT-011':item(p,'存在工时批量模块；本轮未从页面验证模板、逐人例外及断线恢复全流程。','tests/hr-time-batch-integration.test.ts','src/modules/hr/operations/time-commands.ts'),
'ATT-012':item(u,'已有批量工时集成测试文件；本轮并未执行其全批冲突、重试和整批原子性断言，不能从单条幂等推断。','tests/hr-time-batch-integration.test.ts'),
'ATT-013':item(p,'服务测试验证只有审核人可作废已提交/批准工时，并保护工资已采用来源；所有已结算工时变动调整链仍不足。',ops,pay,'tests/hr-operations.test.ts:885','tests/hr-payroll-settlement.test.ts:1235'),
'ATT-014':item(p,'工资来源快照与变更保护在隔离测试通过；已采用数量变化的所有跨期调整仍未完成。',pay,'tests/hr-payroll-settlement.test.ts:241','tests/hr-payroll-settlement.test.ts:1235'),
'ATT-015':item(p,'代码有日期/工地查询及事件位置与附件详情；部门职位、多月组合、照片列表和规模尚需用户端验证。','src/blocks/hr/attendance-workspace/events.tsx:86','src/blocks/hr/attendance-workspace/event-evidence.tsx:96'),
'ATT-016':item(p,'服务模拟离线重放、事件时间和幂等；真实手机长休眠/重启及Web离线持久采集未验。',log,'tests/hr-attendance.test.ts:301','tests/hr-attendance.test.ts:338'),
'ATT-017':item(g,'同日跨工地时间重叠有服务守卫；独立交通段及带薪休息资格/计费未找到完整模型。',ops,'tests/hr-operations.test.ts:751'),
'SHR-001':item(p,'隔离测试覆盖班次发布与历史版本冻结；复制、停用的所有用户入口未验。',log,'tests/hr-scheduling.test.ts:212'),
'SHR-002':item(p,'计算覆盖休息、跨夜及公假分类；图示独立半天类型和所有每餐组合未逐一验。',log,'tests/hr-scheduling-calculation.test.ts:389','tests/hr-scheduling-calculation.test.ts:428'),
'SHR-003':item(p,'计算测试验证宽限仅改异常标识且不直接扣工资；客户实际政策资格和合法性仍需确定。',log,'tests/hr-scheduling-calculation.test.ts:299'),
'SHR-004':item(p,'隔离计算覆盖早/晚加班独立规则、最短时间和取整；客户加班授权规则与所有边界条件未全部验。',log,'tests/hr-scheduling-calculation.test.ts:216','tests/hr-scheduling-calculation.test.ts:257','tests/hr-scheduling-calculation.test.ts:272'),
'SHR-005':item(p,'计算测试覆盖固定/实际休息组合和避免重叠重复扣除；指定餐卡编号及每餐缺卡策略未全面配置。',log,'tests/hr-scheduling-calculation.test.ts:100','tests/hr-scheduling-calculation.test.ts:115'),
'SHR-006':item(p,'计算区分正常、休息日和公假；任意加班档别名、固定金额及法定适用引擎未完整证明。',log,'tests/hr-scheduling-calculation.test.ts:389','tests/hr-scheduling-calculation.test.ts:416'),
'SHR-007':item(u,'宽限不直接自动扣薪有测试；迟到抵加班、公假抵消的公司授权及合法示例尚无本轮验收。',log,'tests/hr-scheduling-calculation.test.ts:299'),
'SHR-008':item(p,'计算测试覆盖最大工时警告不截断与考勤工时上限；提示/阻止策略和各审批规则仍待客户验收。',log,'tests/hr-scheduling-calculation.test.ts:541','tests/hr-attendance.test.ts:1340'),
'SHR-009':item(p,'隔离服务覆盖发布版本、重叠竞争及范围；团队/工地全部优先级、复制周期和客户冲突策略仍待验。',log,'tests/hr-scheduling.test.ts:274','tests/hr-roster.test.ts:231'),
'SHR-010':item(p,'隔离排班测试覆盖生成、审核发布、技能撤销、休息冲突和不覆盖人工锁定；受求解规模及预算约束，并非无限优化。',log,'tests/hr-roster-planning.test.ts:128','tests/hr-roster-planning.test.ts:267','tests/hr-roster-planning.test.ts:722'),
'SHR-011':item(p,'工时数量和津贴政策代码存在；次数、日、小时、固定四类客户费率生效及截图每项资格未在本次用例全覆盖。','src/modules/hr/work-quantities/math-allowances.ts','src/modules/hr/work-quantities/policies.ts'),
'SHR-012':item(p,'计划测试覆盖锁定及失效预览、人工占用保护；批量更新排除日期、影响人数日展示及所有已结算历史情形需专项验。',log,'tests/hr-roster-planning.test.ts:267','tests/hr-roster.test.ts:429')}
assert len(rows)==29
for c in rows.values():
 for e in c['evidence']:
  path=e.rsplit(':',1)[0] if ':' in e and e.rsplit(':',1)[1].isdigit() else e
  assert Path(path).is_file(),e
out.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Recorded 29 attendance and shift checkpoint assessments.')
