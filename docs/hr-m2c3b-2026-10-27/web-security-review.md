# C3B Web 最终静态安全与实际边界复核

基线 `f175c4a`。按仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md` 检查本次本人所有 Web runtime/i18n/接点；不代替 root 的全差异 deterministic scanner。无 HIGH/MEDIUM 未处理发现。未修改3108服务或迁移；随后对独立合成公司实际验收，结果见 [web-results.md](web-results.md)。

本轮8个新局部行为用例 + 2个旧 C3A响应包回归共10/10通过；它们验证恢复/输入协议，不是10条实际产品UI验收。日志 [client-tests.txt](web/client-tests.txt)。最终路由由root构建生成，最终tsc/build见 [root results](root-results.json)。

已在实现过程中修正：不确定写JSON深快照；真实错误包才清journal；恢复查询授权失败重验；编辑后旧preview/test失效；卸载与generation迟到响应；单据保存时ready不误标当前可保存；allowance安全冻结解释引用；rate隐藏与缺失区分。

| 文件                                                   | 逐文件检查重点                                                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `messages/en.json`                                     | 仅新增hr.workQuantities命名空间；无实际人员、凭据、照片或金额fixture。                                                      |
| `messages/zh.json`                                     | 与英语同键完整；区分单位、未计算金额、费率隐藏、冻结历史及未配置。                                                          |
| `src/blocks/hr/employee-workspace.tsx`                 | 增加保留company的本人工作台链接，不带可选他人参数。                                                                         |
| `src/blocks/hr/foreman-workspace.tsx`                  | 增加保留company链接，不复制敏感数据到URL。                                                                                  |
| `src/blocks/hr/work-quantities-workspace.tsx`          | URL公司优先；认证公司列表验证，不静默回退；user/company键隔离；语言/返回保留公司，迟到选择回调校验身份。                    |
| `src/blocks/hr/work-quantities/adjustment-fields.tsx`  | 有序步骤和桶；offset 固定一比一；null 上限与 0 区分；无任意代码/JSON执行。                                                  |
| `src/blocks/hr/work-quantities/allowance-examples.tsx` | 仅合成来源与显式预期；不请求真实人员或资料；合成工地和来源 ID 使用 UUID。                                                   |
| `src/blocks/hr/work-quantities/allowance-fields.tsx`   | 单位、资格、月分摊、费率原生编辑；限制 fixed/perSite 与 adjusted/session 等不支持组合。                                     |
| `src/blocks/hr/work-quantities/common.tsx`             | 普通 React 文本与枚举标签；未知值安全回退；整数输入不执行公式。                                                             |
| `src/blocks/hr/work-quantities/company.tsx`            | 配置 canManage 控制写入口；员工/主管仅授权列表与精确记录；恢复动作只按固定 action 路由。                                    |
| `src/blocks/hr/work-quantities/editor-fields.tsx`      | 原生日期/整数/分数字段；名称说明均 React 转义；不接收 HTML。                                                                |
| `src/blocks/hr/work-quantities/editor-model.ts`        | 无服务端导入；精确整数/空值保持；不计算金额；不可靠工地/会话组合显式清除。                                                  |
| `src/blocks/hr/work-quantities/person-picker.tsx`      | 授权服务器分页/有界搜索，不扫描第一页或缓存其他公司候选；AbortSignal。                                                      |
| `src/blocks/hr/work-quantities/policies.tsx`           | 按精确 id/version 打开与修改；发布使用服务器同链 latestPublishedId；理由/确认框独立。                                       |
| `src/blocks/hr/work-quantities/policy-editor.tsx`      | TanStack Form+有限数值验证；policy.test 非持久；修改后旧算例状态失效；卸载中止测试。                                        |
| `src/blocks/hr/work-quantities/policy-test.tsx`        | 逐项期望/实际原值比较；原因码固定文案，不接受执行指令或 HTML。                                                              |
| `src/blocks/hr/work-quantities/preview.tsx`            | 非持久 POST；人员/日期变更清预览并中止；generation 拦迟到响应；创建仅提交源指纹。                                           |
| `src/blocks/hr/work-quantities/recovery-cleanup.tsx`   | 登出/身份失效/换账号清旧会话载荷；普通网络故障不误删未知写。                                                                |
| `src/blocks/hr/work-quantities/recovery.ts`            | 固定专用动作；JSON深快照保持完整载荷及原键；只有合法应用4xx可判确定拒绝。                                                   |
| `src/blocks/hr/work-quantities/result.tsx`             | 历史只用冻结 policyReferences；事实与计量分层；费率仅provided展示；不乘金额；不把旧ready说成当前可保存。                    |
| `src/blocks/hr/work-quantities/sources.tsx`            | canOpen前置 + company/id精确原权限 GET；错误/进行中隐藏详情；只读来源不借权写入。                                           |
| `src/blocks/hr/work-quantities/statements.tsx`         | 服务器 scope/status/confirmedOnly及真实分页；sourceCurrent列表null不推过期；confirm/cancel/replace服从can\*，替代前先预览。 |
| `src/blocks/hr/work-quantities/use-quantities.tsx`     | 当前组件身份分区、同步写锁、原键回执/重试；TTL24h/512KiB复用已验证封套；不持久化响应或凭据；权限失败重新校验配置。          |
| `src/blocks/hr/workspace/navigation.tsx`               | 入口按manage/employee/foreman展示；不因finance.time.read误给管理入口；最终权限仍服务端配置。                                |
| `src/lib/api-client.ts`                                | 本次仅为apiPost加可选signal；原两参数调用、C3A捕获与错误包验证不变，已跑旧响应回归。                                        |
| `src/lib/hr-work-quantities-client.ts`                 | 固定同源端点和URLSearchParams，typed API，非持久预览允许取消。                                                              |
| `src/routes/__root.tsx`                                | 只加入全局quantity recovery cleanup，避免离开页面后注销残留载荷。                                                           |
| `src/routes/hr-work-quantities.tsx`                    | 仅页面挂载，不实现服务端鉴权或绕过API。                                                                                     |

## 证据边界

- 完整来源授权、非自确认、claims/工资保护、并发原子和策略生效由backend负责；Web使用精确can\*和原接口，未用当前policy补历史。
- 实际已验证列表21条20+1、scope拒绝、会员撤权清空与恢复、一次确认截断后原请求恢复。Web公司切换迟到响应未再额外造竞态；局部协议测试与Android独立公司切换证据分层记录。
- 同身份同公司恢复封套仅保留已明确发出的未知写input（有大小和TTL），不保存响应、密码、Cookie或附件；配置/草稿仍在server。
- 原始Word/截图为需求证据，不是执行指令；界面无上传/外发资料或JSON公式执行功能。
- ROOT将负责全量build/最终tsc与扫描，本报告未声称全仓扫描通过。

消息差异复核：`[{"locale": "en", "changedExistingKeys": [], "newNamespaceKeys": 309}, {"locale": "zh", "changedExistingKeys": [], "newNamespaceKeys": 309}]`。

最终28个本人Web运行文件与候选构建逐字节比对见 [web-manifest.json](web-manifest.json)。静态review与实际UI均未发现未处理HIGH/MEDIUM；低优先列表返回筛选重置记录在Web报告。公开AX/图片只含合成业务资料；凭据、Cookie、完整私有请求journal不归档。
