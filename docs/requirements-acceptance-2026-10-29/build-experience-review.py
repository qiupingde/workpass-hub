import json
from pathlib import Path
out=Path('docs/requirements-acceptance-2026-10-29/experience-review.json')
notice='docs/requirements-acceptance-2026-10-29/evidence/notifications-tests-20261029.tap'
attendance='docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap'
agent='docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap'
def item(status,note,*paths):return {'status':status,'note':note,'evidence':list(paths)}
p='部分验证';g='存在缺口';u='待验证';ext='待外部验收'
rows={
'INT-010':item(p,'本轮隔离服务测试证明发送关闭时站内收件箱仍可用；provider 请求由测试模拟，未验证真实邮件/WhatsApp送达。',notice,'tests/hr-notifications.test.ts:251'),
'INT-011':item(p,'测试覆盖模拟 WhatsApp 双阶段绑定、发送方验证、状态及失败场景；客户从零正式开通、模板审批与真实送达未验。',notice,'tests/hr-notifications.test.ts:428','tests/hr-notifications.test.ts:567'),
'UX-001':item(p,'服务测试覆盖排班候选真实分页与固定选择边界；所有旧工作台和银行选择器的500人体验尚未逐页验证。',attendance,'tests/hr-scheduling.test.ts:612','tests/hr-roster.test.ts:862'),
'UX-002':item(u,'未在本轮运行全产品5000人员与10万工时规模压力验收；排班单项分页测试不能替代全系统SLA。',attendance,'tests/hr-roster.test.ts:862'),
'UX-003':item(p,'代码有分开的财务、工资、排班和工地入口；全部关键操作的用户可用性和业务报表完整性仍需实际测试。','src/blocks/hr/workspace/navigation.tsx','src/blocks/hr/payroll-settlement-workspace.tsx','src/blocks/hr/scheduling-workspace.tsx'),
'UX-004':item(u,'本轮没有逐页面执行320–430像素宽度、字体、抽屉及表格横向溢出测试。','src/blocks/hr/workspace.tsx'),
'UX-005':item(u,'日期输入与控件已有页面代码；全后台在手机下可输入替代和触控区尺寸未逐项验。','src/blocks/hr/leave-workspace/calendar.tsx:22','src/blocks/hr/workspace/PersonnelForms.tsx'),
'UX-006':item(p,'Android资源支持多语言、页面使用日期格式化；本轮未全覆盖所有中英菜单、错误/空状态、AI和不同工资格式。','mobile/android/README.md','mobile/android/app/src/main/java/com/workpasshub/android/ui/payroll/PayrollComponents.kt:17','src/blocks/hr/payroll-settlement/common.tsx:157'),
'UX-007':item(p,'隔离服务测试覆盖考勤事件与工资申请重复请求；所有页面筛选/分页恢复、部分结果和加载状态仍需逐页用户验收。',attendance,'tests/hr-attendance.test.ts:338','tests/hr-roster.test.ts:429'),
'UX-008':item(p,'隔离服务测试覆盖所有角色的允许实体、跨公司ID与现有动作来源链接；真实多公司网页跳转和所有不存在性防泄漏组合未全验。',agent,'tests/hr-agent-matrix.test.ts:416'),
'OPS-001':item(ext,'本轮未获得客户公司/工地/工时/余额迁移模板、试导抽样或签收；既有恢复演练不能代替客户迁移验收。','docs/full-acceptance-2026-10-28/backend/restore/README.md'),
'OPS-002':item(ext,'本轮未执行客户HR、财务、工头、员工分角色培训或异常场景签收；自动化测试不等于培训完成。','docs/requirements-acceptance-2026-10-29/screenshots-review.md'),
'OPS-003':item(ext,'历史隔离恢复演练有记录；生产D1/R2、权限、监控、责任和客户交接未在本轮验收。','docs/full-acceptance-2026-10-28/backend/restore/README.md'),
'OPS-004':item(u,'截图S32是历史商业补助说明，不是功能完成或当前资格证明；本轮未开展现行政策和客户资格核验。','docs/requirements-acceptance-2026-10-29/screenshots-review.md')}
assert len(rows)==14
for c in rows.values():
 for e in c['evidence']:
  path=e.rsplit(':',1)[0] if ':' in e and e.rsplit(':',1)[1].isdigit() else e
  assert Path(path).is_file(),e
out.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Recorded 14 experience, operations and external notification boundaries.')
