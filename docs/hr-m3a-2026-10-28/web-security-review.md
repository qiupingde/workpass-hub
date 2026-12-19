# M3A Web 最终逐文件安全复核

范围29运行文件＋1 focused测试；依据仓库security-scan/SKILL.md及references/checklist.md。继承已逐文件审阅v1，C3对results.tsx/validation.ts的两处名称映射增量再次审阅，use-payroll恢复控制器再次核对并经过实际截断/403恢复。固定执行源码见web/development/source-manifest-v2.json，旧v1保留，不用刷新历史hash冒充执行。

当前范围没有未解决HIGH/MEDIUM。源码和10项focused测试的SHA256均与C3前冻结清单一致。服务器审计另见backend/backend-security-final.md；本报告不是全项目渗透或生产认证。

关键结论：

- React文本输出，无dangerouslySetInnerHTML、动态脚本、外部url或shell/SQL；source路由只用固定type+ID并重新请求原授权接口。
- 查询key含user/company/id/scope；读取中/401/403/404清旧敏感详情。公司/身份epoch和abort避免迟到回写；未更改读取身份的测试不冒充竞态覆盖。
- 未知信封只含已尝试发送的allowlist原命令，origin/user/company隔离、24h TTL/512KiB上限，无凭据/响应。初次明确拒绝与未知后拒绝分开；真实receipt403保留原信封但隐藏管理详情，恢复同身份后原key/body成功重放。明确登出/换人清理规则不变。
- 不在前端重算净额，金额均服务端整数分；费用类别与自定义label分开。系统absence源必须匹配系统absence:日期键，manual:同名不得覆盖；10项客户端测试涵盖。
- publish/ack/payment独立；ack绑定contentVersion。withdraw员工exact和list都隐藏；void历史原金额保留且current not_payable，无新ack/publish。金融角色不由HR/foreman推定。
- 员工实际明细/来源不含4个合成PRIVATE-WEB管理标记；截图中的这些标记只在有权管理页，均测试字符串，不是真实人员管理信息。

| 文件                                                       | 复核重点                                             | 结果                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------- |
| `src/blocks/hr/payroll-settlement/actions.tsx`             | 发布/撤回/void/ack状态及contentVersion，明确确认     | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/advance-allocation.tsx`  | capability、整数分、当前金额界限、版本和原key        | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/calculation-history.tsx` | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/common.tsx`              | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/company.tsx`             | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/detail-pages.tsx`        | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/detail.tsx`              | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/fields.tsx`              | 金额、单位、日期与不重复扣款的明确输入               | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/finance-actions.tsx`     | capability、整数分、当前金额界限、版本和原key        | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/intent-fields.tsx`       | 金额、单位、日期与不重复扣款的明确输入               | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/list.tsx`                | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/person-picker.tsx`       | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/policies.tsx`            | 原生配置、结构测试、发布CAS、版本不改旧单            | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/policy-editor.tsx`       | 原生配置、结构测试、发布CAS、版本不改旧单            | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/preview.tsx`             | 输入变化失效、generation/abort、双指纹、全部来源分页 | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/quantity-picker.tsx`     | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/recovery-cleanup.tsx`    | 原信封白名单/深拷贝/TTL/身份/显式登出；不伪成功      | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/recovery.ts`             | 原信封白名单/深拷贝/TTL/身份/显式登出；不伪成功      | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/results.tsx`             | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/use-payroll.tsx`         | 身份隔离、读撤权、写入互斥、初次/恢复拒绝与迟到响应  | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement/validation.ts`           | 金额、单位、日期与不重复扣款的明确输入               | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/payroll-settlement-workspace.tsx`           | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/lib/hr-payroll-settlement-client.ts`                  | 固定同源API与typed响应、无组件裸fetch                | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/routes/hr-payroll-settlement.tsx`                     | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/employee-workspace.tsx`                     | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/blocks/hr/workspace/navigation.tsx`                   | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `src/routes/__root.tsx`                                    | 入口能力、user/company/目标隔离、页面加载/错误状态   | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `messages/en.json`                                         | 中英同键、状态不混淆、无私密样例或日志               | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |
| `messages/zh.json`                                         | 中英同键、状态不混淆、无私密样例或日志               | 静态复核通过；动态适用范围见M3A-W01–W16，不把整文件等同所有分支UI已验 |

focused测试：10/10通过，[原始日志](web/development/client-tests-c3-labels-final-2.txt)。测试只证明输入/分类/信封/响应处理函数，不替代真实React/server。原生证据见[Web报告](web-results.md)。临时会员撤权与一次性loopback代理均只涉及本批合成公司，最后恢复/停止；未扩大生产trusted-origin配置。
