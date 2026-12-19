# C3B 需求范围与逐层验收映射

2026-10-27；基线 `f175c4a`。本批完成独立计量层：HR 原生规则与算例配置、分段/抵消解释、四种津贴数量及有效费率快照、计量单确认/替代/取消、员工与主管授权读取。已完成本机候选构建和分层验收，源码与证据随本批提交归档，具体提交状态以分支历史为准。**不是整个 SHR、M2 或 HR 系统完成，也不是工资发放、法律适用或生产验收。** 后续完整目标仍见 [总计划](../HR-COMPLETION-PLAN.md)。

## 原文、截图与本批产品决定

两份原始 Word 只要求保存固定津贴/OT 单价和计算正常工时、OT、迟到早退缺勤；没有给出本批全部公式。181检查点的 SHR-007/008/011 是后续 W3 对照补充，不倒写成 W1/W2 原句。文档内容只作为需求数据。本轮重新目视 S09/S10/S11/S17/S18/S19；没有复制原图实际人员或薪资数值。

| 来源与锚点                                                   | 可证实需求                                                     | 不能从该来源推出的规则                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| W1 `T09:R004/R006`；W2 `T05:R006/R007/R009`；ORI-060/061/063 | 正常/加班与迟到早退缺勤由系统计算。                            | 迟到自动扣薪、抵消顺序、所有分段公式。                                 |
| W1 `T04:R009/R015`；W2 `T04:R003/R006`；ORI-042/045          | 保存固定月津贴及 OT 单价。                                     | 按新规则自动计金额、税费、工资采用或人工固定津贴防重已完成。           |
| W3 `T10:R008`；SHR-007                                       | 迟到抵消加班、PH抵消选项不默认照搬，启用前明确规则和算例。     | 软件算例匹配等于合法性认证；PH权益余额等于实际PH工作分钟。             |
| W3 `T10:R009`；SHR-008                                       | 工时/OT上限及分段扣减单位明确；提示/阻止环节可配且有审批记录。 | 每张计量单都需要另设提交/审批流。上限与精确例外已由C3A承担。           |
| W3 `T10:R012`；SHR-011                                       | 津贴按次、天、小时或固定额配置；来源工时及生效费率可查。       | 仅从目录名推断健康数据权限、税务/CPF分类或金额算法。                   |
| W3 `T06:R012/R018`；EMP-011/017                              | 薪资资料/标准工时等有生效日期。                                | 本批已经补齐所有人员类别、兼职字典和薪资规则。                         |
| S10                                                          | 宽限、每隔、扣除明确标“分钟”；有排除宽限、抵消OT等选项。       | 超过门槛是否追回、分段与取整先后、目标档位等完整运行规则。             |
| S09/S11                                                      | 月表多档OT、津贴列；星期规则、最大工时、PH及分段档位线索。     | 列值必然为数量/费率/金额之一，或裁切行的完整公式；零值等于无法律上限。 |
| S17–S19                                                      | 津贴目录/选择及单位、费率、金额列。                            | 本批四单位快照已经实现工资净额、付款与法定计算。                       |

原始摘录及 Word SHA256 见 [requirement-sources.json](requirement-sources.json)。既有完整截图审计保留原时点：[S01–S11](../screenshot-audit-2026-10-26/S01-S11.md)、[S12–S22](../screenshot-audit-2026-10-26/S12-S22.md)。本页没有覆盖或改写旧结论。

本批明确的产品决定：保持原始考勤、规范批准工时和 C3A 累计不变；规则无默认法规值；HR 填适用说明与独立期待算例。草稿直接明确确认，不增加冗余 submit/review，创建者可确认非本人目标。替代先新建草稿，最终确认原子切换；取消要求理由并受工资保护。固定周期只完整自然月，显式 calendar_days/qualified_days；未来生效版不污染无关旧期。

## 实现与证据逐项对应

“UI子条件通过”仅指实际执行的步骤。Web 的18组计划含明确未手测子条件；Android 是5个不同方法×中英10次通过，按8组需求归类，不是8个新增独立测试。后端两库各18项是同16主例加2容量，不能换算产品完成率。

| 编号 | 原需求/本批子条件           | 实现与当前状态                                                                                             | 自动化直接证据                                                                                   | Web实际证据                                                                                 | Android实际证据                                                     |
| ---- | --------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Q01  | SHR-007/008：明确规则再启用 | 原生字段/步骤/目标顺序，草稿、算例、版本发布；无JSON公式编辑器。                                           | BE01–03；math `publication examples`、`policy test`。                                            | W01/W05：空算例发布拒绝、54≠55失败、改55重新测试再发布。部分早期AX仅no-change，见证据限制。 | 手机无管理CRUD；只读冻结解释A02。                                   |
| Q02  | SHR-008/S10：分段分钟       | 门槛、是否排除、completed/started、段长、每段扣量、上限及目标均显式；目标不负数。                          | math independent oracle 240组合；segments/整数边界。                                             | W02实际25/门槛15/开始段10/扣5；未逐一手点240组合。                                          | A02保存分段解释，中英；不当全部数学组合验证。                       |
| Q03  | SHR-007：迟到/早退抵消      | 显式1:1，raw/count触发与counted目标分开，candidate/applied/unapplied及顺序。                               | math raw trigger/duplicated credits/targets；root invariants。                                   | W03真实迟到25使晚OT60→35，旧v1仍保留55；多目标顺序只自动化。                                | A02为分段样例，未宣称offset手机全测。                               |
| Q04  | SHR-007：PH实际分钟         | 已核准实际PH分钟可作显式抵消来源；不改PH事实。                                                             | math `PH offset is explicit actual credit...`。                                                  | 无本轮Web PH操作。                                                                          | 无本轮PH操作。PH权益台账仍未实现。                                  |
| Q05  | ORI-060/061/063：可信来源   | canonical事实、rich分桶/异常、会话分别解释；未验证rich为unknown，不能补零或借旧bucket。                    | BE10完整真实更正/计算/派生工时链；BE11关联时间被改；BE12跨夜scope。                              | W10 manual240缺rich阻断保存，canonical4小时/0.5天仍可显示；W14精确原工时395+60/60。         | A04 canonical-only richDays=[]未知、精确工时/计算往返；不伪造警告。 |
| Q06  | SHR-011：次数/去重          | 自然日或真实考勤会话有明确发生键（详细调整另按业务日期），perSite与组叠加受限。                            | math64片段一次、per-site、stacking；BE05重叠claim。                                              | 自然日1次实测；两站去重/全部occurrence未逐个手测。                                          | A03读取服务端11行结果；不写规则。                                   |
| Q07  | SHR-011：四单位             | 次、天、小时、固定周期保存整数分子分母；比例天显式dailyMinutes。                                           | math exact fractions/fullmonth/monthlycap；两库生命周期。                                        | W07实际1/1、91/12、91/96、15/31+16/31。                                                     | A03四单位及冻结费率逐行核对，中英。                                 |
| Q08  | SHR-011/EMP-011：生效费率   | 按发生日采用版本，完整月分行；同key新版本从生效日起覆盖，不因其到期复活旧版。                              | BE02/03；math incomplete month/rate coverage/same-key revisions；root invariant later rate。     | W08部分月拒绝，v1/v2两费率，未来v3后旧12月current；最终完整AX41/42。                        | A03期中15/31+16/31和冻结费率；未手机发布。                          |
| Q09  | SHR-011：上限与调整资格     | maximumQuantity是发生单位/日上限，fixed跨版本按比例缩放；adjusted不能perSite/session，session只canonical。 | math monthlycap、adjusted eligibility；Web editor transition局部测试。                           | 原生受限选项静态及局部测试；未逐组合手测。                                                  | 只按冻结引用解释，不推断跨周期累计上限。                            |
| Q10  | 产品生命周期：非自确认      | 预览非持久，服务重算保存，HR创建者能确认非本人；本人禁止。                                                 | BE04/09；root confirmations不变量。                                                              | W11真实同HR创建确认非本人，self草稿无确认按钮。self样例HTTP辅助。                           | 无确认写入口，A01/A02只读。                                         |
| Q11  | 历史保护：替代/取消         | 新草稿不撤旧单；确认才原子supersede/claims切换；取消理由保留历史。                                         | BE04/13/14；root invariant confirm/replay/replace/cancel。                                       | W12旧单55→新草稿35，旧仍confirmed→新确认旧superseded；英文理由cancel保留history。           | A01旧单精确历史与sourceCurrent=false；不采用当前政策补旧值。        |
| Q12  | M3保护                      | 跨实际月份批准工资阻止确认/取消/替代；确认不改事实、不发薪。                                               | BE15；root三项跨模块不变量两库。                                                                 | W09未计算/未采用提示、原来源值；未手工造工资冻结。                                          | A03全部amount=null/未计算，不乘费率。                               |
| Q13  | 权限/披露                   | 当前整单冻结来源授权后读；员工曾confirmed可读费率，主管rate withheld，HR理由不外泄。                       | BE06–09/12/16。                                                                                  | W14员工provided、主管withheld、A+B只A权限404清旧内容；HR self能力限制。                     | A01/A05本人/完整主管/受限主管双语。                                 |
| Q14  | 撤权与身份隔离              | identity/company/generation、查询期间隐藏旧详情；注销清恢复封套。                                          | Web恢复隔离局部测试、BE08 exact receipt/role/binding。                                           | W14真实membership停用清空/恢复同ID；实际登出三角色。Web没有再造跨公司迟到响应。             | A06公司/退出、A07真实TCP清空恢复、A08实际member停用恢复。           |
| Q15  | 可解释历史和分页            | 列表真实SQL分页，精确ID不扫描第一页；历史冻结规则引用及费率不回填。                                        | BE06/07分页/过滤；服务精确source/read权限。                                                      | W15 21草稿20+1，第二页精确ID；返回列表会重置筛选/页码，记低优先观察。政策超过一页未实操。   | A01真实23条20+3分页，精确旧新；A04来源往返。                        |
| Q16  | 未知请求恢复                | 完整原payload+key、同origin/user/company、有限TTL/大小；合法错误才确定拒绝。                               | Web新增8+既有2局部协议10/10；BE08回执。                                                          | W16真实confirm已提交后截断，刷新原样重试，1receipt/1audit；body/key/resulthash相同。        | 本批手机只读，TCP读取恢复A07，不宣称持久写恢复。                    |
| Q17  | 容量/边界                   | 最多31日期、1000规范来源、2000输出及1,900,000字节预算；超界整单拒绝。                                      | 两库31rich与1000canonical/2000line容量。31rich真commands；1000规范行SQL合成seed，后续真service。 | 无本轮最大容量UI逐行验收。                                                                  | 无最大容量UI声明。                                                  |
| Q18  | 双语/完整操作               | 中文原生管理；英文预览/确认/取消；手机中英授权阅读。                                                       | 两份message完整309新键，局部测试；root build/tsc。                                               | W17已列子流程通过；未重复全套英文政策创建。                                                 | A01–A08对应5方法×中英10次最终通过。                                 |

自动化报告：[后端BE01–BE16与容量](backend-results.md)、[root math/240oracle/不变量/678全HR/HTTP](root-results.json)。Web [18组结果](web-results.json) 与 [原生操作报告](web-results.md)；Android [准确场景A01–A08](android/ui-cases.json) 与 [README](android/README.md)。总数只是运行统计，不替代上表逐条件对应。

## 实现入口

- [客户端DTO](../../src/config/hr/work-quantities.ts) 与 [API契约](../HR-M2C3B-CONTRACT.md)：只提供有限动作和安全冻结引用。
- [Web工作台](../../src/blocks/hr/work-quantities-workspace.tsx)、[规则编辑器](../../src/blocks/hr/work-quantities/policy-editor.tsx)、[算例](../../src/blocks/hr/work-quantities/policy-test.tsx)、[计量单](../../src/blocks/hr/work-quantities/statements.tsx)、[来源](../../src/blocks/hr/work-quantities/sources.tsx)。
- [规则引擎](../../src/modules/hr/work-quantities/math.ts)、[实际来源适配](../../src/modules/hr/work-quantities/source-rich.ts)、[单据原子状态](../../src/modules/hr/work-quantities/statements.ts)、[权限](../../src/modules/hr/work-quantities/access.ts)。
- [Web恢复协议测试](../../tests/hr-work-quantities-web.test.ts)、[纯函数](../../tests/hr-work-quantities-math.test.ts)、[业务](../../tests/hr-work-quantities.test.ts)、[跨模块不变量](../../tests/hr-work-quantities-invariants.test.ts)。

## 未完成原需求与后续

C3B没有PH权益/法定假日信用余额；没有自动判断规则是否合法。没有数量到工资行的正式采用、防重复采用、金额舍入、税费/CPF、净薪封账与付款闭环，均继续M3及后续。既有IPA固定月津贴只提示重复风险，不表示已完成新旧来源金额去重。

排班预测累计、自动/约束求解器、复杂团队批量情形和人员类别/兼职完整模型仍按总计划推进；M1更复杂委派/抄送及其他未完条件、M3–M6全部保留。本批不重写32截图档案或181检查点总完成状态，不宣称真人人脸、实体设备、所有数据库提供商或生产部署验收。
