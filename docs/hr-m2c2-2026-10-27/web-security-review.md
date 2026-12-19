# C2 Web逐文件安全复核

范围为24个Web运行/i18n/导航文件及1个helper测试；按仓库security-scan清单手工复核。**本范围无未决HIGH/MEDIUM**；并不代替根任务最终worktree/staged确定性扫描。最新运行源码包括published/cancelled快照标签及历史readOnly显示，candidate5最终中英历史与发布快照标签已实际回读。

| 级别         | 位置                | 结论                                                        | 处理                                   |
| ------------ | ------------------- | ----------------------------------------------------------- | -------------------------------------- |
| HIGH/MEDIUM  | 本批Web范围         | 未发现可达未修复项                                          | 保持当前权限、原请求恢复与精确详情边界 |
| LOW/界面观察 | plans/items/history | 发布状态已candidate3复验；快照/只读标签candidate5已实际复验 | 取消标签仍仅静态复核；不扩大成安全漏洞 |

## 逐文件覆盖

- [src/blocks/hr/roster-workspace.tsx](../../src/blocks/hr/roster-workspace.tsx)：认证读取、公司/用户 Query key、URL 公司保留、迟到导航身份检查；401/403 不沿用旧用户。
- [src/blocks/hr/roster/company.tsx](../../src/blocks/hr/roster/company.tsx)：configuration 能力门控；公司/角色变化卸载旧表单；撤权清未知请求；只读账号仅精确日/历史。
- [src/blocks/hr/roster/use-roster.tsx](../../src/blocks/hr/roster/use-roster.tsx)：typed API、当前身份上下文、原命令同 key 恢复、未知结果阻止新写、明确错误重新鉴权、响应形状验证、卸载后禁止 UI 回填。
- [src/blocks/hr/roster/recovery.ts](../../src/blocks/hr/roster/recovery.ts)：同 origin/user/company、24h、512KiB；仅原输入命令，不保存候选姓名/服务器响应/附件/凭据；损坏不自动换 key。
- [src/blocks/hr/roster/recovery-cleanup.tsx](../../src/blocks/hr/roster/recovery-cleanup.tsx)：确认退出或401/403清旧 journal；网络故障保留未知写，避免重复执行。
- [src/blocks/hr/roster/preview-runner.ts](../../src/blocks/hr/roster/preview-runner.ts)：POST推进后精确GET新version；捕获名单/hash/人数保持；中断、错误及无进度停止；不会自动发布。
- [src/blocks/hr/roster/common.tsx](../../src/blocks/hr/roster/common.tsx)：fetch/error 时不展示旧缓存；安全文本标签；未知码兜底。
- [src/blocks/hr/roster/validation.ts](../../src/blocks/hr/roster/validation.ts)：日期 ISO 往返、2000–2199，拒绝2月31日等滚动日期。
- [src/blocks/hr/roster/pickers.tsx](../../src/blocks/hr/roster/pickers.tsx)：真正分页和跨页选择；全匹配显式固定；withdraw 从 sourcePlanId 原计划候选取数；发布班次精确版本。
- [src/blocks/hr/roster/teams.tsx](../../src/blocks/hr/roster/teams.tsx)：团队/人员有效期及状态明确；人员/团队不可借编辑改身份；停用不暗中撤排班，展示未来影响。
- [src/blocks/hr/roster/target-editor.tsx](../../src/blocks/hr/roster/target-editor.tsx)：复用分钟/休息编辑器；跨夜与break范围校验；显式未安排只可最高层；无第二套计算器。
- [src/blocks/hr/roster/create.tsx](../../src/blocks/hr/roster/create.tsx)：固定名单请求；日期/星期/锁定排除；两种复制及缺失来源行为；withdraw 使用原 planId，不假设当前成员。
- [src/blocks/hr/roster/plans.tsx](../../src/blocks/hr/roster/plans.tsx)：真分页、自动分段预览、停止恢复、原子发布说明；确认绑定version+manifest；撤下独立草稿而非直接取消已发布源。 已发布/取消状态优先，确认仍绑定version+manifest。
- [src/blocks/hr/roster/items.tsx](../../src/blocks/hr/roster/items.tsx)：unavailable 不呈现旧字段；逐项覆盖/排除/替代源必须明确；withdraw 只发送排除/理由；精确工时详情复用原鉴权。 发布/取消前后来源标保存快照，不以其替代当前精确day。
- [src/blocks/hr/roster/source-summary.tsx](../../src/blocks/hr/roster/source-summary.tsx)：React 文本渲染；来源优先层与发布修订明确；不把模板复制说成日例外。
- [src/blocks/hr/roster/day.tsx](../../src/blocks/hr/roster/day.tsx)：精确人/日；锁/解锁按当前capability；未安排日可锁；历史独立查询不被当前来源403挡住；来源详情重新鉴权。
- [src/blocks/hr/roster/history.tsx](../../src/blocks/hr/roster/history.tsx)：独立分页历史；精确旧snapshot/calculation ID，不扫描前20；全部只读，不采用历史canSave授新写权限。 仅保存记录自身已有scheduleSource可展示，缺字段不回填；快照传readOnly。
- [src/blocks/hr/scheduling-workspace.tsx](../../src/blocks/hr/scheduling-workspace.tsx)：新增内部排班入口保留companyId；无外部URL。
- [src/blocks/hr/workspace/navigation.tsx](../../src/blocks/hr/workspace/navigation.tsx)：管理入口受schedule.manage门控，接口独立判权。
- [src/routes/hr-roster.tsx](../../src/routes/hr-roster.tsx)：展示路由无写操作；运行时API负责身份与公司权限。
- [src/routes/\_\_root.tsx](../../src/routes/__root.tsx)：只挂同域原请求恢复的退出清理组件。
- [messages/en.json](../../messages/en.json)：244条C2中英文配对；无敏感fixture/密钥；未知原因安全兜底。
- [messages/zh.json](../../messages/zh.json)：同上；公开界面不用JSON输入框代替产品编辑器。
- [tests/hr-roster-web.test.mjs](../../tests/hr-roster-web.test.mjs)：10独立helper case，日期/预览/未知写/身份恢复；不冒充浏览器或真实HTTP验收。
- [src/blocks/hr/scheduling-workspace/preview-result.tsx](../../src/blocks/hr/scheduling-workspace/preview-result.tsx)：新增可选readOnly只改状态语义，默认false；仅C2历史传入，无保存/锁/审批按钮或权限改变。

## 关键链路与限界

- 所有业务读取/写入经typed API；公司/当前用户属于query key；错误或refetch期间隐藏旧详情。管理能力来自当次configuration；后端始终独立重新授权。React文本渲染，没有新HTML注入、外部URL获取、上传或依赖。
- 原结果未知命令按origin/user/company隔离，限制24小时/512KiB，只保存原输入与key。退出/401/403清理；损坏不自动换key重发；候选姓名、服务响应、附件和凭据不存储。跨公司后不显示或执行旧信封。
- 自动预览POST→GET新version，每步新key；停止/卸载/错误后无后续POST；GET不推进。发布另确认当前version+manifest，不把预览等同发布。
- 历史与当前day独立权限读取。SourceSummary仅显示保存对象已有字段，不能回填今日来源或借历史canSave获得按钮；旧JSON仍未改写。
- 独立发现的后端跨夜历史站点/日期MEDIUM由根任务修复：新记录冻结readScopes，旧记录保守站点×完整span；最新MATERIALIZED CTE与exact范围一致。此处为源码复核，真实D1结果归根任务专项证据。
- 最终tsc通过、244对roster中英静态键无缺漏；10项helper验证仅为日期/预览/恢复逻辑，不冒充浏览器网络故障注入。root记录的实际UI事实与最终文案复验见[Web报告](web-results.md)。
- 最终源码sha及范围见[manifest](web-source-manifest.json)；此前build证据不倒改为这些最新hash。
