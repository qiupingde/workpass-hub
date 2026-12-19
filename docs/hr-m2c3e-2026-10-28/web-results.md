# C3E 桌面浏览器验收

由 product_audit 使用独立 Chrome 标签，在本机独立合成公司操作真实表单。候选1为 `localhost:3158`；未知响应代理仅将同主机3119转到3158，并严格限定一张测试草稿。未使用页面脚本、隐藏浏览器存储或数据库写入代替原生操作。

记录分为11组连续业务场景，**不是11个独立自动化方法，也不是每个分支均中英文重复**。逐组状态及原始AX路径见 [机器记录](web-results.json)。原生截图为JPEG；完整AX补充当前视口之外的内容，截图数量不作为用例数量。

## 准备与执行时点

- [准备证明](web/seed-proof.json)记录27次真实HTTP准备写入：两名合成人员、授权派工、班次、公司公假、旧M1分钟政策/余额、PH组件政策及一个改日前保存的模拟快照。准备未创建个人公假单，不能计作原生UI覆盖。
- 中文创建/更正、英文取消、英文创建与未知确认恢复、员工及主管读取均在候选1实际执行。候选1构建/全量测试由根报告说明。
- 候选2仅将两处漏译中文提示修正；[候选1源](web/source-candidate1.json)和[候选2源](web/source-candidate2.json)分别保留。原候选1中文文件按原hash保存于[原字节](web/messages-zh-candidate1.json.txt)，不改旧证据。候选2在 `localhost:3168` 实际重新打开原01/06快照，中文说明、normal480/PH0、只读及公司日历v1均核对通过；[AX](web/31-candidate2-old-snapshot-zh-fixed.txt)与[目视截图](web/31-candidate2-old-snapshot-zh-fixed.jpg)记录此独立只读复验，不代表11组业务流程在候选2重跑。
- [原8项客户端测试](web/client-tests-candidate1.txt)及[修译后同8项重跑](web/client-tests-candidate2.txt)均通过；[2项词典断言](web/dictionary-candidate2.json)只验证文字键，不能当新增业务用例。

## 实际结果

| ID    | 实际动作与断言                                                                                                                                                            | 直接证据                                                                                                                                                                                                                                                                                                           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| E-W01 | 中文按人员、公司有效公假选项创建草稿；依据、管理理由和员工说明各自保存，草稿不改变日期。                                                                                  | [草稿AX](web/01-native-draft-zh.txt)                                                                                                                                                                                                                                                                               |
| E-W02 | 预览原01/04→个人01/06，展开原09–17排班精确来源，影响页真实为空；理由与勾选后原生确认。                                                                                    | [预览](web/02-preview-source-and-empty-impacts-zh.txt)、[确认](web/03-confirmed-zh.jpg)                                                                                                                                                                                                                            |
| E-W03 | 同一更正草稿的01/09另一公假和01/10工作覆盖均阻止确认；01/08休息班目标仅预览，未声称确认或新增工作。                                                                       | [公假冲突](web/04-other-ph-blocked.txt)、[工作覆盖](web/05-working-override-blocked.txt)、[休息日预览](web/06-rest-target-preview-only.txt)                                                                                                                                                                        |
| E-W04 | 更正为01/07后精确旧01/06记录成为已替代；原说明、确认时点保留，旧记录无编辑/取消按钮。                                                                                     | [旧确认历史](web/07-superseded-original-history.txt)                                                                                                                                                                                                                                                               |
| E-W05 | 员工读取两条本人当前/历史记录和逐日日型；管理理由/适用依据不出现，无确认/编辑；01/04恢复普通分类、01/07适用PH。                                                           | [本人详情](web/08-employee-detail-redacted.txt)、[本人日型](web/09-employee-current-days-zh.txt)                                                                                                                                                                                                                   |
| E-W06 | 旧分钟资金模式的managed请假01/04–07预览1440分钟/可用9600，包含4天解释，01/07免计假；改结束日后预览失效/提交禁用，重预览后实际提交待审批并保存解释。                       | [预览](web/10-managed-legacy-preview-day-explanations.txt)、[失效](web/11-managed-input-change-disables-submit.txt)、[提交](web/12-managed-submitted-frozen-explanations.txt)                                                                                                                                      |
| E-W07 | 已采用的待审批请假阻止个人公假取消，理由/勾选不能绕过；影响页1条可打开精确请假。HR按原流程驳回后，重新预览解除阻挡。                                                      | [采用保护及精确来源](web/13-adopted-leave-cancel-blocked-exact-source.txt)、[重预览](web/14-cancel-repreview-after-leave-rejected.txt)                                                                                                                                                                             |
| E-W08 | 当前01/07模拟09–17仍计划480，分类为PH480/normal0；旧01/06快照仍normal480/PH0且只读，不补当前个人来源。发现中文missing-source提示漏译，原候选1证据保留。                   | [当前模拟](web/15-current-personal-ph-480-preview.txt)、[旧快照](web/16-old-snapshot-no-current-backfill.txt)                                                                                                                                                                                                      |
| E-W09 | 原确认单使组件改动被阻止；英文原生取消后可配置组件。增加无关02/01日历日期并保存/重载仍保留组件；明确选择未配置才清除，然后重新选择配置。                                  | [阻止改组件](web/17-calendar-component-change-adopted-blocked.jpg)、[英文取消](web/18-native-cancelled-en.jpg)、[保留](web/19-component-preserved-after-unrelated-save.jpg)、[显式清除](web/20-component-explicit-clear.txt)                                                                                       |
| E-W10 | 英文新01/18→20草稿原生确认：上游已成功但响应截断；回执读取也截断，unknown仍保留。真实会员403清旧详情，撤权重载仍拒绝；同身份恢复后重载找回原请求，按原键/原body重试成功。 | [未知](web/22b-unknown-recovery-panel.jpg)、[读失败](web/23b-receipt-error-settled.jpg)、[403](web/24-real-receipt-403-clears-private-detail.jpg)、[撤权重载](web/25-revoked-reload-no-private-state.txt)、[恢复](web/26-same-identity-restored-original-unknown.txt)、[成功](web/27-original-retry-confirmed.jpg) |
| E-W11 | 完整派工主管在01/20只读PH安全摘要，无个人HR详情链接/管理理由；手输精确个人记录URL也不授予访问。对照员工同日仍普通日及09–17原安排。                                        | [主管最小来源](web/28-foreman-day-minimal-no-personal-source-link.txt)、[精确记录拒绝](web/29-foreman-personal-record-denied.jpg)、[他人不受影响](web/30-comparison-no-personal-override.txt)                                                                                                                      |

未知恢复的[后端独立证据](web-recovery/README.md)记录两个POST的body/key/result三hash相同、1个确认receipt、1条confirm审计、1个组件election，两日revision各仅增加1，canonical工时哈希未变。原会员已恢复、专用代理已停止。[最终只读核对](web-recovery/final.json)与13个原始安全文件按hash原样归档；本报告不从截图推断事务次数。

## 边界与观察

未在Web原生重复页2人员/历史/影响列表、跨夜所有来源、工资/计量/资金全部保护组合、未决请求切公司/登出组合、受限日期主管流程。它们仅按各自服务、Android或focused测试的实际范围引用，不能标为此Web实操通过。原生验证的跨模块计算是排班模拟，未伪称真实设备采集、薪资采用或法定权益认证。

测试过程中一次月份更新造成旧AX节点失效，重读后继续；一次测试者手工使用不支持的`/en/`前缀得到404，实际English按钮使用正确的无前缀路由并保留company/id。这两项是测试操作问题，不记作产品缺陷。23号截图捕获了短暂in-flight，稳定结果以23b为准。

本批两个中文漏译已经最小修复，未更改保存历史、计算或权限行为。旧历史提示已在候选2实际目视复验；`holiday_source_changed` 的修译由词典断言验证，本轮未再触发该服务错误来手测提示。Android实际分页见其独立报告，不能作为Web第2页手测的替代。整个HR需求仍未完成；对照范围与剩余目标见本批根需求矩阵和完整完成计划。

逐文件静态安全复核见 [Web安全清单](web-security-review.md)；最终hash见 [Web manifest](web-manifest.json)。
