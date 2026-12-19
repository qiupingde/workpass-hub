export const workQuantityErrors: Record<string, string> = {
  'Quantity statement scope changed. Refresh and try again.':
    '计量单授权范围已变化，请刷新后重试。',
  'Quantity inputs or sources changed. Recalculate before continuing.':
    '计量输入或来源已变化，请重新计算后继续。',
  'Quantity policy changed. Refresh before saving or publishing.':
    '计量政策已变化，请刷新后再保存或发布。',
  'Quantity sources already belong to a confirmed statement or conflict with its stacking rules.':
    '这些来源已用于已确认计量单，或与其叠加规则冲突。请替代原单或先处理冲突。',
  'Quantity policy not found.': '找不到该计量政策。',
  'Quantity statement not found.': '找不到该计量单，或你已无权查看。',
  'Quantity employee not found.': '找不到该公司的员工。',
  'Quantity receipt is not available in your current scope.':
    '当前权限不能读取此计量操作回执。',
  'A quantity policy code cannot change within its version chain.':
    '同一计量政策版本链不能修改政策代码。',
  'This quantity policy code already has a version chain.':
    '该政策代码已有版本链，请从原政策创建新版本。',
  'A new quantity policy version cannot take effect before its published predecessor.':
    '新政策版本的生效日不能早于前一个已发布版本。',
  'Quantity policy examples do not match the configured formula.':
    '政策算例的期望结果与配置公式不一致。',
  'Deactivation cannot precede the quantity policy effective date.':
    '停用日期不能早于政策生效日期。',
  'Unknown quantity policy action.': '不支持此计量政策操作。',
  'Unknown quantity statement action.': '不支持此计量单操作。',
  'Unknown work-quantity action.': '不支持此工时计量操作。',
  'Unknown work-quantity view.': '不支持此工时计量视图。',
  'Invalid confirmed-only filter.': '已确认历史筛选参数无效。',
  'Quantity statement changed. Refresh and try again.':
    '计量单已变化，请刷新后重试。',
  'Quantity output is too large. Select a narrower period or fewer active policies.':
    '计量结果过大，请缩短期间或减少同时适用的政策。',
  'Resolve quantity blockers and configure applicable policies before creating a statement.':
    '请先处理计量阻断问题并配置适用政策，再创建计量单。',
  'You cannot confirm your own quantity statement.':
    '不能确认绑定本人的计量单，请由其他有权限的 HR 确认。',
  'Select a narrower quantity period or reduce active policies.':
    '来源或政策数量超限，请缩短计量期间或减少适用政策。',
  'Select a narrower quantity source period.':
    '详细考勤来源过多，请缩短计量期间。',
  'Approved quantity sources exceed one calendar day. Reconcile overlapping time first.':
    '同日已批准工时超过一天，请先核对重叠工时。',
  'Invalid quantity date range.': '计量日期范围无效。',
  'Policy effective dates are reversed': '政策结束日期不能早于开始日期。',
  'Publication requires explicit applicability and expected examples':
    '发布前必须填写适用说明及带期望结果的算例。',
  'Adjustment steps and source metrics must be distinct':
    '调整步骤与来源指标不能重复。',
  'Publication requires adjustment steps': '发布调整政策前必须配置步骤。',
  'Late or early departure offsets cannot target normal time, which already excludes unworked minutes':
    '迟到或早退抵扣不能指向正常工时，正常工时本已不含未工作的分钟。',
  'Adjusted quantities require a complete business-day basis':
    '调整后数量必须使用完整业务日口径，不能自行拆分到工地或会话。',
  'Session occurrences use verified approved session work minutes':
    '会话次数只能使用已验证且已批准的完整会话工时。',
  'Fixed monthly quantities cannot be multiplied per site':
    '固定月度数量不能按工地重复计份。',
  'Quantity source dates and real sessions must be unique':
    '计量来源日期和实际会话不能重复。',
  'Canonical sources must be distinct and bounded':
    '规范工时来源必须唯一且在数量上限以内。',
  'Canonical site totals must match the complete day':
    '各工地分钟合计必须与完整日总量一致。',
  'Invalid canonical source day': '规范工时来源日期或分钟总量无效。',
  'This allowance contains translated labels. Upgrade the editor before changing it.':
    '此津贴包含多语言名称，请先升级编辑器再修改。',
};
