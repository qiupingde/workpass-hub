# 新加坡建筑业 HR 工时系统与 WorkPass Hub 产品建议

调研日期：2026 年 10 月 14 日。面向 WorkPass Hub 的产品与开发决策。

**建议以 Times Software 的本地 HR 与工时流程、Info-Tech 的建筑现场与排班能力作为主要参考，以 Workday 的异常审核和权限审计作为流程参考，BIPO 作为人员自助与多薪资周期参考。** WorkPass Hub 第一版应完成外来务工人员从建档、工作准证跟踪、分段工时到结算和实际付款的闭环。

## 产品身份与建筑业证据

用户称的 “time soft ware” 很可能指 **Times Software Pte Ltd**，其官网现列 TIMES Pro Payroll、HRIS、Timesheet 等模块；仅凭口述尚不能确认用户使用的具体版本。[Times Software 官网](https://timesoftsg.com.sg/)

Info-Tech 有直接建筑业证据：Kwan Yong Construction 案例采用 Time Management、Payroll、Leave 和 Mobile Attendance，案例列出规模超过 150 人。其 BAS 产品还提供项目映射、工种分配和建筑人力报表。[建筑公司案例](https://www.info-tech.com.sg/success-stories/kwan-yong-construction) · [BAS 产品](https://www.info-tech.com.sg/biometric-authentication-system)

这些材料能证明产品定位或个别客户采用，不能证明四家的建筑业市场占有率或“最常用”排名。BIPO 与 Workday 在这里作为对比对象，不据此认定为新加坡建筑承包商的普遍选择。Workday 的新加坡 CPF 与 IRAS 支持涉及伙伴或外部薪资集成及客户配置，不能把全球 Payroll 功能直接等同于新加坡原生薪资。[Workday 新加坡说明](https://www.workday.com/en-sg/company/workday-for-singapore.html)

## 功能对比

**证据标记：已证实＝官方产品页或公开文档明确说明；部分＝相关能力成立，但不足以覆盖完整业务；未核实＝公开资料不足，不等于没有。** 产品页证明厂商公开声明；手册证明文档所描述版本。未登录实际客户系统、注册、付费或联系供应商。

| 关注点 | Times Software | Info-Tech | BIPO | Workday |
| --- | --- | --- | --- | --- |
| 人多时搜索与选择 | 已证实：公司筛选、可保存条件查询；手册提供共享或个人查询 [T1] | 未核实人员选择器的搜索、分页、跨页多选细节 | 已证实集中人员档案；大名单选择器细节未核实 [B1] | 已证实组织、地点等筛选工时视图；人员选择器细节未核实 [W1] |
| 工头手机快捷或批量录入 | 部分：移动打卡、调整与审批；不能据此认定手机批量代填 [T2][T3] | 部分：手机打卡；后台批量改时间和备注。平板人脸打卡不是工头批量填工时 [I1] | 部分：移动打卡、主管移动审批 OT 与 timesheet；批量代填未核实 [B2] | 已证实多人批量录入；移动端批量编辑与审批。工头专用流程未核实 [W1][W2] |
| 同人同日多工地多时段 | 部分：打卡可选 job/project、移动手册有 Job No；完整分段模型未核实 [T3][T4] | 部分：打卡地点选择；多时段工地归属与重叠检查未核实 [I2] | 部分：多班次及异地打卡；逐段工地归属未核实 [B2] | 部分：time blocks、worktags 与成本归属；具体工地配置及冲突规则未核实 [W1] |
| 排班与跨工地调度 | 部分：移动 duty roster planning；跨工地借调细节未核实 [T2] | 已证实：轮班、临时班次、移动排班与跨分店调配；建筑工地资格约束未核实 [I1][I3] | 已证实 flexi-roster、多班次；跨工地调度未核实 [B2] | 已证实日程分配、调整、计划与实际对比；建筑调度仍需配置 [W1] |
| HR 工时审核与异常 | 已证实：原始与调整时间分列、主管与 HR 审批状态、漏打卡提示 [T3] | 已证实：OT 预批、漏打卡等异常报告、修改审计 [I1] | 已证实：主管审批 OT 与 timesheet [B2] | 已证实：审核、退回、修正、批量审批与校验 [W1] |
| 工资核对与调整 | 已证实：工资扣项调整后重算、薪资期锁定 [T1] | 已证实：工资扣项与 OT、核对及薪资比较报表 [I4] | 已证实：扣项、调整、双周或月度及临时 pay run [B3] | 已证实：工时计算、历史期已批准工时传薪资；新加坡结算取决于伙伴配置 [W1][W3] |
| 预支与多期薪资多对多抵扣 | 未核实 | 未核实 | 未核实；多周期不证明多对多抵扣 | 未核实；历史期工时不证明多对多抵扣 |
| 建档向导草稿续填与完整性 | 部分：人员文档上传；IPA 或护照识别、向导草稿与完整性规则未核实 [T1] | 部分：员工资料修改可送审批；向导草稿与证件解析未核实 [I2] | 部分：档案、on/offboarding、合同电子签名；草稿续填规则未核实 [B1] | 本次未核实 IPA/护照建档与所需草稿向导 |
| 证件到期提醒 | 本次未核实当前工作准证提醒细节 | 已证实 work pass 到期提醒 [I4] | 已证实 certification 到期提醒；不能直接等同 WP 提醒 [B4] | 本次未核实新加坡 WP 提醒 |
| 权限与审计 | 已证实角色操作权限、限制人员范围、隐藏工资与审计报告；多公司边界仍需验证 [T1] | 已证实修改审计；跨公司隔离细节未核实 [I1] | 已证实薪资访问控制；业务审计与公司边界细节未核实 [B3] | 已证实角色权限、历史交易与活动审计；可审计角色授予或撤销 [W4][W5] |

四家均不能据上述资料认定已完整提供：IPA 建档、WP 申请至签发/续期状态链、自定义多标签、预支抵扣分配账本、实际付款凭证和统一人员时间线。银行文件或电子工资单也不能证明钱已到账。

## 可借鉴的交互与 WorkPass Hub 设计

以下为独立产品建议，借鉴流程原则，不复刻厂商界面、图标或文案。

| 交互 | WorkPass Hub 的具体做法 | 依据与理由 |
| --- | --- | --- |
| 大名单先缩小范围再选择 | 公司固定在当前权限范围；工地、工头班组、标签、状态筛选后，按姓名、员工号、FIN/护照号搜索。结果显示照片、员工号与证件尾号；已选人员常驻底部，区分“选中当前页”和“全部筛选结果” | Times 保存查询提供可重复范围筛选思路 [T1]；身份辅助信息和跨页选择是本产品建议，用于减少重名误选 |
| 工头按班组批量填，再改例外 | 先选日期、工地和班组，再套用常用起止时间与休息；缺勤、晚到、转场人员单独改。复制昨日必须预览人数、工地与重复记录，最后显示逐人提交结果 | Workday 快速添加、从日程或上周填充及多人录入提供依据 [W1][W6]；手机班组录入是本产品设计 |
| 工时以时段为单位 | 一人一天多行，每行保存工地、起止、休息、录入人、状态；支持跨午夜。时间重叠显示冲突，提交前处理；日合计由时段计算，保留原始值和审核后值 | Times 原始与调整时间分开 [T3]，Workday time blocks [W1]；精确的跨工地模型是本产品要求 |
| HR 优先处理异常 | 审核队列按漏时间、重叠、修改、异常长时段分组。展开看原值、新值、理由和提交人；无异常记录可批量审批，有冲突的记录逐项处理 | Times 漏打卡与备注 [T3]、Info-Tech 异常报表 [I1]、Workday 审核校验 [W1] |
| 计划和实际并排 | 下一阶段提供工地×日期人数表和人员日程；拖动/转派时检查重复占用，实际工时仍由现场记录及 HR 审核确定 | Info-Tech 跨分店调配和计划实际对比 [I3]；移植到建筑工地时要加入有效证件与所需工种资格 |
| 工资核对逐层展开 | 人员汇总显示本期工时、工资组成、调整、预支抵扣、应付、已付、未付；点金额追到工时时段、费率或调整单。已结算期更改产生调整记录，保留旧结果 | Times 调整与锁期 [T1]、BIPO 灵活 pay run [B3]；完整追溯链是本产品建议 |
| 抵扣有独立明细 | 每笔预支显示原额、累计抵扣、余额；每条抵扣记录关联一笔预支与一张薪资结算单，记录金额和操作人。付款单另记收款人、日期、渠道、金额、凭证和分配 | 四家此场景未核实；直接服务 WorkPass Hub 的多对多要求，防止仅用一个“扣款总额”丢失来源 |
| 建档分步且可续填 | 上传 IPA/护照→核对识别字段→雇佣/公司→证件/申请状态→复核。保存草稿和最后步骤；分别提示“建档所需”“签发跟踪所需”“付款所需”缺项 | BIPO on/offboarding 与资料集中管理 [B1]；OCR、草稿续填、阶段完整性属于本产品建议。识别结果须经人工确认 |
| 人员页贯通业务 | 时间线展示证件、WP 状态、工时、HR 决定、预支、结算、付款；审计详情另显示谁、何时、前后值、原因。公司与角色决定可见事件和字段 | Workday 历史交易与角色审计 [W4][W5]；统一时间线是本产品设计，工头无需看到薪资与银行信息 |

## 开发优先级

| 阶段 | 范围 | 理由与验收重点 |
| --- | --- | --- |
| **第一版** | 多公司角色范围；搜索与多选；自定义多标签；IPA/护照建档、人工核对、草稿续填与阶段缺项；WP 申请/签发/续期跟踪及可配置到期提醒 | 解决身份和待办管理；公司范围同时约束搜索、导出、附件访问与写入。标签可多选，但不能承担访问权限 |
| **第一版** | 手机班组批量工时；同日多工地多时段；跨午夜与重叠校验；HR 审批、退回理由、原值留存 | 减少每天重复录入；例如同人上午 A 工地、下午 B 工地可提交，重叠时段须处理后提交 |
| **第一版** | 多期薪资单、调整明细；预支—薪资抵扣分配；实际付款、凭证、剩余应付；人员时间线与审计 | 构成可核对闭环。预支 300 和 200 可分别向两期薪资分配；禁止超过预支余额或适用结算余额。抵扣属于账务分配，不能代替实际付款记录 |
| **下一阶段** | 手工排班看板、跨工地转派、工种与证件资格提示、计划实际差异；导入导出、提醒升级、可靠的移动离线草稿与重试 | 在实际工时数据可靠后改善调度；弱网草稿有价值，但同步冲突和重复提交机制需完整设计 |
| **下一阶段** | 本地薪资系统集成、银行文件、必要法定报表、有限员工自助与多语言 | 可先导出审核后的数据接现有薪资系统，再扩展；开发完整本地薪资计算前需明确实际业务与适用规则 |
| **暂不需要** | AI 自动排班、需求预测、人脸门禁硬件、自助抢班、绩效/招聘/培训全套、跨国 EOR 与多币种全套 | 尚非目标闭环的瓶颈；增加实施、硬件或规则复杂度。若客户明确需要 BAS/BCA 报送，应重新提升相关功能优先级 |

第一版最重要的验证场景：上百人筛选后不误选；同日跨工地时段不重复；退回修改不覆盖历史；两笔预支分配到两期薪资后余额正确；分次付款与凭证可追溯；切换公司及直接访问附件时均不越权。

## 官方来源

以下链接直接对应上表编号。Times 部分 PDF 本次可取得索引文本，但重复抓取或截图出现 404/406；因此手册内容视为该公开版本的证据，不能据此宣称已实测当前界面。未完成需要账号或留下联系方式的演示；未用演示广告替代操作验证。

- **T1** [TIMES Pro Payroll SG User Manual v1.0](https://www.timesoftsg.com.sg/updates/misc2/MANUAL/TIMES%20PRO/Payroll/TimesPro%20Payroll%20SG%20User%20Manual%20v1.0.pdf)：印刷页 19–22 权限，68 文档，82–83 工资调整，86 锁期，87–91 查询，99 审计报告。
- **T2** [Times Software 开发者发布的 TIMES Mobile 列表](https://apps.apple.com/sg/app/times-mobile/id1384962352)：列出时间调整、审批、GPS/Wi-Fi 打卡、Duty Roster；属旧移动应用资料，不替代 TIMES Pro 当前版本验证。
- **T3** [TIMES Pro TimeSheet 员工指南 2023](https://www.timesoftsg.com.sg/updates/misc2/MANUAL/TIMES%20PRO/TimeSheet/TIMES%20PRO%20TimeSheet%20User%20Guide%20for%20Employees%20v1.0.pdf)：印刷页 7–8 原始/调整时间、审批状态、备注与异常。
- **T4** [TIMES Pro Mobile TimeSheet 指南 2023](https://www.timesoftsg.com.sg/updates/misc2/MANUAL/TIMES%20PRO/MOBILE%20PRO/TIMES%20PRO%20Mobile%20TimeSheet%20User%20Guide%20v1.0.pdf)：索引可见印刷页 4 Job No 选择；另见官网 [模块说明](https://www.timesoftsg.com.sg/recruitment-software/) 的 job/project attendance 描述。
- **I1** [Info-Tech Time Attendance](https://www.info-tech.com.sg/time-attendance-software)：Working Hours、Utility、Reports；包含批量修改和审计。
- **I2** [Info-Tech FAQ](https://www.info-tech.com.sg/faq)：个人资料送批、打卡地点下拉与 HR 设置。
- **I3** [Info-Tech E-Scheduling](https://www.info-tech.com.sg/e-scheduling-software)：临时班次、移动排班、跨分店调配、计划与实际。
- **I4** [Info-Tech Payroll](https://www.info-tech.com.sg/payroll-software)：扣项、工资比较/核对报表、工作准证到期提醒。
- **B1** [BIPO Personnel Hub](https://www.biposervice.com/hrms/personnel-hub/)：档案、on/offboarding、电子签名。
- **B2** [BIPO HRMS 官方册](https://www.biposervice.com/wp-content/uploads/2023/04/HRMS-Brochure-Digital-Version-Small.pdf)：Time & Attendance 页，移动主管审批、多班次。
- **B3** [BIPO Payroll](https://www.biposervice.com/hrms/payroll/)：多周期、临时薪资、扣项调整与权限。
- **B4** [BIPO HRMS](https://www.biposervice.com/hrms/)：FAQ 的 expiring certifications 提醒。
- **W1** [Workday Time Tracking Capabilities](https://doc.workday.com/admin-guide/en-us/workday-feature-descriptions/workday-workforce-management/future--time-tracking.html)：批量录入审批、worktags、工时校验、计划实际。
- **W2** [Workday Time Tracking datasheet](https://www.workday.com/content/dam/web/en-us/documents/datasheets/datasheet-workday-time-tracking.pdf)：移动批量编辑与异常处理。
- **W3** [Workday for Singapore](https://www.workday.com/en-sg/company/workday-for-singapore.html)：新加坡薪资合规依赖伙伴/外部集成与配置。
- **W4** [Workday Security](https://www.workday.com/en-us/why-workday/trust/security.html)：角色权限、历史交易与用户活动审计。
- **W5** [Workday Role-Based Security Reporting](https://doc.workday.com/admin-guide/en-us/manage-workday/roles/set-up-role-based-security-reporting.html)：权限授予/撤销审计。
- **W6** [Workday Time Entry Methods](https://doc.workday.com/admin-guide/en-us/human-capital-management/time-tracking/entering-and-correcting-time/references-entering-and-correcting-time/reference--time-entry-methods.html)：Quick Add、从上周与排班填充。

未做价格比较；未修改主项目代码。
