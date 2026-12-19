/** Fixed server messages; private user-provided reasons are never translated. */
export const holidayObservanceErrors: Record<string, string> = {
  'Personal calendar changed. Preview again before continuing.':
    '个人公假日期或预览来源已变化，请重新预览后再继续。',
  'Personal holiday record not found.': '找不到当前账户可读取的个人公假记录。',
  'Personal holiday receipt not found.':
    '找不到当前账户可读取的个人公假操作回执。',
  'Personal holiday source not found.': '找不到该员工或公假发生项。',
  'Personal holiday access denied.': '你没有读取个人公假的权限。',
  'Select a supported personal holiday date range.':
    '请选择受支持的个人公假日期范围。',
  'Personal holiday impacts exceed 5000 records. Select a narrower change.':
    '相关影响记录超过 5000 条，请缩小本次变更范围。',
  'Personal holiday dates have adopted records. Resolve them before continuing.':
    '相关日期已有采用记录，请先处理后再变更公假日期。',
  'Personal holiday dates have conflicts or adopted records. Resolve them before continuing.':
    '相关公假日期存在冲突或已采用记录，请处理后重新预览。',
  'Resolve personal holiday observations before changing these calendar dates.':
    '这些日期已有个人公假安排，请先处理相关安排再修改公司日历。',
  'The public-holiday component is already adopted and cannot be changed.':
    '公假权益组件已有采用记录，不能直接变更。',
  'Select a current published public-holiday entitlement component.':
    '请选择当前已发布的公假权益组件。',
  'This public-holiday component has already been selected.':
    '同一公假权益组件已被选择，不能重复采用。',
  'Only a current confirmed observation needs a cancellation preview.':
    '仅当前已确认的个人公假安排需要取消预览。',
  'A personal holiday draft cannot change its employee, occurrence or replacement identity.':
    '个人公假草稿不能更换员工、公假发生项或被替代记录。',
  'This personal holiday state cannot perform the requested action.':
    '当前个人公假记录状态不支持该操作。',
  'Personal calendar sources conflict. Contact HR before submitting leave.':
    '个人公假日型来源冲突，请联系 HR 处理后再提交请假。',
  'Personal holiday calendar sources conflict. Ask HR to resolve them before continuing.':
    '个人公假日型来源冲突，请联系 HR 处理后再继续。',
  'The personal holiday source for this time entry changed. Recalculate the attendance source before submitting or approving it.':
    '这份工时采用的个人公假来源已变化，请重新计算考勤来源后再提交或批准。',
  'Unknown personal holiday action.': '不支持该个人公假操作。',
  'Unknown personal holiday view.': '不支持该个人公假查询。',
};
