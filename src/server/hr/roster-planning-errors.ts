export const rosterPlanningErrors: Record<string, string> = {
  'A candidate is inactive and cannot receive a new assignment.':
    '候选员工已停用，不能新增排班。',
  'A candidate lacks the required worksite assignment for the full duty span.':
    '候选员工的工地派工未覆盖整个班次时段。',
  'A candidate lacks a required active skill qualification for the full duty span.':
    '候选员工所需的有效技能资格未覆盖整个班次时段。',
  'A candidate date is reserved by an existing rest, unassigned source or day lock.':
    '候选日期已由休息、明确未安排来源或日期锁保留。',
  'A candidate has incomplete or conflicting schedule context needed by a constraint.':
    '候选员工的约束所需排班上下文缺失或存在冲突。',
  'A candidate duty overlaps approved leave during its planned working intervals.':
    '候选班次的计划工作时段与已批准请假重叠。',
  'An existing fixed duty does not match the required worksite and exact shift.':
    '已有固定班次与需求的工地或指定班次版本不符。',
  'A candidate already occupies a slot or a fixed duty on this business date.':
    '候选员工在该业务日期已占用一个需求名额或已有固定班次。',
  'A candidate duty overlaps another duty, including its breaks and overnight span.':
    '候选班次与另一班次重叠；休息及跨夜时段也计入占用。',
  'A candidate choice does not meet the configured minimum rest between duty spans.':
    '候选安排不满足所配置的班次之间最短休息时间。',
  'A candidate choice exceeds the configured consecutive working calendar days.':
    '候选安排超过所配置的连续工作自然日上限。',
  'A candidate choice exceeds the configured daily planned net-minute limit.':
    '候选安排超过所配置的每日计划净工作分钟上限。',
  'A candidate choice exceeds the configured weekly planned net-minute limit.':
    '候选安排超过所配置的每周计划净工作分钟上限。',
  'A candidate choice exceeds the configured monthly planned net-minute limit.':
    '候选安排超过所配置的每月计划净工作分钟上限。',
  'Planning sources changed. Refresh and generate the suggestion again.':
    '排班来源已变化，请刷新并重新生成建议。',
  'This roster plan is managed by its planning run.':
    '此排班计划由自动排班建议管理，请从对应建议审核和发布。',
  'Planning range must cover 1 to 31 days.': '规划日期范围必须为1至31天。',
  'Planning data exceeds the supported size. Reduce the problem size.':
    '规划数据超过支持的大小，请缩小问题范围。',
  'Planning run not found.': '找不到该排班建议，或你已无权查看。',
  'Planning receipt not found.': '尚未找到该排班操作回执。',
  'Planning forecast not found.': '找不到该排班预测。',
  'Planning roster plan not found.': '找不到该建议关联的排班计划。',
  'Planning record is not available in your current scope.':
    '当前授权范围不能查看该排班记录。',
  'Planning skill not found.': '找不到该技能。',
  'Planning skill code already exists.': '该技能代码已存在。',
  'Planning qualification not found.': '找不到该员工技能资格。',
  'Qualification end date precedes its start.':
    '技能资格结束日期不能早于开始日期。',
  'Planning qualification source not found in this company.':
    '找不到本公司对应的员工或技能资格来源。',
  'A qualification cannot be rebound to another employee or skill.':
    '不能将已有资格改绑其他员工或技能。',
  'Only active people, skills and qualifications can be edited.':
    '仅可编辑有效员工、技能和资格的记录。',
  'Qualification dates overlap an active record.':
    '资格日期与另一条有效记录重叠。',
  'The qualification was already revoked.': '该技能资格已撤销。',
  'Planning profile not found.': '找不到该排班约束配置。',
  'Only a planning profile draft can be published.':
    '只有排班约束草稿可以发布。',
  'Describe the company applicability before publishing a planning profile.':
    '发布前请填写该排班约束适用于本公司的说明。',
  'Select a published planning profile.': '请选择已发布的排班约束版本。',
  'Planning demands must fall within the run dates.':
    '人员需求日期必须位于本次规划范围内。',
  'A planning run supports at most 100 employees.':
    '一次排班规划最多支持100名员工。',
  'The complete planning selection must contain 1 to 100 active employees.':
    '完整固定名单必须包含1至100名有效员工。',
  'A planning demand has an unavailable site, skill or published working shift.':
    '人员需求中的工地、技能或已发布工作班次不可用。',
  'Existing planning sources violate a configured constraint.':
    '已有排班来源违反所配置的约束，请先处理原安排或明确调整配置。',
  'There are insufficient eligible employees for this demand.':
    '此项需求没有足够的合资格员工。',
  'The planning search budget was reached. This is not proof of infeasibility.':
    '已达到排班搜索预算；这不代表已证明无解。',
  'No complete assignment satisfies the fixed planning problem.':
    '没有完整安排能满足本次固定需求与约束。',
  'The planning problem contains invalid or unsupported inputs.':
    '排班问题包含无效或暂不支持的输入。',
  'Existing schedules already fulfil this demand. No new schedule needs publication.':
    '已有排班已满足需求，无需发布新的安排。',
  'Only a complete, current planning suggestion with new assignments can be reviewed or published.':
    '只有完整、来源有效且包含新增安排的建议才能审核或发布。',
  'The planning suggestion no longer passes validation.':
    '该排班建议已无法通过校验，请重新生成。',
  'Generate a new planning suggestion before review.':
    '审核前请先生成新的排班建议。',
  'Review the current planning suggestion before publication.':
    '发布前请明确审核当前排班建议。',
  'Unknown planning action.': '不支持此排班操作。',
  'Unknown planning read view.': '不支持此排班查询。',
  'Unknown planning catalog command.': '不支持此技能或约束操作。',
  'Unknown planning catalog view.': '不支持此技能或约束查询。',
};
