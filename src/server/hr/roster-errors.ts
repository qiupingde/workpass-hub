export const rosterErrors: Record<string, string> = {
  'Roster changed. Refresh and preview again.':
    '排班来源或版本已变化，请刷新并重新预览。',
  'Roster range must cover 1 to 366 days.': '排班日期范围须为 1 至 366 天。',
  'Roster plan not found.': '未找到可访问的排班计划。',
  'Roster receipt not found.':
    '未找到可访问的排班操作回执，请保留原请求后重试。',
  'Select a source matching the roster source kind.':
    '请选择与排班来源类型相符的团队或工地。',
  'Roster team not found.': '未找到该公司的排班团队。',
  'Approved payroll protects this roster date. Resolve payroll before changing the schedule.':
    '该日期所在月份已有核定工资，请先处理工资后再调整排班。',
  'Submitted or approved time protects this roster date. Resolve the time record before changing the schedule.':
    '该日期已有已提交或已批准工时，请先处理工时后再调整排班。',
  'An attendance-derived time draft protects this roster date. Void or resolve the draft before changing the schedule.':
    '该日期已有考勤生成的工时草稿，请先作废或处理草稿后再调整排班。',
  'A manual time draft exists. Changing the schedule will not change its minutes.':
    '该日期已有手工工时草稿；调整排班不会修改草稿中的分钟数。',
  'Adopted time or approved payroll protects this roster date. Refresh and resolve the protected records.':
    '该日期的工时或核定工资受到保护，请刷新并先处理相关记录。',
  'Manage this assignment through its published roster source.':
    '请通过其已发布排班计划管理此安排。',
  'This roster date is locked. Unlock it with a reason before editing.':
    '该排班日期已锁定，请先填写理由并解锁后再修改。',
  'Roster sources conflict at the highest priority. Replace the source explicitly.':
    '最高优先级存在多个排班来源，请明确选择要替换的来源。',
  'Roster shifts overlap across adjacent business dates.':
    '相邻业务日期的班次时段重叠，请调整跨夜安排。',
  'Roster member dates are invalid.': '团队成员的生效日期范围无效。',
  'A roster member cannot be rebound to another team or employee.':
    '已有团队成员记录不能改绑到其他团队或员工。',
  'An active team and employee are required.':
    '新增有效成员需要启用的团队和员工档案。',
  'Roster membership dates overlap.': '该员工在同一团队的有效成员日期重叠。',
  'Only a published roster source can be withdrawn.':
    '只能撤下已发布的排班来源。',
  'Explicit unassigned dates require a day override.':
    '明确未安排的日期必须作为人员日例外。',
  'Selected employees are outside this roster source and date scope.':
    '部分员工不符合该排班来源及日期范围，请核对固定名单。',
  'Select between 1 and 1000 eligible employees.':
    '请选择 1 至 1000 名符合条件的员工。',
  'A roster plan must contain 1 to 5000 person-days. Split the plan explicitly.':
    '一个排班计划须包含 1 至 5000 个人员日期，请明确拆分超出的计划。',
  'The captured employee is no longer eligible on this date. Review the fixed selection.':
    '固定名单中的员工在该日期已不符合资格，请核对原选择。',
  'Select an enabled published shift covering the target date.':
    '请选择已启用、已发布且有效期覆盖目标日期的班次版本。',
  'A referenced roster source changed. Refresh and select the current source.':
    '引用的排班来源已变化，请刷新并选择当前来源。',
  'This date has no copyable source. Select a shift or explicitly exclude the date.':
    '该日期没有可复制来源，请指定班次或明确排除此日期。',
  'A temporary day override requires a reason.': '临时人员日例外必须填写理由。',
  'Use a day override for a partial change to a legacy range assignment.':
    '局部修改旧的日期范围安排时，请使用人员日例外。',
  'Review this roster item before publishing.': '请先核对此排班项目后再发布。',
  'Duplicate roster item updates are not allowed.':
    '同次操作不能重复更新相同排班项目。',
  'Withdrawal source references cannot be edited.':
    '撤下计划中固定的原来源引用不能修改。',
  'The roster preview is complete. Restart to refresh changed sources.':
    '整批预览已完成；若来源变化，请重新开始预览。',
  'Complete and refresh the whole roster preview before publishing.':
    '发布前请完成整批预览，并刷新已变化的来源。',
  'A roster plan with no changes cannot be published.':
    '没有实际来源变化的排班计划不能发布。',
  'Roster lock already has this state.': '该日期已处于请求的锁定状态，请刷新。',
  'Roster source not found.': '未找到可访问的排班来源。',
  'Unknown roster view.': '不支持此排班视图。',
  'Unknown roster action.': '不支持此排班操作。',
};
