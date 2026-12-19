# M3A Web v1 手工安全与业务边界复核

依据 `.claude/skills/security-scan/references/checklist.md`，只审本轮 Web/客户端/接点。运行源码哈希在 `source-manifest-v1.json`。本报告不是服务端权限审查，也没有声称正式构建、原生浏览器、付款或迁移已验收。根任务统一执行最终 deterministic scan 和 build。

结论：当前已审 Web 范围没有未解决 HIGH/MEDIUM。全部动态业务内容用 React 文本显示；固定同源端点+URLSearchParams；无 HTML 注入、shell、SQL、外部URL、服务端密钥或credentials日志。页面只是客户端能力投影，写入权限、金额与来源采用最终由服务端原子检查。

关键行为：

- 每个查询 key 含 user/company/精确目标和 scope。QueryBody 在加载或错误时隐藏旧详情，不把旧缓存留在错误下面。公司/身份变化卸载子模块、取消带signal的读请求；非持久预览有 generation/abort 防迟到回填。
- 配置读取失败收回页面动作；精确查询401/403/404只重验当前配置一次，避免持续404重挂载循环。原来源 canOpenRecord 不是新的授权，仍请求原接口；请假只用服务端给出的 mine/review，计量链接用已核对的statementId参数。
- 所有金额为服务端DTO，MoneyInput只把显式十进制转整数分；没有客户端重新计算净额。月薪与工时模式切换明确清掉不兼容扣款；费率未知不填0；无薪/缺勤互斥由前后端检查。
- 预览不写入；创建/刷新携带用户刚看到的source/intent双fingerprint。分页重新POST预览带旧sourceFingerprint，不用旧前20项冒充全来源。
- 主动已阅发送immutable publication.contentVersion，不使用可变工资/付款version。GET不签收。void保留原核定金额，当前付款status=not_payable；是否可公开历史完全依服务端，void不提供新publish/ack。
- 同页一个未知写入锁：只存已经尝试发送的原请求，固定allowlist动作、原body/key，不存响应或凭据。origin/user/company隔离、24h TTL和512KiB外层上限；损坏仅提醒检查服务记录，不自动换key重发。临时公司撤权隐藏详情但保留隔离未知信封；显式登出/换用户由全局cleanup清理。
- 首次validated应用拒绝可结束请求；未知后的回执失败或原样重试403/404/409/422等均不能证明首次没执行，因此保留。损坏200/403/409/503同样保留。明确成功才清。旧/command财务命令只用同原POST重放，不错误查询新receipt。
- 金融动作仅按can*显示。预支候选真实分页且person+payroll绑定，写带advanceVersion。付款输入<=当前availableToPay，但最终仍服务端重验；抵扣变化后要求重算，不能改冻结金额绕过来源链。
- 新金额入口按finance.read或本人绑定显示，管理模式配置还需server canManagePolicies等；没有把hr/foreman自动升级为finance。旧员工工资读取加入signal、无重试/gc0及fetch隐藏，实际status替换固定“已批准”，精确明细保留company/scope。

## 文件覆盖

| 文件 | 复核重点 | 结果 |
| --- | --- | --- |
| `src/blocks/hr/payroll-settlement/actions.tsx` | 发布/撤回/void/ack状态及contentVersion，明确确认 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/advance-allocation.tsx` | capability、整数分、当前金额界限、版本和原key | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/calculation-history.tsx` | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/common.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/company.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/detail-pages.tsx` | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/detail.tsx` | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/fields.tsx` | 金额、单位、日期与不重复扣款的明确输入 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/finance-actions.tsx` | capability、整数分、当前金额界限、版本和原key | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/intent-fields.tsx` | 金额、单位、日期与不重复扣款的明确输入 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/list.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/person-picker.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/policies.tsx` | 原生配置、结构测试、发布CAS、版本不改旧单 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/policy-editor.tsx` | 原生配置、结构测试、发布CAS、版本不改旧单 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/preview.tsx` | 输入变化失效、generation/abort、双指纹、全部来源分页 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/quantity-picker.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/recovery-cleanup.tsx` | 原信封白名单/深拷贝/TTL/身份/显式登出；不伪成功 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/recovery.ts` | 原信封白名单/深拷贝/TTL/身份/显式登出；不伪成功 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/results.tsx` | 冻结/当前分离，未知不补0，授权精确来源，旧版本只读 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/use-payroll.tsx` | 身份隔离、读撤权、写入互斥、初次/恢复拒绝与迟到响应 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement/validation.ts` | 金额、单位、日期与不重复扣款的明确输入 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/payroll-settlement-workspace.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/lib/hr-payroll-settlement-client.ts` | 固定同源API与typed响应、无组件裸fetch | 静态通过；真实UI待候选服务 |
| `src/routes/hr-payroll-settlement.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/employee-workspace.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/blocks/hr/workspace/navigation.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `src/routes/__root.tsx` | 入口能力、user/company/目标隔离、页面加载/错误状态 | 静态通过；真实UI待候选服务 |
| `messages/en.json` | 中英同键、状态不混淆、无私密样例或日志 | 静态通过；真实UI待候选服务 |
| `messages/zh.json` | 中英同键、状态不混淆、无私密样例或日志 | 静态通过；真实UI待候选服务 |

## 实际局部测试与待验边界

`node --import tsx --test tests/hr-payroll-settlement-web.test.ts`：9/9通过，日志 `focused-v1.txt`。这是纯客户端输入/信封/传输错误/状态标签检查，不是React页面或真实服务器验收。

后续必须实际验证：不同创建者/审核者；政策发布；完整预览多页；预支变更重算；发布→本人已阅→撤回→重发；未付无占用void/reopen；真实未知提交后截断、撤权403与恢复原key；旧工资/旧APK和新工资门禁；跨公司/改绑及精确历史。未验证分支不能用“代码存在”代替。
