/** Fixed application errors only. Never interpolate private payroll or source data. */
export const payrollSettlementErrors: Record<string, string> = {
  'Legacy payroll approval evidence is unavailable or inconsistent. Review the original records before payment.':
    '旧工资审批依据缺失或不一致，付款前请核对原始记录。',
  'Bank batch items are unavailable or inconsistent.':
    '银行批次明细缺失或不一致，请核对后重试。',
  'Historical payroll lines are unavailable. Please review the original records.':
    '历史工资明细不可用，请核对原始记录。',
  'Payroll coverage filter requires a client update.':
    '工资覆盖月份筛选需要更新客户端。',
  'Translated payroll labels require a payroll window.':
    '工资项目翻译需要使用新版工资期间。',
  'This payroll contains translated labels. Upgrade the payroll editor before changing it.':
    '此工资包含项目译名，请升级工资编辑器后再修改。',
  'Payroll receipt requires review.': '工资回执异常，请联系工资管理员核查。',
  'Batch receipt requires review.':
    '工资批次回执与记录不一致，请联系工资管理员核查后再重试。',
  'Payment record is inconsistent. Review payment records.':
    '付款记录存在不一致，请核对付款记录。',
  'Payment review changed.': '付款复核已变更，请刷新并核对记录。',
  'Payment review is unavailable.': '无权处理此付款复核或记录不可用。',
  'Payment review is unavailable or changed.': '付款复核不可用或已变更。',
  'Payment review settings changed.': '付款复核设置已变更，请刷新后核对。',
  'Resolve pending payment reviews before disabling.':
    '请先处理待审付款，再关闭复核。',
  'Payroll is unavailable or changed.': '工资记录不可用或已变更，请重新核对。',
  'Independent payment review is required.': '此付款需要独立复核。',
  'Currency mismatch or unsupported currency. Review payment records.':
    '币种不一致或暂不支持，请核对付款记录。',
  'Transaction date cannot be in the future.': '交易日期不能晚于今天。',
  'Company time zone is invalid. Contact an administrator.':
    '公司时区配置无效，请联系管理员。',
  'Company time zone changed. Refresh and try again.':
    '公司时区已变更，请刷新后重试。',
  'This payroll uses an explicit date window. Upgrade to a client that supports payroll windows.':
    '这份工资使用明确日期范围，请升级到支持工资期间的客户端。',
  'Another regular payroll covers these actual dates. Resolve the existing payroll first.':
    '这些实际日期已被另一份常规工资覆盖，请先处理已有工资。',
  'The saved payroll window definition cannot change. Void the draft before creating a different window.':
    '已保存的工资期间不能修改，请作废草稿后再新建不同期间。',
  'This payroll has a later monthly component allocation. Reverse later unpaid windows first.':
    '这份工资之后还有同月项目分配，请先按逆序作废后续未付款工资。',
  'Monthly payroll rounding sources changed. Preview again before continuing.':
    '月内累计舍入来源已变化，请重新试算后再继续。',
  'Monthly payroll allocation history is unavailable or invalid.':
    '月内工资分配历史缺失或不一致，请联系财务核查。',
  'Window payroll components must belong to one natural month.':
    '每个工资分配项目必须属于一个实际自然月。',
  'Payroll window not found.': '找不到当前账户可读取的工资期间。',
  'Unknown payroll window action.': '不支持该工资期间操作。',
  'Payroll inputs or sources changed. Preview again before continuing.':
    '工资输入或来源已变化，请重新试算后再继续。',
  'Payroll visibility or payment state changed. Refresh before reading.':
    '工资公开状态或付款状态已变化，请刷新后再查看。',
  'Payroll policy changed. Refresh before saving or publishing.':
    '工资政策已变化，请刷新后再保存或发布。',
  'Payroll policy not found.': '找不到当前账户可读取的工资政策。',
  'Select the current published payroll policy or an existing draft for this employee.':
    '请选择该员工当前已发布的工资政策或已有草稿。',
  'A new payroll policy cannot take effect before its published predecessor.':
    '新工资政策的生效日期不能早于上一已发布版本。',
  'Payroll sources or rules require attention. Preview the payroll before continuing.':
    '工资来源或规则有待处理，请先试算并处理阻断项。',
  'The payroll creator and beneficiary cannot approve this payroll.':
    '工资创建者和领薪员工本人不能批准这份工资，请由其他有权限的人员审核。',
  'Whoever edited this payroll or reserved its advance recovery cannot approve it.':
    '编辑过这份工资明细或为其预留预支抵扣的人员不能批准它，请由其他有权限的人员审核。',
  'The author of the current payroll calculation cannot approve this payroll.':
    '当前工资计算版本由您生成或刷新，您不能批准这份工资，请由其他有权限的人员审核。',
  'The author of the current adjustment calculation cannot approve this adjustment.':
    '当前工资调整计算版本由您生成或刷新，您不能批准这项调整，请由其他有权限的人员审核。',
  'Another regular payroll already exists for this person and month. Resolve the existing payroll first.':
    '该员工本月已有常规工资，请先处理已有工资，避免重复结算。',
  'Use the source payroll workflow for this operation.':
    '这份工资按业务来源核算，请在工资结算工作台完成此操作。',
  'A confirmed payroll quantity source changed. Reconfirm the quantity statement before continuing.':
    '已确认的计薪数量来源已变化，请重新确认计量单后再继续。',
  'Select confirmed payroll quantity statements for this employee.':
    '请选择属于该员工的已确认计量单。',
  'Only the current approved source payroll can be published.':
    '只能发布当前已批准且按业务来源核算的工资。',
  'The payroll publication changed. Refresh before publishing.':
    '工资公开状态已变化，请刷新后再发布。',
  'This payroll cannot be acknowledged.':
    '这份工资当前不能确认已阅，请刷新其发布状态。',
  'Only unpaid source payroll without bank reservations can be voided or reopened.':
    '只有尚未付款且没有银行预留的来源工资，才能作废或重开。',
  'Current payroll sources are blocked. Void this payroll, resolve its sources, then create a new draft.':
    '当前工资来源存在阻断项。请先作废原工资、处理来源，再创建新草稿。',
  'Approved payroll must be resolved before approving or revoking leave in its adopted dates.':
    '相关日期的工资已经批准，请先处理工资，再批准或撤销这些日期的请假。',
  'Choose a payroll read scope.': '请选择本人或管理工资范围。',
  'Payroll employee not found.': '找不到当前公司中的工资员工。',
  'Payroll record not found.': '找不到当前账户可读取的工资记录。',
  'Payroll publication not found.': '找不到当前账户可读取的工资发布记录。',
  'Payroll calculation not found.': '找不到当前账户可读取的工资计算版本。',
  'Payroll receipt not found.': '找不到当前账户可读取的工资操作回执。',
  'Payroll allocation not found.': '找不到该预支抵扣记录。',
  'Payroll snapshot is unavailable or invalid.':
    '工资核定快照缺失或无效，请联系财务核查。',
  'Payroll snapshot does not match settlement.':
    '工资核定快照与结算记录不符，请联系财务核查。',
  'Payroll snapshot totals are inconsistent.':
    '工资核定快照的金额不一致，请联系财务核查。',
  'Payroll sources exceed the supported capacity.':
    '工资来源数量超过当前支持范围，请核对并整理来源。',
  'Payroll output exceeds the supported capacity. Reduce the source set.':
    '工资核算结果超过当前支持容量，请整理来源后重试。',
  'Leave snapshot sources exceed the supported capacity.':
    '工资条假额快照的来源数量超过当前支持范围，请联系 HR 核查。',
  'Leave ledger quantity exceeds the supported exact range.':
    '假额流水数量超过精确计算范围，请联系 HR 核查。',
  'Invalid payroll date range.': '工资日期范围无效。',
  'Payroll search is too long.': '工资搜索内容过长，请缩短关键词。',
  'Unknown payroll settlement action.': '不支持该工资结算操作。',
  'Unknown payroll settlement view.': '不支持该工资结算查询。',
  'Unknown payroll policy action.': '不支持该工资政策操作。',
  'Unknown payroll section.': '不支持该工资明细查询。',
};
