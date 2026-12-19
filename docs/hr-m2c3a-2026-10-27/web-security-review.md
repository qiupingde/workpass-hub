# C3-A Web 最终人工安全复核

日期：2026-10-27。基线：60f51e7。依据仓库 .claude/skills/security-scan/SKILL.md 和 references/checklist.md。仅审本轮 Web/client/i18n/route 改动；静态审查与实际浏览器验收分别记录，不替代 root 全仓扫描、服务端原子测试或 Android 验收。最终候选4逐文件 SHA256 见 [web-source-manifest.json](web-source-manifest.json)：35文件中33个运行文件均匹配根构建清单，另2个为客户端测试。

## 结论与已修正边界

本轮逐文件人工复核未发现尚未解决的 HIGH/MEDIUM。实际 [8个 helper 用例](web/web-helper-tests.txt)和[2个响应解析用例](web/web-response-tests.txt)通过；后者含12个损坏回包组合。[最终TypeScript检查](web/web-typecheck-final.txt) exit0。中英文实际浏览器链路与最终候选4撤权/恢复证据见 [web-results.md](web-results.md)。

| 级别          | 位置                                              | 发现及最终结果                                                                                                                                                                               |
| ------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MEDIUM，已修  | api-client.ts / use-work-limits.tsx / company.tsx | 原截断409回包可能被当作确定拒绝而丢失未知请求。新增responseValidated，只由合法应用错误包允许4xx清理；损坏200/409/503均保留。响应测试通过，真实上游成功后截断→刷新→原键原载荷恢复C3-W13通过。 |
| LOW，已修     | policies.tsx / usage.tsx                          | 明确提交按钮类型，候选2实际保存/读取通过。                                                                                                                                                   |
| LOW，已修     | gateway.tsx / assessment.tsx / policies.tsx       | 同路由精确ID导航不刷新、旧评估策略误标当前；最终候选4 C3-W11/12实际通过。                                                                                                                    |
| LOW，已补说明 | time-batches/units.tsx                            | blocked后关闭弹层已有刷新恢复路径，C3-W07实际走通；最终补明确提示，仅文案静态复核，不声称又手测一个新单元。                                                                                  |

- 接受正式 Summary 列表契约：列表不取完整 operation、原因或授权；sourceCurrent=null 明示尚未核验，精确详情再获真实能力。未将 null 当失效。
- 警告成功回执独立展示“已执行”，不当阻断、不自动申请例外或重复保存；384条服务器合法最大量在512条渲染保护内。
- A→B→A 使用递增 generation，而不只比较公司字符串；迟到失败/警告不能重新打开旧输入。
- 授权原操作执行后关闭对应原 time.save 表单，并隐藏该 modal 的原操作入口，避免同一新单被再次保存。
- 新预览失败立即清除上一次评估；详情 QueryBody 重验中或错误时隐藏旧数据。

## 文件覆盖

| 文件                                               | 实际核对的路径与结果                                                                                                                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| src/lib/api-client.ts                              | POST 捕获只来自实际已发送的四类白名单原端点/动作；top-level reasonCode仅两种；错误自由JSON不进入执行；成功/blocked分支分离，沿用原CSRF/locale请求。                                                                                             |
| src/lib/hr-work-limit-intent.ts                    | 固定端点、命名空间逆映射、深拷贝原输入、去旧执行key/授权；身份generation、logout及迟到过滤；warning整数/枚举/数量保护且仅展示，不生成写操作。                                                                                                   |
| src/lib/hr-work-limits-client.ts                   | URLSearchParams编码，固定同源端点；GET仅读，preview显式POST且不保存。                                                                                                                                                                           |
| src/blocks/hr/work-limits/use-work-limits.tsx      | typed Query以user/company隔离，AbortSignal、gcTime=0；未知命令仅同源/同人/同公司保存原payload+key，512KiB/24h；当前授权配置先读；receipt未命中不换key；只有responseValidated确定4xx才能删除journal；损坏/截断回包保留unknown；blocked不报成功。 |
| src/blocks/hr/work-limits/gateway.tsx              | session与generation匹配，切公司/退出清modal和warning，旧用户待恢复信封清理；敏感输入仅内存或已明确发送的unknown原请求，组件不裸fetch；同路由精确链接只导航固定本地路径/编码参数，不接受外部地址。                                               |
| src/blocks/hr/work-limits/company.tsx              | 配置company/user必须匹配；canManage/canEvaluate/canReview入口；仅合法应用错误包的配置401/403/404清本身份恢复信封；列表/精确详情分开。                                                                                                           |
| src/blocks/hr/work-limits/policies.tsx             | 名称文本渲染；明确阶段/周起始；0分钟合法、窗口技术上界、1–6唯一规则；草稿/发布版复制不同；发布expectedCurrentId；停用理由和确认；无法规默认。                                                                                                   |
| src/blocks/hr/work-limits/assessment.tsx           | 只显示服务器聚合，不扫描当前页累计；normal+OT与OT分开，负/零净增说明；所有姓名/策略字符串React文本渲染。                                                                                                                                        |
| src/blocks/hr/work-limits/evaluations.tsx          | 只有用户明确创建评估才持久；C1先精确GET刷新header，inputHash变化拒绝；preview失败清旧数据；Summary无当前能力推断；精确例外申请依sourceCurrent+canRequestException。                                                                             |
| src/blocks/hr/work-limits/exceptions.tsx           | 审批/撤回原因与确认；批准不是执行；执行依canExecute、两层sourceCurrent、精确authorization；使用服务器保存原operation，重新调用原端点，新执行key；生成单据精确详情重新鉴权。                                                                     |
| src/blocks/hr/work-limits/usage.tsx                | 仅当前可读timesheetId聚合查询，不接任意person/date；精确单据capability决定提交/批准预览，重验错误期间不显示旧操作预览。                                                                                                                         |
| src/blocks/hr/work-limits/common.tsx               | 文本标签、未知状态安全fallback，无HTML解释、外部href或服务器秘密。                                                                                                                                                                              |
| src/blocks/hr/work-limits-workspace.tsx            | URL公司优先、后端bootstrap授权；切公司key卸载，清精确选择；返回HR/双语保留上下文；无权限不自行回退其它公司。                                                                                                                                    |
| src/routes/hr-work-limits.tsx                      | 普通页面组件；实际数据由授权API供给，无route loader旁路。                                                                                                                                                                                       |
| src/routes/\_\_root.tsx                            | global gateway只监听受控事件，不自动创建评估/执行命令。                                                                                                                                                                                         |
| src/components/hr/record-form.tsx                  | inspect按钮type=button，不绕过原提交，也不将结果作为成功；原输入仅交明确调用者。                                                                                                                                                                |
| src/blocks/hr/workspace/CommonForms.tsx            | time.save预览复用同一base/transform，非time动作不捕获。                                                                                                                                                                                         |
| src/blocks/hr/workspace/dialogs.tsx                | 授权time.save完成只关闭有inspect的原工时表单；事件已核对身份generation。                                                                                                                                                                        |
| src/blocks/hr/workspace/state.tsx                  | 主工作台当前身份/公司注册scope，401/403身份归空；清理不能注销较新generation。                                                                                                                                                                   |
| src/blocks/hr/workspace/navigation.tsx             | 配置与聚合入口按已有time.read/work_limits管理或审批权限显示；内部链接保留company。                                                                                                                                                              |
| src/blocks/hr/workspace/time.tsx                   | 每条精确ID的只读累计链接，无前20条扫描或客户端累计。                                                                                                                                                                                            |
| src/blocks/hr/conflicts/time-actions.tsx           | 既有动作caps仍有效，预览使用精确id/version/原字段；授权成功关闭该id编辑；不自动批准/作废。                                                                                                                                                      |
| src/blocks/hr/time-batches/units.tsx               | 原unit.canSave/canSubmit决定评估入口，携带整unit id/version/revision/hash，不拆单消费例外；错误后只提示已有Refresh/preview路径，不绕过caps。                                                                                                    |
| src/blocks/hr/time-batches/detail.tsx              | 将当前ctx.companyId传给单元入口，不由目标id反推公司。                                                                                                                                                                                           |
| src/blocks/hr/time-batches-workspace.tsx           | 登记当前user/company scope；切公司清旧generation。                                                                                                                                                                                              |
| src/blocks/hr/attendance-workspace/calculation.tsx | 仅已保存ready且canCreateDrafts结果可预览原drafts.create，带精确calculationId/fingerprint；无额外自动保存。                                                                                                                                      |
| src/blocks/hr/attendance-workspace.tsx             | 当前user/company scope，session401/403不可恢复旧意图。                                                                                                                                                                                          |
| src/blocks/hr/roster-workspace.tsx                 | 只加scope以覆盖既有可达实际工时操作；未修改C2业务语义/旧JSON。                                                                                                                                                                                  |
| src/blocks/hr/leave-workspace.tsx                  | 当前公司子树scope用于冲突精确工时操作；卸载清generation。                                                                                                                                                                                       |
| src/blocks/hr/foreman-workspace.tsx                | 只加公司内入口；服务器仍按主管授权限定目标，跨site只给聚合。                                                                                                                                                                                    |
| src/blocks/hr/employee-workspace.tsx               | 本人工时精确usage链接；不新增员工写入/审批能力。                                                                                                                                                                                                |
| messages/en.json / messages/zh.json                | 167对本轮键，literal引用无缺漏；阈值不写成法定值，成功警告与阻断、批准与执行、摘要未检查与失效分别表述。                                                                                                                                        |
| tests/hr-work-limits-web.test.mjs                  | 8个纯helper实际用例；没有模拟为真实HTTP/浏览器验收。                                                                                                                                                                                            |
| tests/hr-work-limits-response.test.ts              | 2个真实客户端解析用例，12个损坏409/200/503回包组合和合法应用错误/成功对照；stub仅用于输入回包，不声称网络故障实操。                                                                                                                             |

## 实际验证与未覆盖组合

[浏览器C3-W01–13](web-results.md)实测了未配置、策略草稿/发布v1和v2、中文/英文单条提交超限、另一人审批、原人明确执行、整10人单元阻止/例外/提交、成功warning、24条summary真实20+4分页、精确usage、真实撤权清详情/恢复、旧评估stale与最终历史标签。真实本机代理在上游200成功后截断一次；reload后明确同请求重试，键/载荷/结果/目标四hash一致。代理已停止、未读取浏览器隐藏存储，未外发数据。

日/月与OT/save/approve全部组合、策略停用、拒绝/撤回、派生考勤例外没有在本Web tab逐项重做；引用后端/Android对应证据，不扩大本人工检查结论。C1恢复说明最终文案仅静态复核。A→B→A迟到过滤有helper用例，但没有在浏览器强制制造该竞态。私有fixture密码/Cookie/email值对所归档文本扫描零命中；截图仅合成QA数据。SQL、累计并发、服务端明细scope、生产部署/限流由后端及根专项负责。

## 保留边界

本批actual规范工时累计不等于roster预测/求解、分段扣减、津贴或M3工资金额。未配置公司策略仍走原业务，不意味着法规合规。未增加新依赖、外部网络传输、外部通知、公共附件URL或凭据日志。
