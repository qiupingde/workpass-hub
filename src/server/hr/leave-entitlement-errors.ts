import type { AppLocale } from '@/config/locale';

import { localizedHrText } from './localized-text';

/** Fixed application messages only; user-entered reasons are never translated. */
export const leaveEntitlementErrors: Record<string, string> = {
  'A negative legacy balance cannot be transferred.':
    '旧余额为负数，请先核对并处理后再转入。',
  'A withdrawal cannot contain an approval decision.':
    '撤回操作不能包含审批决定。',
  'An existing account automatic start date cannot be changed by transfer.':
    '已有账户的自动授额起始日不能通过转入修改。',
  'Approved public-holiday work source was not found.':
    '找不到已批准的公假工作来源。',
  'Confirm complete employment dates before automatic entitlement accrual.':
    '请先确认完整的雇佣起止日期，再自动累计权益。',
  'Confirm employment dates before closing an automatically accrued legacy policy.':
    '关闭旧自动累计政策前，请先确认雇佣日期。',
  'Entitlement account exceeds the supported lot operation size.':
    '本次相关权益批次数量超出处理上限。',
  'Entitlement account not found.': '找不到该权益账户。',
  'Entitlement employee not found.': '找不到该权益员工。',
  'Entitlement expiry must not precede its effective date.':
    '权益到期日不能早于生效日。',
  'Entitlement lot not found.': '找不到该权益批次。',
  'Entitlement policy was not found.': '找不到该权益政策。',
  'Entitlement receipt not found.': '找不到当前账户可读取的操作回执。',
  'Entitlement record not found.': '找不到可读取的权益记录。',
  'Entitlement units cannot change within a policy key.':
    '同一政策版本链不能改变权益单位。',
  'Entitlement date is outside the supported range.':
    '权益日期须在 2000 至 2199 年范围内。',
  'Frozen entitlement allocations changed.': '原权益分配已变化，请刷新后重试。',
  'Frozen entitlement cycle policy was not found.':
    '找不到年度结转冻结的政策版本。',
  'Funding kind, unit and automatic mode cannot change within a published policy key.':
    '已发布政策的资金类型、单位及自动授额模式不能在同一版本链中改变。',
  'Inactive employees cannot receive new entitlement grants.':
    '已停用员工不能获得新的权益授额。',
  'Leave revocation changed. Refresh before continuing.':
    '请假撤销申请已变化，请刷新后继续。',
  'Leave revocation was not found.': '找不到该请假撤销申请。',
  'Leave submit receipt was not found.': '找不到当前本人可读取的请假提交回执。',
  'Legacy minute balances can only transfer to minute entitlement accounts.':
    '旧分钟余额只能转入分钟权益账户。',
  'Only an unchanged approved leave request can be revoked.':
    '只有未变化的已批准请假单可以申请整单撤销。',
  'Only an untouched entitlement grant can be reversed.':
    '只有尚未使用、预占、过期或结转的授额才能冲销。',
  'Only the requester may withdraw this revocation.':
    '只有申请人可以撤回该撤销申请。',
  'Post all due automatic periods before settling this entitlement year.':
    '请先入账本年度全部应计自动授额，再办理年结。',
  'Public-holiday work requires a complete unchanged approved attendance source.':
    '公假工作须具有完整、未变化且全部已批准的考勤来源。',
  'Resolve all reserved legacy leave before closing this policy.':
    '请先处理旧政策下全部预占请假，再关闭旧账户。',
  'Select a current legacy aggregate-minute policy.':
    '请选择当前有效的旧分钟余额政策。',
  'Select a current published entitlement policy.':
    '请选择当前已发布的权益政策。',
  'Select a public holiday in the current company calendar.':
    '请选择公司当前日历中的公假日期。',
  'Entitlement input exceeds the supported operation size.':
    '权益输入超出支持的处理范围。',
  'Select an entitlement-lot leave policy.': '请选择使用权益批次的请假政策。',
  'The carry destination year is already settled.': '结转目标年度已经结清。',
  'The chosen date has no verified public-holiday work minutes.':
    '所选日期没有经验证的公假实际工作分钟。',
  'The chosen holiday is outside this attendance source.':
    '所选公假日期不在此考勤来源范围内。',
  'The closed legacy refund destination changed.':
    '旧关闭账户的退款目标已变化，请联系 HR 核对。',
  'The grant source does not match the published policy.':
    '授额来源不符合已发布政策。',
  'The legacy transfer exceeds the supported year limit.':
    '旧余额转入涉及的年份超过处理上限。',
  'The original approved leave changed. Refresh before continuing.':
    '原已批准请假单已变化，请刷新后继续。',
  'The original used leave balance changed.': '原已扣用请假余额已变化。',
  'The target automatic grant start overlaps settled legacy entitlement periods.':
    '目标自动授额起始日与旧账户已授额期间重叠。',
  'This entitlement source has already been granted.':
    '该权益来源已经授额，不能重复领取。',
  'This entitlement year is already settled. Use a different valid grant period.':
    '该权益年度已经结清，请选择其他有效授额期间。',
  'This legacy leave policy has already been permanently closed.':
    '该员工的旧请假政策已永久关闭。',
  'This legacy leave policy has been permanently closed for this employee.':
    '该员工的旧请假政策已永久关闭。',
  'Entitlement funding changed. Preview again before continuing.':
    '权益资金来源已变化，请重新预览后继续。',
  'You cannot approve your own leave revocation or benefit.':
    '不能审批自己申请或本人受益的请假撤销。',
  'Approved payroll must be resolved before revoking this leave or refunding its funding.':
    '请先处理相关已批准工资，再撤销请假或退回权益。',
  'There is no entitlement maintenance due.':
    '当前没有待处理的到期或年结项目。',
  'There are no unposted entitlement periods.':
    '当前没有尚未入账的自动授额期间。',
};

export const entitlementCodeText: Record<string, [string, string]> = {
  entitlement_invalid_input: [
    'Check entitlement quantities, dates and rules.',
    '请检查权益数量、日期及规则。',
  ],
  entitlement_unit_mismatch: [
    'The leave unit does not match its funding account.',
    '请假单位与权益账户不匹配。',
  ],
  entitlement_capacity: [
    'The entitlement operation exceeds its supported size.',
    '权益操作超出支持的数量或处理范围。',
  ],
  entitlement_insufficient: [
    'There is insufficient eligible entitlement for these leave dates.',
    '这些请假日期没有足够的有效权益。',
  ],
  entitlement_cycle_required: [
    'Create the required entitlement cycle before continuing.',
    '请先建立所需的权益年度周期。',
  ],
  entitlement_cycle_settled: [
    'This entitlement cycle has already been settled.',
    '该权益年度周期已经结清。',
  ],
};

const labels: Record<string, [string, string]> = {
  manual_confirmation: ['Manual grant', '人工确认授额'],
  public_holiday: ['Public-holiday entitlement', '公假权益'],
  approved_ph_work: ['Approved public-holiday work', '已批准的公假工作'],
  automatic: ['Automatic grant', '自动授额'],
  automatic_period: ['Automatic period posted', '自动期间已入账'],
  carry_in: ['Carried in', '结转入账'],
  carry_out: ['Carried out', '结转转出'],
  cycle_settled: ['Annual cycle settled', '年度已结清'],
  expire: ['Expired', '到期处理'],
  reverse: ['Grant reversed', '授额冲销'],
  reserve: ['Reserved for leave', '请假预占'],
  use: ['Used by approved leave', '已批准请假扣用'],
  release_reserved: ['Leave reservation released', '请假预占释放'],
  reverse_used: ['Approved leave refunded', '已批准请假退额'],
  legacy_transfer: ['Legacy balance transferred', '旧余额转入'],
  legacy_refund: ['Closed legacy leave refunded', '旧关闭账户请假退额'],
  legacy_close: ['Legacy policy permanently closed', '旧政策永久关闭'],
  legacy_closed: ['Legacy policy permanently closed', '旧政策永久关闭'],
};

export function localizeEntitlementResult<T>(value: T, locale: AppLocale): T {
  const visit = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => visit(x, key));
    if (v && typeof v === 'object')
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, visit(x, k)])
      );
    if (typeof v !== 'string') return v;
    if (key === 'blockers' && !v.startsWith('entitlement_'))
      return Object.prototype.hasOwnProperty.call(leaveEntitlementErrors, v)
        ? localizedHrText(locale, v, leaveEntitlementErrors[v])
        : localizedHrText(
            locale,
            'Check entitlement quantities, dates and rules.',
            '请检查权益数量、日期及规则。'
          );
    if (
      (key === 'description' || key === 'label') &&
      Object.prototype.hasOwnProperty.call(labels, v)
    )
      return localizedHrText(locale, ...labels[v]);
    return v;
  };
  return visit(value) as T;
}
