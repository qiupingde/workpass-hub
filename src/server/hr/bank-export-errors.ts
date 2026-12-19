import { ZodError } from 'zod';

import { BankExportValidationError } from '@/modules/hr/bank-export/formats/validation';
import { respJson } from '@/lib/resp';

import {
  hrFieldLabel,
  hrRequestLocale,
  type HrLocale,
} from './error-localization';
import { errorResponse } from './http';
import { localizedHrText } from './localized-text';

const known: Record<string, string> = {
  'Payroll split rule dates overlap.':
    '工资分配规则的生效日期重叠，请调整日期。',
  'Employee bank accounts must be different.': '员工的银行账户不能重复。',
  'Invalid payroll payment split rule or amount.':
    '请检查分配比例、金额和日期。',
  'Confirm employee bank details before preview.':
    '请先确认该员工的银行收款资料。',
  'Payroll has insufficient unreserved payable balance.':
    '金额超过工资未预留余额，请刷新后重试。',
  'Payroll changed. Refresh and try again.': '工资数据已变化，请刷新后重试。',
  'Profile revision changed. Refresh and try again.':
    '付款规范已更新，请刷新后重试。',
  'Debit account is required': '请填写公司付款账号。',
  'An enabled profile needs a company-confirmed specification. Company confirmation is not bank certification.':
    '启用前须保存并确认适用的银行规范；公司确认不代表银行认证。',
  'Beneficiary changed. Refresh and try again.':
    '收款资料已更新，请刷新后重试。',
  'Beneficiary not found in this company': '本公司找不到该收款资料。',
  'Beneficiary account is required': '请填写员工收款账号。',
  'Beneficiary bank details are already confirmed.':
    '该收款资料已确认，无需再次确认。',
  'Whoever changed these bank details, or the employee themselves, cannot confirm them.':
    '修改这份收款资料的人员或员工本人不能确认它，请由其他有权限的人员核对确认。',
  'Payroll IDs must be unique': '同一笔工资不能重复选择。',
  'Payment date cannot be in the past': '银行付款日不能早于今天。',
  'Select a current enabled company-confirmed bank profile':
    '请选择已启用并经公司确认的现行付款规范。',
  'Payroll not found in this company': '本公司找不到所选工资。',
  'Only approved SGD payroll can enter a payment batch':
    '只能选择已批准的新币工资。',
  'Payroll has no unreserved payable balance':
    '工资没有可新增付款的余额，请核对已付和在途金额。',
  'Save beneficiary bank details before creating this batch':
    '请先保存所有所选员工的银行收款资料。',
  'Beneficiary bank details were changed and must be confirmed by another authorised user before payment.':
    '员工收款资料已修改，须由另一位有权限的人员确认后才能付款。',
  'Batch amount exceeds the supported range':
    '批次总额超出支持范围，请拆分批次。',
  'Cancelled batches cannot be exported': '已取消的批次不能导出。',
  'Only a prepared batch can be exported': '只有待导出的批次可以生成新文件。',
  'Frozen batch totals do not match the export':
    '文件合计与冻结批次不一致，请停止操作并联系管理员。',
  'Recorded bank payment date cannot be in the future':
    '登记实付的日期不能在未来。',
  'Record bank submission before reconciling a payment':
    '请先登记银行提交，再按银行结果核对实付。',
  'Only a reserved item in this batch can be reconciled':
    '该明细已处理或不属于本批次，请刷新后核对。',
  'This bank reference is already recorded for another payment batch. Check the bank statement before recording it again.':
    '该银行参考号已登记在另一个付款批次中，请先核对银行流水，避免同一笔银行交易重复入账。',
  'Recorded bank outcome date cannot be in the future':
    '登记银行结果的日期不能在未来。',
  'Record bank submission before recording a bank rejection or return':
    '请先登记银行提交，再登记银行拒付或退回。',
  'Only a recorded item in this batch can be marked as returned by the bank':
    '只有本批次中已登记实付的明细才能标记为银行退回。',
  'Only an unpaid item in this batch can be marked as rejected by the bank':
    '只有本批次中尚未实付的明细才能标记为银行拒付。',
  'Batch is already cancelled': '该批次已经取消。',
  'Exported batches require disposition evidence before releasing reserved pay':
    '文件已导出，须提供未提交或银行已取消的证据才能释放在途金额。',
  'A submitted batch requires confirmed bank cancellation evidence':
    '批次已提交银行，须提供银行已取消的确认依据。',
  'Another user downloaded this bank file. Record the bank cancellation evidence instead of not submitted.':
    '其他人员已下载过该银行文件，不能自行声明未提交，请提供银行已取消的确认依据。',
  'This batch has no unpaid reservations to cancel':
    '该批次没有可取消的未付预留。',
  'Cancelled batch artifacts cannot be downloaded':
    '已取消批次的文件不能继续下载。',
  'Stored export checksum does not match':
    '文件完整性校验失败，请停止使用并联系管理员。',
  'Bank export requires CONFIG_ENCRYPTION_KEY with at least 32 characters.':
    '银行资料加密服务尚未配置，请联系管理员。',
  'Bank data encryption is unavailable.':
    '银行资料加密服务暂不可用，请联系管理员。',
  'Unencrypted bank data is not accepted.':
    '银行资料存储状态异常，请联系管理员。',
  'Bank data cannot be decrypted. Check the configured encryption key.':
    '银行资料暂时无法读取，请联系管理员核对加密配置。',
  'Bank-linked payments require reopening bank reconciliation; generic reversal cannot release an unresolved bank payment.':
    '这笔实付关联银行批次，请在银行对账中更正登记；更正后会恢复在途金额。',
  'This UOB company, file type, creation date and sequence number already identify another export. Use a newly confirmed sequence.':
    '该公司UOB文件日期和序号已被其他导出使用，请选择经确认的新序号。',
};

const formatReasons: Record<string, string> = {
  'No company-approved format is configured for this bank. Obtain the current channel specification before exporting.':
    '尚未配置经公司确认的格式，请先取得当前银行渠道规范。',
  'only printable ASCII is supported; text will not be transliterated':
    '仅支持可打印英文字符，须人工核对，不会自动转写姓名',
  'exceeds maximum byte length': '超出该规范的字节长度上限',
  'exceeds fixed field width': '超出定长字段宽度',
  'value cannot be represented without CSV quoting':
    '含当前格式不允许的分隔符或引号',
  'formula-like CSV value requires review': '内容类似电子表格公式，须人工复核',
  'cannot precede asOfDate': '不能早于今天',
  'not an allowed banking weekday': '不符合已配置的银行营业日',
  'is a configured bank holiday': '属于已配置的银行假日',
  'expected uppercase Singapore BIC': '请使用新加坡银行的大写 BIC',
  'company approval is required; this is not bank certification':
    '须经公司确认，这不代表银行认证',
  'malformed Unicode cannot be encoded without data loss':
    '字符编码无效，不能无损导出',
  'leading/trailing whitespace must be reviewed, not silently removed':
    '请核对开头或结尾的空格，系统不会自动删除',
  'expected YYYY-MM-DD': '日期格式须为 YYYY-MM-DD',
  'invalid calendar date': '请填写有效日期',
  'required object': '请填写完整的结构化资料',
  'expected 1-34 digits as text': '账号须为 1 至 34 位数字文本',
  'expected 1-34 digits as text; leading zeroes are retained':
    '账号须为 1 至 34 位数字文本，保留开头的零',
  'expected 1-10000 payment instructions': '付款明细须为 1 至 10000 条',
  'invalid instruction': '付款明细无效',
  'duplicate instruction': '付款明细重复',
  'positive safe integer cents required': '金额须为有效的正整数分',
  'exceeds exact integer range': '金额超出精确计算范围',
  'ASCII format cannot contain a BOM': 'ASCII 文件不能包含 BOM',
  'Output contains characters outside ASCII': '文件含 ASCII 范围外的字符',
  'exceeds configured future-date window': '日期超出已配置的未来日期范围',
  'invalid JSON': 'JSON 格式无效',
  'does not match selected bank': '与所选银行不一致',
  'CSV or fixed-width required': '请选择 CSV 或定长格式',
  'ASCII or UTF-8 required': '请选择 ASCII 或 UTF-8 编码',
  'CRLF or LF required': '请选择 CRLF 或 LF 换行方式',
  'BOM requires UTF-8': 'BOM 仅适用于 UTF-8',
};

function publicBankField(field: string, locale: HrLocale) {
  // Bank format editors use these stable schema identifiers. Never echo an arbitrary source key.
  const allowed =
    /^(?:(?:items?(?:\[\d{1,5}\])?|formatProfile|format|approval)\.)*(?:employeeName|bankAccount|bankBic|amountCents|paymentDate|debitAccount|debitAccountName|debitBankBic|organisationId|instructionId|payrollId|batchId|reference|asOfDate|totalAmountCents|fileName|fileNamePattern|specVersion|templateId|bankId|recordLength|encoding|lineEnding|bom|finalNewline)$/;
  return field.length <= 100 && allowed.test(field)
    ? field
    : hrFieldLabel(field, locale);
}

function fieldDetail(value: string, locale: HrLocale) {
  const safe = value.replace(/[\r\n\x00-\x1f]/g, ' ').slice(0, 240);
  const split = safe.indexOf(': ');
  const field = split >= 0 ? publicBankField(safe.slice(0, split), locale) : '';
  const reason = split >= 0 ? safe.slice(split + 2) : safe;
  if (Object.prototype.hasOwnProperty.call(formatReasons, reason)) {
    const text = localizedHrText(locale, reason, formatReasons[reason]);
    return field ? field + ': ' + text : text;
  }
  const required = reason.match(
    /^required text, no control characters, maximum (\d{1,5}) characters$/
  );
  if (required)
    return localizedHrText(
      locale,
      'Enter text without control characters (maximum {max} characters).',
      '请填写不含控制字符的文本，最多 {max} 个字符。',
      { max: required[1] }
    );
  // Unknown validator/runtime messages cannot disclose raw source values or implementation details.
  return localizedHrText(
    locale,
    'Check this bank field against the approved format specification.',
    '请按已确认的银行格式规范核对此字段。'
  );
}

export function bankExportErrorResponse(error: unknown, request: Request) {
  const locale = hrRequestLocale(request);
  const headers = {
    'Cache-Control': 'private, no-store',
    'Content-Language': locale,
  };
  if (error instanceof BankExportValidationError) {
    const details = error.errors
      .slice(0, 5)
      .map((item) => fieldDetail(item, locale));
    return respJson(
      -1,
      localizedHrText(
        locale,
        'Bank file validation failed: {details}',
        '银行文件校验未通过：{details}',
        { details: details.join('; ') }
      ),
      { fieldErrors: details },
      { status: 400, headers }
    );
  }
  if (error instanceof ZodError) {
    const fields = error.issues
      .slice(0, 5)
      .map((issue) => publicBankField(issue.path.join('.'), locale));
    return respJson(
      -1,
      localizedHrText(
        locale,
        'Check required fields and formats: {fields}',
        '请核对必填项和格式：{fields}',
        { fields: new Intl.ListFormat(locale).format(fields) }
      ),
      undefined,
      { status: 400, headers }
    );
  }
  const value = error as { name?: string; message?: string; status?: number };
  if (
    value?.name === 'HrError' &&
    value.message &&
    Object.prototype.hasOwnProperty.call(known, value.message)
  ) {
    const status =
      Number.isInteger(value.status) &&
      value.status! >= 400 &&
      value.status! < 600
        ? value.status
        : 400;
    return respJson(
      -1,
      localizedHrText(locale, value.message, known[value.message]),
      undefined,
      { status, headers }
    );
  }
  return errorResponse(error, request);
}
