export const leaveManagementErrors: Record<string, string> = {
  'Leave approval tasks are inconsistent. Contact HR.':
    '请假审批任务记录不一致，请联系人事核查。',
  'Approved leave has inconsistent segments. Resolve the leave record before calculating the schedule.':
    '已批准请假的时间段不一致，请先核对请假记录再计算排班。',
  'Approved leave overlaps this attendance or its time segments need review. Contact HR before approving attendance.':
    '已批准请假与考勤重叠，或请假时间段需要核对。请在批准考勤前联系 HR。',
  'Leave time segments are incomplete or inconsistent. Contact HR to review the request.':
    '请假时间段不完整或不一致，请联系 HR 核对申请。',
  'Employee employment is not active.':
    '当前雇佣关系未生效或已结束，请联系 HR。',
  'Employee employment changed. Reload and try again.':
    '雇佣状态已变化，请刷新后重试。',
  'Medical proof is required before final approval.':
    '最终批准前必须提交病假证明。',
  'This leave policy does not apply to you.': '此假期政策不适用于您。',
  'Confirmed employment must cover the requested leave dates.':
    '确认的雇佣记录必须覆盖申请日期。',
  'The policy waiting period has not been completed for these dates.':
    '申请日期尚未满足此政策的入职等待期。',
  'Policy eligibility references an unavailable company attribute.':
    '资格规则引用了本公司不可用的员工、部门或岗位。',
  'Employment changed. Preview again before continuing.':
    '雇佣记录已变化，请重新预览。',
  'Applicant details or policy eligibility changed. Preview again before continuing.':
    '员工资料或假期资格已变化，请重新预览。',
  'Annual grant requires employment covering the full year; contact HR about an explicit adjustment.':
    '年度自动全额授予需要雇佣记录覆盖整年；如需调整请联系人事。',
  'Applicant details changed. Preview again before continuing.':
    '申请员工资料已变更，请重新预览后继续。',
  'Applicant details or workflow changed. Preview again before continuing.':
    '申请员工资料或流程已变更，请重新预览后继续。',
  'Approval candidates changed. Preview again before continuing.':
    '可审批人员已变更，请重新预览后继续。',
  'An applicant condition references an unavailable company attribute.':
    '申请员工条件引用了本公司不可用的资料，请调整条件。',
  'An approval stage has no eligible company approver. Configure approvers before publishing.':
    '某个审批阶段没有符合条件的公司审批人，请配置审批人后再发布。',

  'Employment changed during accrual. Refresh and try again.':
    '累计期间雇佣记录已变更，请刷新后重新计算。',
  'Every explicitly specified approver must remain eligible and cannot be the applicant.':
    '明确指定的每位审批人都必须仍然有效，且不能是申请人本人。',
  'Approved attendance overlaps this leave. Void or correct the conflicting attendance before approval.':
    '已批准工时与本次请假重叠，请先作废或更正冲突工时再批准。',
  'Approved leave overlaps this attendance. Resolve the leave or correct the attendance interval before approval.':
    '已批准请假与本次工时重叠，请先处理请假或更正工时时段再批准。',
  'Leave configuration changed. Refresh and try again.':
    '假期配置已变更，请刷新后重试。',
  'Calendar timezone must match the company timezone.':
    '日历时区须与公司时区一致。',
  'Unknown leave management action.': '不支持此假期管理操作。',
  'Unknown leave management view.': '不支持此假期管理视图。',
  'Policy code cannot change across revisions.':
    '同一政策的不同版本不能更改政策代码。',
  'Policy code already belongs to another policy.':
    '该政策代码已被其他政策使用。',
  'Only the final route may be unconditional.':
    '只有最后的兜底分支可以在不限制申请人和时长时匹配全部假别。',
  'Only an unchanged draft can be published.':
    '只能发布未发生变更的草稿，请刷新后重试。',
  'Every specified approver must be an active company member.':
    '指定审批人必须是本公司的有效成员。',
  'You cannot read another employee leave balance.':
    '你无权查看其他员工的假期余额。',
  'Select a current published leave policy.': '请选择当前已发布的假期政策。',
  'Leave balance changed. Refresh and try again.':
    '假期余额已变更，请刷新后重试。',
  'A nonzero minute adjustment is required.': '调整分钟数不能为零。',
  'Confirm employment start date before monthly accrual, or grant minutes manually.':
    '按月累计前须确认雇佣起始日期，也可由 HR 手工授予分钟额度。',
  'Adjustment cannot reduce balance below reserved and used leave.':
    '调整后的额度不能少于已预占和已使用的假期。',
  'Insufficient leave balance.': '假期可用余额不足。',
  'Leave balance was not found.': '找不到该申请关联的假期余额。',
  'Configure a published leave policy before using half-day or hourly leave.':
    '申请半天或小时假前，请先配置并发布假期政策。',
  'Select one current published policy for this leave type.':
    '请为此假别选择一项当前已发布的政策。',
  'Leave type does not match the selected policy.': '假别与所选政策不匹配。',
  'This policy does not allow the selected application unit.':
    '此政策不允许所选申请单位。',
  'Split leave into separate requests for each calendar year.':
    '跨年的请假须按自然年分别提交。',
  'Leave year must be between 2000 and 2199.':
    '请假年份须在 2000 至 2199 年之间。',
  'Half-day and hourly leave must be on one calendar date.':
    '半天或小时假只能申请同一天。',
  'Choose morning or afternoon.': '请选择上午或下午。',
  'Enter both hourly start and end times.': '请填写小时假的开始与结束时间。',
  'Hourly leave must fit inside the configured daily interval.':
    '小时假须在政策配置的日工作时段内，且结束时间晚于开始时间。',
  'The requested dates contain no chargeable working time.':
    '申请日期中没有需要扣减额度的工作时段。',
  'Publish an approval workflow before submitting policy-based leave.':
    '提交政策假期前，请先发布审批流程。',
  'No approval route matches this application.': '没有匹配本次申请的审批路径。',
  'An approval stage has no eligible non-self approver.':
    '某个审批阶段没有符合条件的非本人审批人。',
  'An approval stage exceeds 20 approvers; use an explicit user list.':
    '单阶段审批人超过 20 人，请改用指定人员名单。',
};
