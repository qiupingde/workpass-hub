/** Known attendance API errors only; device text and database diagnostics are never reflected. */
export const attendanceErrors: Record<string, string> = {
  'Automatic face attendance requires risk confirmation and a reason.':
    '启用自动人脸打卡前，请确认风险并填写原因。',
  'A multipart file upload is required.': '请使用文件上传格式提交证据。',
  'A newer attendance fence is already published.':
    '已有更新的围栏版本发布，请刷新后建立新版本。',
  'Attendance allocation requires manual review before creating drafts.':
    '工时分配或取整需要人工确认，暂不能自动生成草稿。',
  'Attendance already feeds submitted or approved records. Resolve those records before correction.':
    '该考勤已关联提交或核定记录，请先处理对应工时或工资再更正。',
  'Attendance attachment failed its integrity check.':
    '考勤证据完整性检查未通过，请联系管理员。',
  'Attendance attachment file is unavailable.': '考勤证据文件暂不可用。',
  'Attendance attachment not found.': '未找到考勤证据。',
  'Attendance attachment changed. Refresh and retry.':
    '考勤证据已变化，请刷新后重试。',
  'Attendance calculation changed. Refresh and try again.':
    '考勤计算来源已变化，请重新预览。',
  'Attendance calculation not found.': '未找到考勤计算快照。',
  'Attendance correction changed. Refresh and try again.':
    '补卡申请已被处理或更新，请刷新。',
  'Attendance correction not found.': '未找到补卡申请。',
  'Attendance day changed. Refresh and try again.': '日期记录已变化，请刷新。',
  'Attendance day not found.': '未找到日期记录。',
  'Attendance employee is unavailable.': '该员工档案不可用。',
  'Attendance event key was already used for different content.':
    '同一采集编号已有不同内容，请保留原记录并联系 HR。',
  'Attendance evidence changed. Refresh and try again.':
    '原始考勤的有效状态已变化，请刷新后重试。',
  'Attendance evidence is unavailable or already bound.':
    '考勤证据不可用或已关联其他记录。',
  'Attendance evidence must be between 1 byte and 3 MiB.':
    '证据文件不能为空，且不得超过 3 MiB。',
  'Attendance evidence parent is unavailable.':
    '证据关联的考勤或补卡申请不可用。',
  'Attendance identity changed. Sign in and review the captured employee.':
    '员工绑定已变化，请重新登录并核对采集时的员工身份。',
  'Attendance overlaps an existing timesheet. Reconcile it before creating drafts.':
    '已有工时与该考勤重叠，请先核对处理后再生成草稿。',
  'Attendance record is not available in your current scope.':
    '该考勤不在你当前有权查看的范围内。',
  'Attendance record not found.': '未找到考勤记录。',
  'Attendance session is awaiting evidence review.':
    '该考勤时段正在等待证据审核。',
  'Attendance session not found.': '未找到考勤时段。',
  'Attendance source already has a timesheet draft.':
    '该考勤来源已生成工时草稿。',
  'Attendance source changed. Refresh and try again.':
    '考勤来源已变化，请刷新后重新提交。',
  'Attendance upload key was already used for different content.':
    '同一上传编号已用于不同文件，请重新选择证据。',
  'Attendance scope changed. Refresh and try again.':
    '考勤授权范围已变化，请刷新后重试。',
  'Attendance changed. Refresh and try again.':
    '考勤或其来源已变化，请刷新后重试。',
  'Attendance session overlap changed. Refresh and review.':
    '考勤时段重叠情况已变化，请刷新核对。',
  'Attendance fence changed. Refresh and try again.':
    '围栏版本已变化，请刷新后重试。',
  'Attendance fence changed. Start a new verification.':
    '围栏版本已变化，请重新开始验证。',
  'Business date must be inside the selected month.':
    '业务日期必须位于所选月份内。',
  'Confirm no work only on a day without accepted attendance.':
    '请先处理或排除该日现有考勤证据，再确认未工作。',
  'Corrected attendance overlaps another session.':
    '更正后的考勤与另一时段重叠。',
  'Corrected events must stay in the business day or its next day.':
    '更正时间须位于业务当日或次日。',
  'Correction exceeds maximum session duration.':
    '更正后的时段超过 36 小时限制。',
  'Correction cannot create future attendance.': '不能补录尚未发生的考勤。',
  'Correction leaves ambiguous attendance. Resolve all affected events.':
    '更正后仍有缺卡或冲突，请一并处理相关事件。',
  'Correction requires a clock-in.': '该更正需要有效的签到事件。',
  'Duplicate attendance event identifiers.': '同一批次中不能重复采集编号。',
  'Duplicate correction target.': '一次申请不能重复更正同一事件。',
  'Duplicate evidence attachment.': '同一证据不能重复添加。',
  'Historical attendance import requires another refresh.':
    '历史考勤仍在投影，请刷新后继续。',
  'Invalid attendance scope.': '考勤范围无效。',
  'No complete attendance intervals are available.':
    '没有可生成工时的完整考勤时段。',
  'Offline events must retain the same captured clock version.':
    '同一离线时段须保留采集时一致的考勤版本。',
  'Only decided or cancelled corrections may be superseded.':
    '仅已审核或已撤回的申请可被新的更正申请接续。',
  'Raw attendance cannot be removed by cancelling a placeholder.':
    '该日已有原始考勤，不能通过撤回占位记录删除。',
  'Resolve attendance blockers before creating drafts.':
    '请先处理考勤阻断项，再生成工时草稿。',
  'Resolve attendance blockers before saving a calculation.':
    '请先处理考勤阻断项，再保存计算。',
  'Select a narrower attendance period.': '请缩小考勤查询范围。',
  'Select an attendance month or business date.': '请选择考勤月份或业务日期。',
  'Unknown attendance action.': '不支持的考勤操作。',
  'Unknown attendance fence action.': '不支持的围栏操作。',
  'Unknown attendance view.': '不支持的考勤视图。',
  'Unsupported attendance evidence file type.':
    '证据仅支持 PNG、JPEG 或 PDF，打卡照片仅支持图片。',
  'Upload exactly one file and one value for each field.':
    '每次上传一个文件，每个字段只能提供一个值。',
  'Upload one device session at a time.':
    '请将同一设备、同一时段的事件一起上传。',
  'You cannot review your own attendance correction.':
    '不能审批自己提交或属于本人的补卡申请。',
  'This site requires attendance location evidence. Update the app and start a new verification.':
    '该工地已配置围栏，请更新客户端并携带定位证据重新验证。',
  'This shift requires attendance location evidence. Update the app and start a new verification.':
    '此班次需要考勤定位证据，请更新应用并重新验证。',
  'End the current break before clocking out.': '请先结束当前休息，再签退。',
};
