import type { AppLocale } from '@/config/locale';

import { localizedHrText } from './localized-text';

export const tenantDomainErrors: Record<string, string> = {
  'Employee access changed. Please sign in again.':
    '员工访问权限已变化，请重新登录。',
  'Use the central application for account recovery and registration.':
    '请通过中央应用入口找回账号或注册。',
  'Enter a public hostname without a scheme, port or path.':
    '请输入公开域名，不要包含协议、端口或路径。',
  'Enter a valid public hostname.': '请输入有效的公开域名。',
  'Domain settings changed. Reload and try again.':
    '域名设置已变化，请刷新后重试。',
  'Domain was not found in this company.': '该公司中没有此域名。',
  'This hostname is reserved for the central application.':
    '此域名用于中央应用入口，不能绑定给公司。',
  'This company has reached its domain limit.': '此公司已达到域名数量上限。',
  'This hostname is already registered.': '此域名已被注册。',
  'Verify domain ownership before enabling this domain.':
    '请先验证域名所有权，再启用域名。',
  'The verification record has expired. Generate a new record.':
    '验证记录已过期，请生成新记录。',
  'Wait 30 seconds before checking DNS again.': '请等待 30 秒后再检查 DNS。',
  'This domain belongs to another company.': '此域名属于另一家公司。',
  'Use the central application to create a company.':
    '请通过中央应用入口创建公司。',
  'Configure exact application origins.':
    '请由部署管理员配置精确的应用来源地址。',
  'Invalid request host.': '请求域名无效。',
  'Request host does not match its URL.': '请求域名与地址不一致。',
  'This company domain is unavailable.':
    '此公司域名当前不可用，请通过中央入口登录。',
  'A trusted HTTPS ingress is required for this domain.':
    '此域名需要配置受信的 HTTPS 入口。',
  'Request proxy metadata does not match its origin.':
    '请求的代理信息与来源地址不一致。',
  'This application origin is unavailable.': '此应用来源地址当前不可用。',
  'A same-origin request is required.': '请从当前应用页面发起请求。',
  'Invalid authentication callback.': '登录回调地址无效。',
  'Authentication callbacks must stay on this application origin.':
    '登录回调必须返回当前应用地址。',
  'Use the central application for this operation.':
    '请通过中央应用入口完成此操作。',
  'Authentication origin or callback is not allowed.':
    '登录来源或回调地址不被允许。',
};

export function localizeTenantDomainError(
  error: unknown,
  locale: AppLocale
): string | undefined {
  const message = (error as { message?: string })?.message;
  if (
    !message ||
    !Object.prototype.hasOwnProperty.call(tenantDomainErrors, message)
  )
    return undefined;
  return localizedHrText(locale, message, tenantDomainErrors[message]);
}
