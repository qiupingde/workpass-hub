/** Explicit safe application messages only; register in error-localization. */
export const tenantTemplateErrors: Record<string, string> = {
  'A public company code is required to enable company search.':
    '启用公司搜索前，请填写公司公开代码。',
  'Unknown company template version.': '找不到该公司模板版本。',
  'Template version and request key are required.':
    '请选择模板版本，并提供请求标识。',
  'This request key was already used for different settings.':
    '此请求标识已用于其他设置，请刷新后重试。',
  'Company settings changed. Refresh the template preview.':
    '公司设置已变更，请刷新模板预览。',
  'Role permissions changed. Reload and try again.':
    '角色权限已变更，请刷新后重试。',
  'Membership or role permissions changed. Reload and try again.':
    '成员身份或角色权限已变更，请刷新后重试。',
  'Company administrator permissions are fixed to preserve administration access.':
    '为保留公司管理入口，公司管理员权限不可调整。',
  'Only the displayed configurable permissions can be changed within this role.':
    '只能调整此角色中列出的可配置权限。',
  'Permission denied: company configuration': '你没有管理公司配置的权限。',
  'Unknown company configuration action.': '不支持此公司配置操作。',
  'Organization details changed. Refresh and try again.':
    '组织资料已变更，请刷新后重试。',
  'Permission denied: organization details': '你没有访问组织资料的权限。',
  'Organization facts belong to another company.': '组织资料属于另一家公司。',
  'Organization unit not found in this company.': '在本公司找不到该组织单元。',
  'An organization unit cannot change its type.': '组织单元的类型不可变更。',
  'An organization unit with this name already exists.':
    '同类型的组织单元名称已存在。',
  'Choose an active organization unit of the correct type in this company.':
    '请选择本公司中类型正确且已启用的组织单元。',
  'Employee groups must be unique.': '员工组不能重复选择。',
  'Unknown organization command.': '不支持此组织资料操作。',
};
