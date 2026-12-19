export const timeBatchErrors: Record<string, string> = {
  'Approved payroll protects these employee dates. Resolve payroll before changing time.':
    '这些员工日期已有核定工资保护；请先处理对应工资再调整工时。',
  'Time batch changed. Refresh and try again.':
    '批次或执行单元已变化，请刷新后重试。',
  'Time batch not found.': '未找到可访问的工时批次。',
  'Time batch unit not found.': '未找到该执行单元。',
  'Time batch item not found.': '未找到该批次明细。',
  'This batch item is no longer available.': '该项目已超出当前可访问范围。',
  'Complete the template or all item values before saving.':
    '请补齐公共模板或该员工的全部工时字段后再保存。',
  'Work minutes must match a valid same-day interval and break.':
    '正常与加班分钟须等于有效同日时段扣除休息后的分钟数。',
  'Generated time changed. Refresh this unit before submitting.':
    '已生成工时发生变化，请刷新该单元后再提交。',
  'Existing time overlaps this entry or duplicates its daily total.':
    '该员工已有重叠时段或重复日总量，请先核对原记录。',
  'Approved leave overlaps this time. Resolve the conflict before final approval.':
    '该工时与已批准假期重叠，请在最终审核前处理冲突。',
  'Duplicate batch employees are not allowed.': '同一批次不能重复选择员工。',
  'Selected employees are outside this site and date scope.':
    '部分员工不属于该工地日期的当前授权范围。',
  'Too many employees. Narrow the selection before creating a batch.':
    '人数超过批次上限，请缩小范围后重新创建。',
  'Excluded employees must belong to the selected candidate set.':
    '排除人员必须属于此次候选范围且不能重复。',
  'Select at least one employee.': '请至少选择一名员工。',
  'No batch changes were provided.': '没有可保存的批次更改。',
  'Duplicate batch items are not allowed.': '同次更新不能重复包含相同项目。',
  'Generated time must be edited in its original record.':
    '已生成的工时请在原记录详情中修改。',
  'Generated time is unavailable.': '原工时记录不可用。',
  'Only draft time can be submitted.': '只有草稿工时可以提交。',
  'This unit has no included employees.': '该单元没有待处理员工。',
  'Complete the whole batch preview first.': '请先完成全部批次预览。',
  'This unit already has generated time.': '该单元已有工时，不可重复生成。',
  'Time batch receipt is outside your current scope.':
    '该回执项目已超出当前权限范围。',
  'Unknown time batch view.': '不支持的批次查询。',
  'Unknown time batch action.': '不支持的批次操作。',
  'Invalid batch status filter.': '批次列表仅支持活动或已取消状态筛选。',
  'This unit has generated time. Its excluded slots are locked; create another batch for additional employees.':
    '该单元已生成工时，原排除位置已锁定；新增人员请另建批次。',
};
