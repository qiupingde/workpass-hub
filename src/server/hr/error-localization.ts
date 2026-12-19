import { isAppLocale, type AppLocale } from '@/config/locale';

import { attendanceErrors } from './attendance-errors';
import { employeeLoginErrors } from './employee-login-errors';
import { faceErrors } from './face-errors';
import { holidayObservanceErrors } from './holiday-observance-errors';
import {
  entitlementCodeText,
  leaveEntitlementErrors,
} from './leave-entitlement-errors';
import { leaveManagementErrors } from './leave-management-errors';
import { hrDictionary, localizedHrText } from './localized-text';
import { payrollSettlementErrors } from './payroll-settlement-errors';
import { rosterErrors } from './roster-errors';
import { rosterPlanningErrors } from './roster-planning-errors';
import { staffAccountErrors } from './staff-account-errors';
import { tenantTemplateErrors } from './tenant-template-errors';
import { timeBatchErrors } from './time-batch-errors';
import { workLimitErrors } from './work-limit-errors';
import { workQuantityErrors } from './work-quantity-errors';

export type HrLocale = AppLocale;

/** API URLs are unprefixed; the active page explicitly supplies its locale. */
export function hrRequestLocale(request?: Request): HrLocale {
  if (!request) return 'en';
  const header = request.headers.get('x-hr-locale');
  if (isAppLocale(header)) return header;
  const cookie = request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('PARAGLIDE_LOCALE='))
    ?.slice('PARAGLIDE_LOCALE='.length);
  if (isAppLocale(cookie)) return cookie;
  try {
    const referrer = new URL(request.headers.get('referer') || request.url);
    const prefix = referrer.pathname.split('/')[1];
    if (referrer.origin === new URL(request.url).origin && isAppLocale(prefix))
      return prefix;
  } catch {
    /* Unsupported values never become a translation or resource path. */
  }
  return 'en';
}

const choose = localizedHrText;
const owns = (dictionary: object, key: string) =>
  Object.prototype.hasOwnProperty.call(dictionary, key);
export const genericHrError = (locale: HrLocale) =>
  choose(
    locale,
    'Unable to complete this action. Check the record and try again.',
    '暂时无法完成此操作，请核对记录后重试。'
  );

// Only known application messages may reach clients. Database/parser/runtime errors stay private.
// These are API-only messages; shared field labels below reuse the existing UI dictionaries.
const messages: Record<string, string> = {
  'Use 6 or more digits and only phone characters (maximum 30 characters).': '电话号码至少需 6 位数字，最多 30 个字符，仅可使用数字、空格和 + - ( ) .',
  'Your face is too close or cut off. Hold the phone further away and retake the photo.': '人脸离镜头太近或未完整入框，请将手机拿远一些后重新拍摄。',
  'Break duration must be shorter than the shift.': '休息时长必须小于工作总时长。',
  'Project time allocation changed. Refresh and try again.':
    '项目工时分配已变化，请刷新后重试。',
  'Project minutes exceed the approved timesheet.':
    '项目分配分钟超过已批准工时。',
  'Choose active project work in this company.': '请选择本公司启用的项目工作。',
  'Project time allocation is unavailable.': '项目工时分配暂不可用。',
  'Project catalog changed. Refresh and try again.':
    '项目目录已变化，请刷新后重试。',
  'This project and work group are already linked.':
    '此项目已关联该工作组，请勿重复添加。',
  'Project catalog record not found.': '找不到项目目录记录。',
  'Project catalog identity cannot be changed.':
    '不能修改项目目录记录的编码或所属层级。',
  'Invalid project catalog filter.': '项目目录筛选条件无效。',
  ...tenantTemplateErrors,
  ...employeeLoginErrors,
  ...staffAccountErrors,
  ...faceErrors,
  ...payrollSettlementErrors,
  ...holidayObservanceErrors,
  ...leaveEntitlementErrors,
  ...workQuantityErrors,
  ...rosterPlanningErrors,
  ...workLimitErrors,
  ...attendanceErrors,
  ...timeBatchErrors,
  ...rosterErrors,
  'Schedule access is not permitted.': '你没有查看此排班的权限。',
  'Schedule changed. Refresh and try again.':
    '排班或计算来源已变化，请刷新后重试。',
  'Schedule assignment must cover 1 to 366 days.':
    '排班安排须覆盖 1 至 366 天，结束日期不能早于开始日期。',
  'Employee profile is inactive.': '员工档案已停用，不能新增排班。',
  'Select an enabled published shift covering the assignment dates.':
    '请选择已启用、已发布且有效期覆盖安排日期的班次版本。',
  'Schedule assignments overlap. Replace the existing assignment explicitly.':
    '该员工的排班日期重叠，请使用带理由的替换操作处理原安排。',
  'Resolve the schedule preview blockers before saving.':
    '请先处理计算预览中的阻断项，并确认员工档案有效，再保存快照。',
  'Unknown scheduling action.': '不支持此排班操作。',
  'Unknown scheduling view.': '不支持此排班视图。',
  ...leaveManagementErrors,
  'Employee profile is inactive. Contact HR.':
    '员工档案已停用，不能发起新的请假或人脸登记、签到，请联系 HR。',
  'Leave must cover between 1 and 31 calendar dates.':
    '请假日期范围须为 1 至 31 天，结束日期不能早于开始日期。',
  'Leave dates overlap an existing pending or approved request.':
    '请假日期与已有待审批或已批准的申请重叠。',
  'You cannot review leave requests.': '你没有请假审批权限。',
  'Unknown leave action.': '不支持此请假操作。',
  'Leave request was not found.': '找不到该请假申请。',
  'You may only cancel your own pending leave.':
    '只能撤回本人的待审批请假申请。',
  'You cannot review your own leave request.':
    '不能审批本人的请假申请，请由其他主管或 HR 处理。',
  'Leave request changed. Refresh before continuing.':
    '请假申请已变更，请刷新后重试。',
  'Leave is outside your assigned dates or review scope.':
    '申请日期未完全包含在你的派工范围内，或超出你的审批权限。',
  'Your account is not linked to an employee. Contact HR.':
    '你的账号尚未关联员工，请联系 HR。',
  'Face verification is not configured.':
    '人脸识别服务尚未配置，请联系管理员。',
  'Face verification is temporarily unavailable. Please try again.':
    '人脸识别服务暂不可用，请稍后重试。',
  'Face service returned an invalid response.':
    '人脸识别服务响应异常，请稍后重试。',
  'No face was detected. Retake a clear photo.':
    '未检测到人脸，请重新拍摄清晰照片。',
  'Only one person may appear in the photo.': '画面中只能有一人，请重新拍摄。',
  'The photo could not be read. Please retake it.':
    '无法读取照片，请重新拍摄。',
  'Move closer to the camera and retake the photo.': '请靠近摄像头后重新拍摄。',
  'Liveness verification is unavailable. Contact HR.':
    '活体检测暂不可用，请联系 HR。',
  'Your face profile needs to be registered again. Contact HR.':
    '你的人脸档案需要重新登记，请联系 HR。',
  'Face verification could not be completed. Please retake the photo or contact HR.':
    '人脸验证未完成，请重新拍摄或联系 HR。',
  'Face profile changed. Refresh before retrying.':
    '人脸档案已更新，请刷新后重试。',
  'A face profile already exists. Contact HR before registering again.':
    '已有人脸档案，重新登记前请联系 HR。',
  'HR must approve your face profile before you can clock in.':
    'HR 审核通过你的人脸档案后才能打卡。',
  'Verification session was not found.': '找不到本次验证会话，请重新开始。',
  'Verification session expired or was already used. Start again.':
    '验证会话已过期或已使用，请重新开始。',
  'Verification session expired. Start again.': '验证会话已过期，请重新开始。',
  'Consent is required before registering a face.':
    '登记前请确认同意采集人脸用于考勤验证。',
  'Liveness verification did not pass. Please retake the photo.':
    '活体检测未通过，请重新拍摄。',
  'Face profile changed. Start a new verification.':
    '人脸档案已更新，请重新发起验证。',
  'Face profile is unavailable. Contact HR.': '人脸档案暂不可用，请联系 HR。',
  'Face profile was not found.': '找不到该人脸档案。',
  'Another HR reviewer must approve your own face profile.':
    '本人不能审核自己的人脸档案，请由另一位 HR 处理。',
  'Face profile changed. Refresh before reviewing.':
    '人脸档案已更新，请刷新后再审核。',
  'Confirm the employee identity before approving.':
    '批准前请确认该员工的身份。',
  'Clock record changed. Refresh before retrying.':
    '打卡记录已更新，请刷新后重试。',
  'Clock interval requires HR correction.': '打卡时段需要 HR 核对并修正。',
  'You already have an open clock-in.': '你已有未签退记录，请先签退或联系 HR。',
  'Clock in before clocking out.': '请先签到，再签退。',
  'Clock out from the site where you clocked in.': '请在签到时所选的工地签退。',
  'Choose an assigned site.': '请选择已分配的工地。',
  'Site is not available.': '该工地暂不可用，请联系 HR。',
  'Site is not active.': '该工地已停用，请联系 HR。',
  'Time records changed. Please retry the clock-out.':
    '工时记录已更新，请重新发起签退。',
  'Site assignment changed. Please retry the clock-out.':
    '工地派工已更新，请重新发起签退。',
  'Unknown face action.': '不支持的人脸操作，请刷新后重试。',
  'Company is required': '请先选择公司。',
  'Your account is not linked to an employee profile':
    '你的账号尚未关联员工档案，请联系公司管理员。',
  'You may only access your linked employee profile':
    '你只能访问本人关联的员工档案。',
  'An active employee account must be linked to a personnel profile':
    '启用员工账号前，请先关联当前公司的员工档案。',
  'This personnel profile is already linked to another account':
    '该员工档案已关联其他账号，请先核对现有绑定。',
  'Please sign in.': '请先登录。',
  'An authenticated person is required': '请先登录后再操作。',
  'Cross-origin requests are not allowed.': '请从本系统页面重新发起操作。',
  'Cross-site requests are not allowed.': '请从本系统页面重新发起操作。',
  'Too many updates. Please retry in one minute.':
    '操作过于频繁，请一分钟后重试。',
  'File or request is too large.': '文件或提交内容过大，请缩小后重试。',
  'Request body is required.': '提交内容为空，请重新填写。',
  'A multipart file upload is required.': '请使用文件上传入口重新选择文件。',
  'JSON is required.': '提交格式不正确，请刷新页面后重试。',
  'Company access denied': '你没有访问这家公司的权限，请切换公司或联系管理员。',
  'Record ID required': '请选择要操作的记录。',
  'Record not found in this company': '当前公司下找不到这条记录。',
  'Person is outside your assigned sites': '该人员不在你负责的工地范围内。',
  'Application belongs to another person': '此申请属于另一名人员，请重新选择。',
  'Application belongs to another person.':
    '此申请属于另一名人员，请重新选择。',
  'No matching site assignment for this date':
    '该日期没有相应的人员工地分配，请先核对分配记录。',
  'Worker is not assigned to this site for that date':
    '该人员在所选日期未分配到此工地，请先核对分配记录。',
  'Responsible user must have an active matching company role':
    '负责人须是当前公司的有效成员，并具有相应业务角色。',
  'Record changed. Reload before saving.': '记录已被更新，请刷新后再保存。',
  'Record changed. Refresh and try again.': '记录已被更新，请刷新后重试。',
  'Record changed or is locked. Refresh and try again.':
    '记录已更新或当前状态不允许此操作，请刷新并核对状态后重试。',
  'Membership changed. Reload and try again.':
    '你的成员权限已发生变化，请刷新后重试。',
  'Archived categories cannot be assigned to new people':
    '已归档的分类不能分配给新的人员，请选择有效分类。',
  'Use IPA extension to preserve its history':
    '请使用“IPA 延期”操作修改有效期，以保留历史记录。',
  'Use the application transition action': '请通过申请状态流转操作更改状态。',
  'IPA-first applications must have IPA origin':
    '从 IPA 开始的申请需要选择 IPA 来源。',
  'This application transition is not allowed':
    '当前申请状态不能直接转为所选状态，请核对办理步骤。',
  'Application dates cannot be in the future':
    '申请相关日期不能晚于今天（新加坡时间）。',
  'Application dates must follow submission, issuance and card receipt order':
    '日期须按递交、签发、领卡的顺序，后一环节不能早于前一环节。',
  'Issue and card receipt dates must match the application stage':
    '签发日期和领卡日期须与申请阶段一致：请通过阶段流转记录签发或领卡，已签发或已领卡的申请不能清空对应日期。',
  'An issued Work Permit requires its expiry date':
    '已签发的工作准证必须填写准证到期日，以便跟踪续签提醒。',
  'Work Permit expiry must be after the issue date':
    '工作准证到期日必须晚于签发日期。',
  'An approved IPA requires its expiry date':
    '已批准的 IPA 必须填写有效期（签发截止日），以便跟踪到期提醒。',
  'Renewal must replace a record of the same person and kind':
    '续期记录只能替换同一人员、同一类型的原记录。',
  'Renewal records cannot form a cycle.': '续期记录不能形成循环引用。',
  'The advance must be approved by an independent reviewer.':
    '预支须由独立审核人审批，制单人、编辑人及收款员工不能自审。',
  'This draft was committed to another person.': '此草稿已提交到其他人员。',
  'Person not found in this company.': '本公司中未找到该人员。',
  'Advance disbursement is dated in the future and cannot yet fund payroll.':
    '预支发放日期尚未到，暂不能用于工资抵扣。',
  'Advance payment records do not match the disbursed amount. Review the cash history.':
    '预支付款记录与已发放金额不一致，请核对资金历史。',
  'Advance not found in this company.': '本公司中未找到该预支记录。',
  'Source record changed. Reload and try again.':
    '关联档案已更改，请刷新后重试。',
  'Advance cash evidence requires a newer client.':
    '预支付款记录需要核对，请更新客户端后查看。',
  'Unsupported advance cash representation.': '不支持的预支资金数据版本。',
  'Person changed. Reload and review identity again.':
    '人员档案已更改，请刷新后重新核对身份。',
  'Identity numbers do not confirm the selected person.':
    '证件号码无法确认所选人员的身份。',
  'Personnel code does not match the selected person.':
    '工号与所选人员不一致。',
  'The advance disbursement date is missing; review the record before refunding.':
    '预支发放日期缺失，请核对记录后再办理归还。',
  'Refund date cannot be before the advance disbursement date.':
    '归还日期不能早于预支发放日期。',
  'Disbursement date cannot be before the advance date.':
    '发放日期不能早于预支日期。',
  'Reversal date cannot be before the original payment date.':
    '冲正日期不能早于原付款日期。',
  'This record has already been renewed. Refresh and renew the latest record.':
    '该记录已续期，请刷新后对最新的记录办理续期。',
  'A reason is required': '请填写操作原因。',
  'A rejection reason is required': '请填写退回原因。',
  'IPA extension is only available before permit issuance':
    '工作准证签发后不能再延期 IPA，请使用相应的准证管理流程。',
  'The extended IPA expiry must be later':
    '延期后的 IPA 到期日须晚于原到期日。',
  'Assignment dates cannot exclude already recorded work. Preserve the historical assignment.':
    '分配日期必须覆盖已登记的工时，请保留历史分配范围。',
  'Declared salary terms require an application':
    '申报薪资条款必须关联具体申请。',
  'Salary terms must use whole, non-negative cent amounts and valid hours.':
    '薪资条款中的金额须为非负数（精确到分），工时与工作天数须有效。',
  'The record amount must equal the declared basic salary.':
    '记录金额须与申报的基本工资一致。',
  'Accommodation records need a move-in date.': '住宿记录须填写入住日期。',
  'This accommodation period overlaps another stay. End the previous accommodation first.':
    '该住宿期间与另一段住宿重叠，请先结束之前的住宿记录。',
  'This personnel code is already used by another person.':
    '该工号已被其他人员使用。',
  'Cannot grant this role': '你无权分配此角色，请联系公司管理员。',
  'The person must register an account first':
    '该工作人员需要先注册账号，再添加为公司成员。',
  'Member ID does not match the email': '成员与邮箱不匹配，请重新选择成员。',
  'At least one active company administrator is required':
    '公司至少需要保留一名有效管理员。',
  'Company not found': '找不到这家公司。',
  'Company not found.': '找不到这家公司。',
  'Payroll not found.': '找不到这笔工资结算。',
  'Invalid file key.': '文件标识无效，请从附件列表重新打开。',
  'Upload exactly one file.': '请每次上传一个文件。',
  'Upload exactly one PDF.': '请每次上传一个 PDF 文件。',
  'Upload exactly one source file.': '请每次上传一份原始资料。',
  'Invalid expiry date.': '到期日期无效，请重新选择。',
  'Select a valid source record.': '请选择有效的来源记录。',
  'Financial sources require a payment receipt.':
    '关联财务记录时，请上传付款凭证。',
  'Source record does not belong to this person or company.':
    '来源记录不属于当前人员或公司，请重新选择。',
  'Previous version belongs to a different record.':
    '原附件属于另一条记录，不能作为本次替换版本。',
  'This document already has a newer version. Refresh and replace the latest version.':
    '此附件已有更新版本，请刷新后替换最新版本。',
  'Document not found.': '找不到这份附件。',
  'Document file is unavailable. Restore the file backup.':
    '附件文件暂不可用，请联系管理员恢复备份。',
  'Invalid file.': '文件无效，请重新选择。',
  'Select a file.': '请选择文件。',
  'Maximum 30 PDF pages.': 'PDF 最多支持 30 页。',
  'PDF text is too long.': 'PDF 文字内容过长，请拆分文件后重试。',
  'No extractable text; save scanned files as attachments and enter the details manually.':
    '未找到可提取文字，请使用文字型 IPA PDF；扫描件可保存为附件并人工录入。',
  'Cannot read this PDF; check that it is not damaged or password protected.':
    '无法读取 PDF，请检查文件是否损坏或受密码保护。',
  'File must be between 1 byte and 8 MB.': '文件不能为空，且不能超过 8 MB。',
  'Supported: PDF, PNG, JPEG.': '仅支持 PDF、PNG、JPEG 文件。',
  'File content does not match its type.':
    '文件内容与声明的文件类型不一致，请重新选择原文件。',
  'The saved source is not a PDF.':
    '已保存的原始文件不是 PDF，请选择 IPA PDF。',
  'Idempotency key already used for a different request':
    '提交标识已用于另一笔操作，请刷新后重新提交。',
  'Daily work time cannot exceed 24 hours': '一天的工时不能超过 24 小时。',
  'Fill both start and end time, or leave both empty':
    '开始和结束时间须一起填写，或同时留空。',
  'End must follow start on the same day; split overnight work into two dates':
    '结束时间须晚于同一天的开始时间；跨午夜工作请分两天登记。',
  'Normal and overtime minutes must equal the time interval minus breaks':
    '普通工时与加班分钟之和须等于起止时长减去休息分钟。',
  'Break minutes require a start and end time':
    '登记休息分钟时需要同时填写开始和结束时间。',
  'The worker, site and date of an existing entry cannot change':
    '已有工时记录的人员、工地和日期不能更改；请作废后重新登记。',
  'Version is required': '记录版本缺失，请刷新后重试。',
  'This worker has an overlapping time interval or a duplicate daily total. Check the existing entries.':
    '该人员存在重叠时段或重复的每日汇总，请核对已有工时记录。',
  'Combined work time across sites cannot exceed 24 hours per day':
    '该人员所有工地的每日工时合计不能超过 24 小时。',
  'Refund amount and reason are required': '请填写退款金额和原因。',
  'Enter the full advance amount. Partial advance disbursement is not supported yet.':
    '请登记整笔预支发放，所填金额须等于预支金额；当前暂不支持分次发放预支。',
  'Deductions cannot exceed gross pay': '扣款合计不能超过应发工资。',
  'Payroll and advance must belong to the same person':
    '工资结算与预支必须属于同一人员。',
  'Company details changed. Refresh before approving payroll.':
    '公司资料已发生变化，请刷新并重新核对后审核工资。',
  'Only original cash movements can be reversed':
    '只能冲正原始收付款记录，不能再次冲正一条冲正记录。',
  'Payroll snapshot does not match settlement':
    '历史工资快照与结算记录不匹配，请联系管理员核查。',
  'Approved payroll is missing its historical snapshot':
    '已审核工资缺少历史快照，请先核查并补齐历史数据。',
  'Payroll snapshot totals are inconsistent':
    '历史工资快照的合计金额不一致，请联系管理员核查。',
  'Draft not found.': '找不到这份建档草稿。',
  'Onboarding draft not found': '找不到这份建档草稿。',
  'Draft changed. Refresh and retry.': '草稿已更新，请刷新后重试。',
  'Draft changed. Reload before continuing.': '草稿已更新，请刷新后继续。',
  'Draft changed or was committed. Reload before continuing.':
    '草稿已更新或已完成建档，请刷新后继续。',
  'Completed drafts cannot replace their source file.':
    '已完成建档的草稿不能替换原始文件，请到人员附件中维护新版本。',
  'Source file type must match this draft.':
    '原始文件类型须与所选建档方式一致。',
  'No source file saved.': '尚未保存原始文件。',
  'Source file not found.': '找不到已保存的原始文件。',
  'Source file unavailable. Restore its backup.':
    '原始文件暂不可用，请联系管理员恢复备份。',
  'Source file integrity check failed. Review or restore the original.':
    '原始文件完整性校验失败，请核对或恢复原件。',
  'Source file changed. Refresh and review it again.':
    '原始文件已变化，请刷新并重新核对。',
  'Second source document changed. Reload the draft.':
    '第二份原始资料已变化，请刷新草稿后重新核对。',
  'Original source document is unavailable. Review the draft.':
    '原始资料暂不可用，请重新核对草稿。',
  'Source document type does not match the onboarding origin.':
    '原始资料类型与建档方式不一致，请重新选择。',
  'Source document changed. Reload the draft.':
    '原始资料已更新，请刷新草稿后重新核对。',
  'Application assignee changed. Review the draft.':
    '申请负责人的权限已变化，请重新选择负责人。',
  'A person with this passport or FIN already exists. Open the existing profile instead.':
    '当前公司已有相同护照号或 FIN 的人员，请打开已有档案维护。',
  'Integration ingestion is not enabled in this version.':
    '此版本尚未启用外部集成数据接收。',
  'Amount must be positive': '金额须大于零。',
  'End date precedes start date': '结束日期不能早于开始日期。',
  'Previous employment requires an employer.': '请填写过往工作经历的雇主。',
  'An ended employment requires its end date':
    '已结束的雇佣记录必须填写结束日期。',
  'This stage date can only be recorded after the application reaches that stage.':
    '申请到达该阶段后才能填写此阶段日期。',
  'Issue date cannot precede the submission date': '签发日期不能早于提交日期。',
  'Card receipt cannot precede the issue date': '领卡日期不能早于签发日期。',
  'Permit expiry must be after the issue date': '准证到期日必须晚于签发日期。',
  'IPA expiry cannot precede the submission date':
    'IPA 到期日不能早于提交日期。',
  'Duplicate categories': '分类不能重复选择。',
};

export function hrFieldLabel(field: string, locale: HrLocale): string {
  const dictionary = hrDictionary(locale);
  const key = field.split('.').at(-1) || '';
  if (dictionary[`hr.field.${key}`]) return dictionary[`hr.field.${key}`];
  if (key === 'education')
    return (
      dictionary['hr.record.education'] ||
      choose(locale, 'Education', '学历资料')
    );
  if (key === 'sourceDocument')
    return choose(locale, 'Original source document', '原始资料');
  return choose(locale, 'This field', '该字段');
}

export function localizeHrError(error: unknown, locale: HrLocale): string {
  const input = error as {
    name?: string;
    message?: string;
    issues?: { path?: (string | number)[]; message?: string }[];
    cause?: unknown;
    key?: string;
  };
  if (input?.name === 'NotificationError')
    return (
      hrDictionary(locale)['hr.notifications.error.' + input.key] ||
      genericHrError(locale)
    );
  if (input?.name === 'ZodError') {
    const issues = Array.isArray(input.issues) ? input.issues : [];
    const fields = [
      ...new Set(
        issues.map((issue) =>
          hrFieldLabel((issue.path || []).join('.'), locale)
        )
      ),
    ].slice(0, 3);
    const specific = issues
      .map((issue) =>
        issue.message && owns(messages, issue.message)
          ? choose(locale, issue.message, messages[issue.message])
          : ''
      )
      .filter(Boolean);
    if (specific.length) return [...new Set(specific)].slice(0, 3).join(' ');
    return fields.length
      ? choose(
          locale,
          'Check the value for {fields}. Required fields, dates and amounts must be valid.',
          '请检查{fields}：必填项、日期和金额须填写正确。',
          { fields: new Intl.ListFormat(locale).format(fields) }
        )
      : choose(
          locale,
          'Check required fields, dates and amounts.',
          '请检查必填项、日期和金额。'
        );
  }
  const raw = typeof input?.message === 'string' ? input.message : '';
  if (
    raw ===
      'Roster leave policies cannot be published until the feature is enabled.' ||
    raw === 'Roster-based leave is not enabled for submission.'
  )
    return (
      hrDictionary(locale)['hr.leaveManagement.rosterModeHelp'] ||
      genericHrError(locale)
    );
  if (raw === 'This roster draft requires an updated configuration client.')
    return (
      hrDictionary(locale)['hr.leaveManagement.rosterClientUpgrade'] ||
      genericHrError(locale)
    );
  if (
    raw === 'Update your client to view this leave request.' ||
    raw === 'Update your client to review this leave request.'
  )
    return (
      hrDictionary(locale)['hr.leaveManagement.rosterClientReadUpgrade'] ||
      genericHrError(locale)
    );
  if (raw === 'Update your client to view unlimited leave balances.') {
    const upgrade: Record<HrLocale, string> = {
      en: 'Update your app or browser to view unlimited leave balances.',
      zh: '请更新应用或网页客户端，以查看不设额度的假期。',
      bn: 'সীমাহীন ছুটির তথ্য দেখতে অ্যাপ বা ব্রাউজার আপডেট করুন।',
      ms: 'Kemas kini aplikasi atau pelayar untuk melihat cuti tanpa had.',
      th: 'โปรดอัปเดตแอปหรือเบราว์เซอร์เพื่อดูวันลาที่ไม่จำกัดโควตา',
      hi: 'असीमित अवकाश की जानकारी देखने के लिए ऐप या ब्राउज़र अपडेट करें।',
      my: 'ကန့်သတ်ချက်မရှိသော ခွင့်အချက်အလက်ကို ကြည့်ရန် အက်ပ် သို့မဟုတ် ဘရောက်ဇာကို အပ်ဒိတ်လုပ်ပါ။',
      ta: 'வரம்பற்ற விடுப்புத் தகவலைப் பார்க்க செயலி அல்லது உலாவியைப் புதுப்பிக்கவும்.',
    };
    return upgrade[locale];
  }
  if (raw === 'Update your client to view payroll details.') {
    const upgrade: Record<HrLocale, string> = {
      en: 'Update your app or browser client to view payroll details.',
      zh: '请更新应用或网页客户端后查看工资详情。',
      bn: 'বেতনের বিবরণ দেখতে অ্যাপ বা ব্রাউজার ক্লায়েন্ট আপডেট করুন।',
      ms: 'Kemas kini aplikasi atau klien pelayar untuk melihat butiran gaji.',
      th: 'โปรดอัปเดตแอปหรือไคลเอนต์เบราว์เซอร์เพื่อดูรายละเอียดเงินเดือน',
      hi: 'वेतन विवरण देखने के लिए ऐप या ब्राउज़र क्लाइंट अपडेट करें।',
      my: 'လစာအသေးစိတ်ကို ကြည့်ရန် အက်ပ် သို့မဟုတ် ဘရောက်ဇာကို အပ်ဒိတ်လုပ်ပါ။',
      ta: 'ஊதிய விவரங்களைப் பார்க்க செயலி அல்லது உலாவி கிளையண்டைப் புதுப்பிக்கவும்.',
    };
    return upgrade[locale];
  }
  if (owns(entitlementCodeText, raw))
    return choose(locale, ...entitlementCodeText[raw]);
  // Legacy PDF validators used bilingual strings; only their known English half is accepted.
  const message = raw.includes(' / ') ? raw.split(' / ').at(-1)! : raw;
  if (owns(messages, message))
    return choose(locale, message, messages[message]);
  if (message.startsWith('Permission denied: '))
    return choose(
      locale,
      'You do not have permission for this action. Contact your company administrator.',
      '你没有执行此操作的权限，请联系公司管理员。'
    );
  if (/^[A-Za-z]+ cannot be reassigned; create a new record$/.test(message)) {
    const field = hrFieldLabel(message.split(' ')[0], locale);
    return choose(
      locale,
      '{field} cannot be reassigned. Create a new record to preserve history.',
      '{field}不能重新关联，请新建记录以保留历史。',
      { field }
    );
  }
  if (message.startsWith('Complete onboarding review: '))
    return choose(
      locale,
      'Complete the highlighted onboarding fields and review checklist before confirming.',
      '请先补齐建档提示中的字段，并完成核对清单后再确认。'
    );
  const cause = input?.cause as { message?: string } | undefined;
  const diagnostic = `${raw} ${cause?.message || ''}`;
  if (
    /UNIQUE constraint failed: hr_person\.(?:company_id|passport_number|fin)/.test(
      diagnostic
    )
  )
    return choose(
      locale,
      'A person with this passport or FIN already exists in this company. Open that profile.',
      '当前公司已有相同护照号或 FIN 的人员，请打开已有档案。'
    );
  if (/UNIQUE constraint failed: hr_tag\./.test(diagnostic))
    return choose(
      locale,
      'This category name already exists. Use the existing category or choose another name.',
      '此分类名称已存在，请使用已有分类或更换名称。'
    );
  return genericHrError(locale);
}

export function localizeOnboardingIssue(
  issue: { field?: string; message?: string; [key: string]: unknown },
  locale: HrLocale
) {
  const message = String(issue.message || '');
  const field = hrFieldLabel(String(issue.field || ''), locale);
  let code = 'invalid';
  let translated = choose(
    locale,
    'Check {field}.',
    '请检查{field}的填写内容。',
    { field }
  );
  if (
    /is required before creating|^Reviewed IPA .* is required\.$/.test(message)
  ) {
    code = 'required';
    translated = choose(
      locale,
      '{field} is required before confirming.',
      '确认前请填写{field}。',
      { field }
    );
  } else if (
    message.endsWith('must be supplied or explicitly deferred with a reason.')
  ) {
    code = 'required_or_deferred';
    translated = choose(
      locale,
      'Provide {field}, or explicitly defer it with a reason.',
      '请补充{field}，或明确标记待补并填写原因。',
      { field }
    );
  } else if (message.endsWith('has not been reviewed.')) {
    code = 'checklist_pending';
    translated = choose(
      locale,
      'Review this checklist item: {field}.',
      '请核对清单项目：{field}。',
      { field }
    );
  } else if (message.endsWith('requires a reason.')) {
    code = 'reason_required';
    translated = choose(
      locale,
      'Enter a reason for this checklist item: {field}.',
      '请为清单项目填写原因：{field}。',
      { field }
    );
  } else if (issue.field === 'identityConfirmed') {
    code = 'identity_confirmation';
    translated = choose(
      locale,
      'Confirm the identity fields against the source document.',
      '请对照原始资料确认身份信息。'
    );
  } else if (issue.field === 'applicationConfirmed') {
    code = 'application_confirmation';
    translated = choose(
      locale,
      'Confirm employer and application information.',
      '请确认雇主与申请信息。'
    );
  } else if (issue.field === 'checklistConfirmed') {
    code = 'checklist_confirmation';
    translated = choose(
      locale,
      'Confirm the reviewed and deferred checklist items.',
      '请确认已核对项目及待补事项。'
    );
  }
  return { ...issue, code, message: translated };
}

/** Localize only service-generated readiness, never worker names, notes or source document text. */
export function localizeHrPayload<T>(data: T, request?: Request): T {
  if (!data || typeof data !== 'object') return data;
  const value = data as Record<string, unknown>;
  const locale = hrRequestLocale(request);
  const readiness = value.readiness as
    | { issues?: Record<string, unknown>[] }
    | undefined;
  if (readiness && Array.isArray(readiness.issues))
    return {
      ...value,
      readiness: {
        ...readiness,
        issues: readiness.issues.map((issue) =>
          localizeOnboardingIssue(issue, locale)
        ),
      },
    } as T;
  if (value.draft && typeof value.draft === 'object')
    return { ...value, draft: localizeHrPayload(value.draft, request) } as T;
  return data;
}
