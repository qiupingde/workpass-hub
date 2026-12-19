# 请假审批：原文、当前行为与可编辑流程的差距

当前支持**固定单级请假审批**，不支持任意编辑审批流程。管理员、HR 或满足整段日期派工范围的工头可以批准/驳回；员工不能自审。提交后首次有效决定完成审批，不会再进入第二级。

## 原文到底要求了什么

原始两份 Word 的请假要求是记录年假、病假、住院假、其他假、MC，并自动计算假期余额。原文有“IPA 批准”，但它是工作准证申请状态，不能解释为员工请假流程配置。

| 来源                  | 原文 / 定位                                                                  | 含义                                                   |
| --------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------ |
| W1:T09:R007           | Annual / Sick / Hospitalisation / Other Leave 各类假期；手动录入             | 假期类别与记录                                         |
| W1:T09:R009           | Leave Balance 假期余额；系统计算                                             | 假额计算                                               |
| W2:T06:R002           | Annual Leave 年假；手动录入（系统按入职日累计）                              | 年假累计                                               |
| W2:T06:R006           | Leave Balance 假期余额；系统计算                                             | 假额计算                                               |
| W3:T11:R006 / LEV-005 | 提交、批准、驳回、取消和撤回分别处理额度占用；并发申请不会让可用余额穿透。   | 后续检查点提出审批状态和余额一致性，未定义可编辑审批链 |
| W3:T11:R009 / LEV-008 | 员工能查申请历史、审批意见及当期余额快照；工资单上的假期余额口径与页面相符。 | 历史、意见、余额快照                                   |

对三份文档的完整正文段落/表格文本检索了“审批流程、多级审批、任意编辑、代理审批、流程编辑、审批链、自定义审批、指定审批、条件分支”，未发现匹配。原始文档不含插图，第三份报告的 32 张嵌入图片未在本审计重新 OCR 或逐张验收，因此这个结论限定为**可提取正文及表格**。第三份报告引用的竞品截图也不自动成为原始两份 Word 的要求。

“可任意编辑审批流程”是本轮用户新增提出的能力询问，属于待规划增强能力；询问本身不表示已批准实施整个引擎，不能写成此前已完成，也不能倒写成原始 Word 已定义多级、条件或代理机制。

## 当前实现和实测边界

| 能力       | 当前行为                                                                                  | 代码证据 / 实际用例                                                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 发起申请   | 当前账号绑定人员；annual、sick、unpaid、other；整日 1–31 天；原因必填；不接受代填人员身份 | [leave.ts](../../src/modules/hr/leave.ts) 的 submitInput/ownPerson；`submit binds the caller, paginates and handles concurrent retries with one audit`                                                                              |
| 审核候选人 | admin/hr 可审公司范围内他人；foreman 要覆盖申请中每一个日历日；非本人、非同一申请用户     | 同文件 reviewScope/foremanScope；`review requires every assignment date, rejects gaps and foreign IDs, and forbids self approval`、`adjacent assignments cover every leave date, and withdrawing coverage removes review authority` |
| 决定       | pending → approved / rejected；申请人仅可取消 pending                                     | 同文件 leaveCommand；`two reviewers cannot approve and reject the same version or repeat a terminal transition`                                                                                                                     |
| 权限变化   | 落库前重验当前成员、绑定和审核权限；旧上下文不能绕过                                      | `revoked reviewer role blocks a stale context without a transition or audit`、`HTTP refreshes company access and employee binding on an existing authenticated session`                                                             |
| 并发与重放 | 同版本只接受一个终态决定；幂等请求不重复建单                                              | `competing review and withdrawal commit one final state and transition audit`、`rebinding and promoting an applicant does not allow self approval or idempotency key reuse`                                                         |
| 通知       | 主管待办和本人近期结果为站内投影；标读不审批；撤回后待办同步消失                          | [mobile-inbox.ts](../../src/server/hr/mobile-inbox.ts)、[backend-results.json](./backend-results.json) 中 inbox 逐用例                                                                                                              |
| 工资与假额 | 批准请假**不生成工资扣减、工时或余额流水**                                                | `withdrawal and rejection release dates; approval is final and creates no payroll or time`                                                                                                                                          |

上述用例的本轮日志位置、执行状态、测试源代码行在 [backend-results.json](./backend-results.json) 和 [TEST-EVIDENCE.md](./TEST-EVIDENCE.md)，采用隔离 SQLite；另有本地 workerd D1 的请假测试。它们验证当前固定流程，不能证明下面尚未实现的流程编辑器。

## 要支持编辑审批流程，还缺什么

| 增强要求                 | 当前缺口                                 | 建议可验收行为                                                   |
| ------------------------ | ---------------------------------------- | ---------------------------------------------------------------- |
| 公司级流程定义           | 无 workflow definition、草稿、发布实体   | HR 在公司内配置并预览；未发布草稿不影响申请                      |
| 多级节点与顺序           | 单个 reviewedBy/reviewedAt，终态一次结束 | 两级顺序审批：一级通过后只产生二级待办；任一级驳回终止           |
| 指定人 / 岗位 / 直属主管 | 当前是角色+派工范围，无法编辑审批人      | 可指名本公司有效审批人；无主管、离职、本人和越权候选应有明确处理 |
| 条件路由                 | 无天数、假别、人员组等条件表达式         | 例如 1–2 天一级、3 天以上两级；边界天数和多条件冲突有预览        |
| 会签 / 或签              | 无节点内多个审批任务                     | 所有人通过或任一人通过按配置执行；并发决定不重复推进             |
| 流程版本                 | request.version 只是乐观锁               | 新申请固定绑定发布版本；修改流程不悄悄改变在途申请               |
| 委托 / 代理 / 转交       | 无代理关系、有效期、授权范围和审计       | 原审核人与代理均记录；过期、跨公司、自审和循环代理被拒绝         |
| 撤回 / 重提              | pending 可取消，已批准不可撤回           | 明确撤回条件、下游通知和余额释放；重提保留原申请与审批轨迹       |
| 余额、附件、薪资衔接     | 无额度账本、MC关联、自动扣薪来源         | 申请预占、批准使用、拒绝释放；工资只使用有效版本且不重复扣减     |

编辑器应围绕允许的节点和条件配置，不能允许任意客户端代码执行。建议先验收“公司内两级顺序审批 + 指定审批人 + 按天数分支 + 发布版本绑定 + 禁止自审 + 并发只推进一次”，再扩展会签、代理和复杂撤回。该表是待规划的设计与验收建议，本轮没有实现这些功能。

## 与原文还有关的缺口

即使暂时维持单级审批，原文仍要求年假累计、假额余额和住院假；当前尚未完整实现。半天/小时、MC补件、假期日历、工资自动扣假等是第三份检查点继续扩充的范围。不要只补可视化流程编辑器而忽略原始假额需求。
