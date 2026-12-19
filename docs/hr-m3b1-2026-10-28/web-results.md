# M3B1 Web 实际验收

本批使用隔离合成公司，由 product_audit 通过 Chrome CUA 原生表单操作。下表是13个证据组，不是13个独立自动测试。没有用截图数量推算覆盖率。原始AX与PNG保留原字节。

候选1完成业务写入及真实丢响应/撤权恢复；候选2只改变两条中英banner，并用候选1一致数据库副本执行最终只读回读。候选1结果不会倒标候选2。

| 组                                                  | 实际结果                                                                                                                                           | 边界与证据                                                                                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1-W01 原生仅津贴用途与确认（candidate1）           | HR原生选择仅计算津贴、预览完整月、保存并确认；明确无adjustment输出，固定月数量1。                                                                  | 默认all/forged模式、旧指纹和原子保护由QP服务测试另证；不是所有津贴公式UI重测。 [AX](web/01-allowance-only-preview.txt)                              |
| B1-W02 原生计薪政策（candidate1）                   | 财务原生配置月薪300001分、calendar_days、rich_counted及30分钟加班采用规则，验证、保存并发布。                                                      | 规则是合成QA配置，不代表法定默认费率或合规结论。 [AX](web/03-native-policy-published.txt)                                                           |
| B1-W03 首半期草稿与独立批准（candidate1）           | 明确截止15日生成9/1–15，posting10月、计划支付10/5；月薪150001+OT3000=153001；固定月津贴deferred；财务创建后无自审按钮，独立admin批准。             | 工资窗口和政策原生；9/5事实/就业/调整政策前置来自真实HTTP准备。计划支付没有实付。 [AX](web/04-first-window-preview.txt)                             |
| B1-W04 先核定首期再新增后期来源（candidate1）       | API脚本先精确读取首期approved才新增9/20来源；原生打开旧未采用only单看到stale且可替代，替代用途锁定only，预览/保存/确认新完整月单成功。             | 新增9/20考勤→补卡/批准→计算/工时核准为API辅助，不冒充工时页面原生录入。工资与计量替代是原生。 [AX](web/06-unadopted-only-stale-replace-allowed.txt) |
| B1-W05 月末津贴与累计舍入（candidate1）             | 后半期9/16–30原生预览/保存/独立finance批准：月薪150000、OT3000、固定津贴101，总153101；两期月薪合计300001，后期调节-1分。                          | 界面只解释服务端金额，没有自行计算权威金额。任意分数/并发范围由独立自动证据另证。 [AX](web/08-monthend-preview-rounding.txt)                        |
| B1-W06 两种月份筛选与同月多单（candidate1）         | posting2026-10 AND coverage2026-09显示两张各自日期单；coverage2026-10保持相同posting得到零条。                                                     | 不是仅客户端过滤首20条；本批该列表只有两条，不宣称列表第二页手测。 [AX](web/10-two-windows-and-filters.txt)                                         |
| B1-W07 31天跨三月与真实来源翻页（candidate1）       | 32天Jan31–Mar03原生表单拒绝；Jan31–Mar02=31天，31分月薪拆Jan1+Feb31+Mar2=34分；来源20+11实际翻页，保存草稿。                                       | 跨三月单仍draft；不宣称其批准/发布，也未手测所有闰年组合。 [AX](web/13-invalid-32-day-range-en.txt)                                                 |
| B1-W08 发布未知响应/真实撤权/原样恢复（candidate1） | 原生publish成功后代理截断，核原receipt也截断；真实finance撤权返回403并清空旧详情，reload仍无金额；恢复同身份reload原unknown，Retry unchanged成功。 | 仅独立本地QA代理/会员辅助；两个POST key/body/result三哈希相等且publication/receipt/audit各1，见web-recovery。 [AX](web/17-publish-unknown-en.txt)   |
| B1-W09 本人可见范围与主动已阅（candidate1）         | 本人列表仅已发布首期和legacy批准记录；未发布后期精确URL拒绝且无旧金额；首期展开只含本单精确/分额/调节，无prior/cumulative，主动ack有独立确认。     | DTO实际安全脱敏由后端/HTTP另证；UI截图不代替网络响应安全证明。 [AX](web/29-employee-upgrade-entry.txt)                                              |
| B1-W10 主财务页与通知精确导航（candidate1）         | modern workspace同屏显示两段实际日期、posting月份及旧legacy，原生点首期到精确ID；预支/实付列表正常；通知明确前后期日期，点后期打开其精确ID。       | AI assistant新桥接仅语义测试/静态审查，本轮未原生发问点击。预支/付款本轮只读，不重复声称M3A写入覆盖。 [AX](web/23-workspace-v2-ranges.txt)          |
| B1-W11 后继依赖与按序作废（candidate1）             | 后期active时首期显示后继分配阻止且无void；发布后期（未继承首期ack），原生作废后期保留已发布历史153101/current not_payable；再读首期Void入口恢复。  | 未作废首期、未新reopen，不宣称已付补发或公司封账。 [AX](web/12-prior-void-blocked.txt)                                                              |
| B1-W12 C2两语言banner和历史回读（candidate2）       | 最终构建英文/中文仅津贴说明明确工资另行选择核验计算；confirmed only历史仍可读；首期153001和已阅状态保留，后继阻断已解除。                          | C2仅两条banner literal改变；C1业务写/恢复不倒归C2。 [AX](web/37-c2-first-unblocked-en.txt)                                                          |
| B1-W13 C2中文workspace与本人作废历史（candidate2）  | 中文主财务页精确打开后期；本人中文展开-1分调节，仅本单exact/单独舍入/分配额，void无新ack或管理动作；英文同路径历史153101当前不应付。               | C2仅只读复验，无业务写入。默认折叠已验，不宣称全App窄屏/大字视觉完成。 [AX](web/40-c2-workspace-zh.txt)                                             |

首期核定153001分，后期核定153101分；两期基础月薪150001+150000=300001分，后期固定津贴101分只在含月末窗口采用。后期随后原生作废，历史金额保持，当前不应付。跨三月34分单仅保存为草稿。

[API前置与真实时序](web/api-assisted-fixture.json)明确区分前置和UI：[后期源脚本](web/second-half-api-output.txt)在精确读取首期已批准后才新增9/20来源，随后计量替代/确认和工资月末采用均由原生页面完成。

[恢复证据](web-recovery/manifest.json)包含真实上游成功后截断、receipt截断、服务端403、原身份恢复及两次原POST三哈希一致；只发生一次publication/receipt/audit。不是模拟前端假报错。

员工只见已发布或legacy批准历史，不见未公开后期；展开舍入仅显示本单份额，不提供累计基线。批准、计划支付、发布、已阅、实付相互独立，本批没有新增真实付款。

原本的错误banner已在C2修复并双语目视回读。一次浏览器定位选择命中两个“Salary advances”控件而未动作，随后按main容器准确打开；这是工具定位重试，不是产品故障。日期32天拒绝、未公开精确读取拒绝、临时会员403都是预期负例。

[源码清单](web-source-manifest.json)、[安全复核](web-security-review.md)、[机器结果](web-results.json)、[需求矩阵](requirements-scope.md)、[根回归](root-results.md)、[后端](backend-results.md)分别提供对应层的证据。AI助手桥接本轮仅代码/语义测试，未原生点击；完整付款、补发差额、封账、法规引擎、全App窄屏优化仍按原目标追踪。
