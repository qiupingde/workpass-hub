export const workLimitErrors: Record<string, string> = {
  'The operation was committed, but its receipt could not be read. Retry the same request.':
    '操作已提交，但暂时无法读取回执。请保持原请求内容重试，避免重复新增。',
  'Company work limits would be exceeded. Review the limits or request an exception.':
    '将超过公司配置的工时上限。请查看累计情况或申请一次性例外。',
  'Work-limit policy, input or source changed. Create a new evaluation.':
    '工时上限策略、输入或来源已变化，请重新创建评估。',
  'Work-limit policy changed. Refresh before saving or publishing.':
    '工时上限策略已变化，请刷新后再保存或发布。',
  'Work-limit policy not found.': '找不到该工时上限策略。',
  'Work-limit evaluation not found.': '找不到该工时上限评估，或你已无权查看。',
  'Work-limit exception not found.':
    '找不到该工时上限例外申请，或你已无权查看。',
  'Work-limit receipt not found.': '找不到该工时上限操作回执。',
  'Only the evaluation requester may request an exception.':
    '只有该评估的申请人可以发起例外申请。',
  'You cannot approve or reject your own work-limit exception.':
    '不能审批自己发起或涉及本人工时的例外申请。',
  'Only the requester may cancel this work-limit exception.':
    '只有申请人可以取消该工时上限例外申请。',
  'A work-limit operation needs 1 to 64 distinct timesheets.':
    '单次完整操作须包含 1 至 64 条不同的工时记录，不能拆分执行同一来源。',
  'Invalid work-limit scope.': '工时上限查询范围无效。',
  'Unknown work-limit view.': '不支持此工时上限视图。',
  'Unknown work-limit action.': '不支持此工时上限操作。',
  'Unknown work-limit policy action.': '不支持此工时上限策略操作。',
  'Choose an explicit week start from 0 to 6':
    '请明确选择每周起始日（0 为周日，6 为周六）。',
  'Invalid enforcement stage': '工时上限生效阶段无效。',
  'Invalid work-limit window': '工时上限累计窗口无效。',
  'Invalid work-limit source window': '工时上限来源日期范围无效。',
  'The work-limit window exceeds the supported calendar':
    '该累计窗口超出支持的日历日期范围。',
  'A canonical timesheet cannot exceed one business day':
    '单条规范工时不能超过一个自然日。',
  'Timesheet minutes must be whole nonnegative minutes':
    '工时须为非负整数分钟。',
  'A timesheet may occur only once per unit':
    '同一原子单元不能重复包含相同工时记录。',
  'A timesheet identity, person and date cannot change':
    '已有工时记录的编号、人员及日期不能更改。',
};
