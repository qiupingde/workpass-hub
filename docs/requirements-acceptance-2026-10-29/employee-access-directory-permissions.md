# 员工工号列表的租户角色权限

隔离故障复现：撤销 HR 的 `employee_access.issue` 后，工号管理列表过去只检查角色名，仍可能返回本租户员工工号。服务现在同时要求 HR/管理员身份与当前发放权限，在读取前和返回前复核成员、角色策略及权限；网页仅在同一权限存在时显示工号管理入口。管理员继续可管理目录，其他租户和无权角色不能借此读取。

[修改前复现](evidence/employee-access-read-before-20261102.log.txt)和[SQLite](evidence/employee-access-read-full-sqlite-20261102.log.txt)、[本地 D1](evidence/employee-access-read-full-d1-20261102.log.txt)隔离测试覆盖权限撤销与恢复、旧上下文、查询过程中撤权、未登录、跨租户及真实 HTTP 处理器；[网页入口逻辑](evidence/employee-access-panel-ui-20261102.log.txt)不是真实浏览器点击。数据均为合成数据。最后权限复核后才发生的变更无法撤回已经返回的数据或已被查看的内容。

这项修复不实现按员工的独立模块开关，也不改变员工登录、打卡权限或其他业务数据的访问规则。ACC-007 仍存在缺口；浏览器端实时撤权后已显示的数据、真实用户、生产网络和真实客户端交互尚未验收。
