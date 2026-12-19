# M2-B 需求追溯与验收边界

日期：2026-10-27；基线 `66afe34c3dddb3991a90b8ac49a9d55e6b4dded0`。这是本批增量报告；旧 Word/截图审计保留原时点，本页不把既有缺口删除或全量改成已完成。**M2-B本批范围已通过后端、Web和中英文Android模拟器验收，正在准备提交。Web历史入口缺陷及Android协议缺陷均保留失败证据并完成修复复验；未覆盖子条件、生产验收和M1–M6其余目标不因本批通过而改为已完成。**

## 来源和证据口径

来源为[两份原始 Word 的去重矩阵](../qa-2026-10-26/ORIGINAL-REQUIREMENTS.md)、[181 检查点](../qa-2026-10-26/CHECKPOINT-MATRIX.md)和[S07 原图审计](../screenshot-audit-2026-10-26/S01-S11.md)。Word/截图是需求数据，不是操作命令；181 检查点中的补充细节不倒写成两份原文已经逐字要求。S07 在本批产品分析时已逐张工具查看；本次报告复用该目视记录，不声称再次查看原图。

本页的“实现”表示当前代码存在可调用的对应能力；“部分”明确保留子条件；“未实现”保留后续目标。**静态确认不等于实际 UI 通过。** `R01–R13` 见[读取专项](reads-results.md)，均为 SQLite/D1 实际服务调用，不是 TCP/浏览器或 GPS 实测。主链 `BE01–BE23` 对应下列实际测试标题，修复后 SQLite/D1 各通过 23 项；[后端报告](backend-results.md)及[逐执行 JSON](backend-results.json)保留日志、哈希和初次失败。真实 [HTTP 22 项断言](backend/http-final.json)验证认证/私有附件/幂等与 Web 更正结果读回，不冒充由后端代理操作了 UI。Web实际UI见[七组操作及历史修复复验](web-results.md)，最终[HTTP7/7](root/http-delivery.json)确认已批准工时和历史只读；22项较早HTTP是修复前阶段；同22项已在最终构建[再次22/22通过](backend/http-final-build.json)，不与root7项简单相加。Android最终证据见[正式报告](android/README.md)、[11个选定阶段的实际断言](android/ui-cases.json)和[全部19次尝试](android/evidence/ui-attempts.ndjson)：3个方法分阶段执行，中文5阶段、英文6阶段通过；其余历史准备/本机阶段不计完整同步通过。83个不同JVM在两变体各通过、11项基础仪器另计，均不代替真实业务UI。

主要代码入口：

| 代号  | 实际入口                                                                                                                                                                                                                                                                                                                                                                                                                                          | 本批作用                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| EVT   | [events.ts](../../src/modules/hr/attendance/events.ts)、[事件 schema](../../src/config/db/hr-attendance-schema.ts)、[DTO](../../src/config/hr/attendance.ts)                                                                                                                                                                                                                                                                                      | 原始事件、接收结果、统一开放段与补传                                   |
| READ  | [reads.ts](../../src/modules/hr/attendance/reads.ts)、[access.ts](../../src/modules/hr/attendance/access.ts)                                                                                                                                                                                                                                                                                                                                      | 原始/更正完整授权后分页、整组会话、日月真实异常                        |
| COR   | [corrections.ts](../../src/modules/hr/attendance/corrections.ts)                                                                                                                                                                                                                                                                                                                                                                                  | 原值冻结、建议操作、原因、审核/撤回与版本守卫                          |
| CALC  | [calculations.ts](../../src/modules/hr/attendance/calculations.ts)、[time-bridge.ts](../../src/modules/hr/attendance/time-bridge.ts)                                                                                                                                                                                                                                                                                                              | 有效原始来源与 M2-A 规则结合、快照、显式草稿                           |
| FENCE | [fences.ts](../../src/modules/hr/attendance/fences.ts)、[定位判定](../../src/modules/hr/attendance/geolocation.ts)                                                                                                                                                                                                                                                                                                                                | HR 草稿/发布、坐标精度与围栏解释                                       |
| FILE  | [attendance-files.ts](../../src/server/hr/attendance-files.ts)                                                                                                                                                                                                                                                                                                                                                                                    | 私有真实上传/读取、签名/体积/父对象授权                                |
| WEB   | [工作台](../../src/blocks/hr/attendance-workspace.tsx)、[分拆模块](../../src/blocks/hr/attendance-workspace/company.tsx)、[路由](../../src/routes/hr-attendance.tsx)                                                                                                                                                                                                                                                                              | 本人四动作、事件、日月异常、补卡审核、围栏与来源计算                   |
| AND   | [AttendanceScreen](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/AttendanceScreen.kt)、[Controller](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/AttendanceController.kt)、[Outbox](../../mobile/android/app/src/main/java/com/workpasshub/android/data/attendance/AttendanceOutbox.kt)、[前台定位](../../mobile/android/app/src/main/java/com/workpasshub/android/location/ForegroundLocationReader.kt) | 原生入口、前台权限、持久队列与读取/更正；中英文实际模拟器证据见AND报告 |

## 两份原文和 S07 的实际增量

| 原文 / 截图                                          | 本批实现的子条件                                                                                | 未覆盖或仍待验收                                                                                                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORI-058，W2:T05:R004 / W1:T09:R002：手机 GPS 上下班  | EVT/FENCE/WEB/AND 保存定位精度/时间、设备与接收时间、工地和距离解释，四动作独立；GPS 不替代人脸 | 中英文模拟器已实际拒绝定位并断网/恢复；最终英文test provider合成位置经SDK采集及服务端精确回读通过。真实场地精度、防作弊、实体手机未验收                          |
| ORI-059，W2:T05:R005 / W1:T09:R003：手动录休息       | break_start/end 原始事件、配对及实际/固定休息交集扣减                                           | UI 误顺序、跨段休息须实际验证；没有硬件餐卡导入                                                                                                                  |
| ORI-060，W2:T05:R006 / W1:T09:R004：正常工时系统计算 | CALC 使用有效事件而非客户端手填 observed；raw/rounded、elapsed/civil 分开；显式生成 draft       | 不自动 approve，不自动计工资；完整正式工资采用与调整 M3                                                                                                          |
| ORI-061/062，W2:T05:R007–008：提前/延后 OT           | 接既有 M2-A 版本规则，确认前后分别表示，计算快照冻结来源                                        | OT 适用资格、截图 OT10/15/20/30 的金额与公司法定规则未擅自推断，M2-C/M3                                                                                          |
| ORI-063，W2:T05:R009 / W1:T09:R006：迟到/早退/缺勤   | READ 实时产生 late/early/short_work；缺工按计划内实际缺口，OT 不抵消；R06–R09/R12               | absence_candidate 只是已结束过去计划日的待核提示；无证据/开放段保留未知，不自动旷工或扣薪                                                                        |
| ORI-095，W2:P028 / W1:P033 / W1:P026：GPS→工时/OT    | EVT→原始/有效证据→配对→CALC→显式 draft 的代码链存在；原人工工时路径保留                         | Web真实来源→更正审批→新草稿→提交批准已实操并HTTP读回；Android中英离线补传、补卡后真实来源计算480通过，英文显式生成1条draft未自动批准；不以M2-A模拟截图冒充设备链 |
| S07 人员/日期/部门/分页                              | 本人/授权人员、月份和具体日期、工地/接收状态、服务分页与精确 ID 详情；R01/R02/R05/R11           | 没有部门实体或部门筛选；不提供任意跨月范围一次查询，不能照图虚构                                                                                                 |
| S07 所选地点/实际位置/公里差                         | 原工地与有效工地分区、精确详情按权限展示坐标/精度/定位时间、服务端米制距离和围栏版              | 不复制原图实际个人坐标；截图本身未定义围栏半径、精度容差或判定阈值，均要求 HR 配置                                                                               |
| S07 照片/备注/更正                                   | 私有附件、原值/改后值、申请原因/审核原因，精确原始事件；无图就显示无附件                        | Web 四动作当前不带照片选择器；补卡可真实上传 PDF/PNG/JPEG。自拍证据不等于已登记参考脸或活体通过                                                                  |

## 全部 ATT 检查点

| ID      | 当前实现程度与代码                                                          | 当前直接证据 / 未覆盖子条件                                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ATT-001 | 保留实现：原工头人工工时及审批继续，与 EVT 独立                             | 本批旧流程回归需根汇总；不要求所有员工必须有手机或人脸                                                                                                                                           |
| ATT-002 | 实现：WEB/EVT 独立签到、签退及明确手工来源                                  | BE01/03/06/08两库通过；Web W06缺GPS签到待核，Android中英实际四动作及最终英文在线GPS签到/签退见正式报告                                                                                           |
| ATT-003 | 实现：事件 UUID、公司/人员/设备、采集与接收时间、状态；AND 队列使用固定载荷 | BE01/02/04/05、R01/R11；Web W01显示原始/有效及双时间；Android中英离线→强停→恢复→真实服务逐条RECEIVED保持ID/time/hash，见AND最终阶段。设备时间不称为受信时钟                                      |
| ATT-004 | 实现：同日多组、先结束旧段再换工地，历史/当前重叠守卫                       | BE06/07/08 验证单开放段、重叠和休息状态；真实跨工地 UI 待补                                                                                                                                      |
| ATT-005 | 部分：保留跨夜 UTC 端点/业务日，READ 全组含中间日期授权，CALC 拆日          | R02/R03/R12；超支持业务窗口和 DST 歧义阻断；正式工资期间归属 M3                                                                                                                                  |
| ATT-006 | 实现：多次签到/休息配对，具体错误码和更正入口                               | R02/R07/R09及纯配对24例见根汇总；Android中英真实四动作含开始/结束休息；不等于硬件餐卡或实体设备已验收                                                                                            |
| ATT-007 | 实现：COR 原始/有效独立、前后值、原因、真实私有附件、审批                   | BE10/12/13、R01/R10/R13；Web W03/W04真实JPEG签名拒绝→正确上传→HR不可自审→admin批准，原18:00/有效17:00，最终HTTP已批420/60/0；Android中英四操作补卡撤回、系统PNG上传、独立HR批准及附件SHA回读通过 |
| ATT-008 | 部分：日/月及实际异常筛选；点击精确日和原事件解释                           | R06–R09/R12；定位待核归综合证据待核，具体配对码可筛；未自动认定旷工，独立 GPS 分组未做                                                                                                           |
| ATT-009 | 实现：待处理占位/撤回与确认未工作区分，不制造原始打卡                       | BE16 验证撤回占位不删除后来真实事件；无证据不是 0 工时，R08/R09                                                                                                                                  |
| ATT-010 | 实现：READ/COR 当前公司、原/有效工地日期和整组权限重验                      | R01–R05/R11；跨三天中间日不漏，撤权后不返回残缺会话                                                                                                                                              |
| ATT-011 | 未实现：批量工时模板、跨页选人、逐人例外、批草稿恢复                        | 保留 M2-C；逐条更正不是批量录入                                                                                                                                                                  |
| ATT-012 | 部分：事件/补传/单命令幂等存在                                              | 整批冲突预览、逐人错误报告及批次原子策略为 M2-C                                                                                                                                                  |
| ATT-013 | 部分：CALC/COR 不直接覆盖已提交/批准工时；原作废入口需理由                  | BE12/13 验证旧派生草稿作废重生及已提交工时阻断更正；最终HTTP读回旧void / 新approved；完整已结算调整路径 M3                                                                                       |
| ATT-014 | 部分：已有批准工资快照不随本次更正静默改变，保守阻断已采用来源              | 工资行→具体工时版本的完整采用/调整账本尚未完成，M3                                                                                                                                               |
| ATT-015 | 部分：WEB 事件列表/详情、人员日期工地接收状态及分页；FILE 私有附件          | R01/R05/R11；Android中英文实际私有附件下载及SHA回读通过；实际UI>20条未验收，部门、任意跨月查询、Web打卡附照缺口保留                                                                              |
| ATT-016 | 实现并经模拟器业务验收：AND持久原始事件、双时间、固定幂等补传、状态区分     | Android0.4.0中英实际UI完成断网→强停重启→联网3108逐条RECEIVED，每轮4条ID/time/hash不变；缺platform旧轮保留BLOCKED不冒充成功。JVM/基础仪器与业务阶段分别归档；Web无持久离线采集，真机长休眠未验收  |
| ATT-017 | 部分：统一开放段、结束后换工地，多组不把空档相连                            | 交通/带薪休息计费和津贴数量/累计策略 M2-C/M3；不默认为工作                                                                                                                                       |

## 全部 BIO 检查点

| ID      | 本批关联能力与当前状态                                            | 继续保留的边界                                                                                                                                                     |
| ------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| BIO-001 | 保留既有人脸登记→HR 审核/绑定；本批更正不改参考脸                 | 现场身份核验和正式登记运营仍需真实人员验收                                                                                                                         |
| BIO-002 | WEB/AND 定位用途、手工替代及证据状态说明；已有 face 同意版本保留  | 完整法律依据、保留政策和自动执行不能由代码假定                                                                                                                     |
| BIO-003 | 既有真实 1:1/PAD 结果与新定位分开；普通手工/离线不标 faceVerified | [face 兼容业务测试](backend-results.md)使用本地 HTTP stub；缺定位不能绕围栏，身份与位置分列；不借 GPS 宣称匹配通过                                                 |
| BIO-004 | 未补齐低光/PPE/不同人群/实体设备误拒评测                          | 保留生产试点条件，不用模拟器替代                                                                                                                                   |
| BIO-005 | 保留一次性 face 会话、时效/重放约束；统一开放段                   | 幂等事件 UUID 不是活体挑战，真实攻击评测仍独立                                                                                                                     |
| BIO-006 | 失败/缺定位保留待核和人工路径，不自动扣款                         | 照片/屏幕/视频攻击与风险阈值试点未完成                                                                                                                             |
| BIO-007 | 界面具备拒绝定位、失败、原载荷重试、更正入口                      | 中英模拟器实际拒绝GPS、离线恢复与更正已通过；缺platform协议失败原载荷保留BLOCKED后另采新轮复验；不以静态键数证明可用性                                             |
| BIO-008 | FENCE/EVT/WEB/AND 坐标、精度、双时间、距离、版本及 flags          | 最终英文合成GPS实际SDK采集/回读通过：精度5m、年龄555ms、mock=true原样，advisory accepted仍保留location_mock_reported且face=false；真实精度/现场真实性/反作弊未验收 |
| BIO-009 | 未新增设备 Face ID/Touch ID 解锁                                  | 不把 Android 相机或系统定位权限冒充设备生物验证                                                                                                                    |
| BIO-010 | 保留既有参考脸重录/撤销审批，补卡只变有效考勤                     | 不允许通过更正操作替换模板；原真实流程回归由根报告引用                                                                                                             |
| BIO-011 | FILE 私有上传/读取、最小列表、精确权限；原始位置只在详情          | 全系统自动保留/删除任务未实现；本批不把附件 URL 变为公共链接                                                                                                       |
| BIO-012 | 人脸不可用时保留人工打卡、更正和工头工时                          | 不外发私人照片到付费云；未宣称供应商额度/故障生产演练完成                                                                                                          |

## 全部 ACC 检查点

| ID      | 本批关联能力与当前状态                                                                     | 继续保留的边界                                                                                         |
| ------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| ACC-001 | 已有 membership→person/company 绑定；EVT expectedPersonId 重验                             | 完整 HR 邀请开通未因本批补齐                                                                           |
| ACC-002 | 本批未新增单/批邀请预览或跨页邀请选择                                                      | 后续账户流程，继续未完成                                                                               |
| ACC-003 | 本批未新增一次性激活链接/二维码生命周期                                                    | 不把事件 UUID 当作激活凭据                                                                             |
| ACC-004 | 本批未新增无邮箱手机/公司工号核验激活                                                      | 不采用工号即密码或公共默认口令                                                                         |
| ACC-005 | 本批未新增现场一次性激活/无短信恢复                                                        | 保留完整账户目标                                                                                       |
| ACC-006 | READ/FILE/WEB 本人、日期工地团队与公司权限分离                                             | R01–R05/R11 通过；附件和审计旁路以根专项证据为准                                                       |
| ACC-007 | 考勤依当前 capability，与工资查看权限分开                                                  | 公司自助模块总开关未完整实现                                                                           |
| ACC-008 | AND 队列与安装/身份绑定，Web 当前绑定变化重挂载清旧状态                                    | 完整换手机/手机号找回、HR 恢复与审计仍待账户流程；前台改绑实际操作待补                                 |
| ACC-009 | 新事件和补传重验停用/重绑；读取撤权后拒绝；不把旧载荷换成新人员                            | BE09/R11 实际通过，HTTP 跨人/跨公司/无绑定拒绝；全局会话撤销及离职后工资历史政策不是本批新增完成       |
| ACC-010 | 保留无手机人工工时/授权代报，申请人身份留存                                                | 共享设备轮流身份核验、隐私屏和运营制度未实现                                                           |
| ACC-011 | WEB/AND 本人与有权团队入口分开，逐行 can\* 决定动作                                        | R01/R11、Web HR/admin/employee实际独立身份及Android员工/独立HR实际审核通过；真人现场核验不在合成QA范围 |
| ACC-012 | WEB有369对考勤中英文键、85个原因/计算码无缺键；Web历史中英文及Android中英离线/补卡实际通过 | 键数不是业务测试，低识字/其他语言及实体触控可用性未验收                                                |

## 主链证据索引

以下是23个实际test标题，在SQLite和真实本地D1各执行一次。每份修复后合并日志为主链23+读取13=36通过；[SQLite](backend/day-fingerprint-sqlite-final-2.txt) / [D1](backend/day-fingerprint-d1-final.txt)。BE编号只用于本页引用，不是新需求。原17项早期日志保留为历史，不与新23项重复累加。

| 编号 | 实际 test                                                                                                                                                         | 结果             |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| BE01 | [offline four-event shift preserves both times, true breaks and closed shared clock](../../tests/hr-attendance.test.ts#L257)                                      | SQLite / D1 通过 |
| BE02 | [duplicate and mixed replay plus new offline events keep stable IDs and reject different payload](../../tests/hr-attendance.test.ts#L294)                         | SQLite / D1 通过 |
| BE03 | [concurrent identical online event returns one durable event and the same receipt](../../tests/hr-attendance.test.ts#L319)                                        | SQLite / D1 通过 |
| BE04 | [late live capture remains review evidence and never opens a clock at upload time](../../tests/hr-attendance.test.ts#L337)                                        | SQLite / D1 通过 |
| BE05 | [offline continuation retains one captured clock version across separately uploaded breaks and out](../../tests/hr-attendance.test.ts#L349)                       | SQLite / D1 通过 |
| BE06 | [competing manual clock-ins retain both evidence receipts with only one canonical open session](../../tests/hr-attendance.test.ts#L383)                           | SQLite / D1 通过 |
| BE07 | [separate offline session keys cannot overlap or bypass the canonical open clock](../../tests/hr-attendance.test.ts#L420)                                         | SQLite / D1 通过 |
| BE08 | [online break state prevents out during break and permits inactive employee to finish](../../tests/hr-attendance.test.ts#L440)                                    | SQLite / D1 通过 |
| BE09 | [rebinding invalidates captured person and old context without reassigning queued evidence](../../tests/hr-attendance.test.ts#L486)                               | SQLite / D1 通过 |
| BE10 | [required missing GPS is review evidence; non-self approval preserves location flags and raw values](../../tests/hr-attendance.test.ts#L506)                      | SQLite / D1 通过 |
| BE11 | [real calculation save and explicit draft creation preserve minutes and reject employee writes](../../tests/hr-attendance.test.ts#L572)                           | SQLite / D1 通过 |
| BE12 | [correction invalidates derived draft and same interval can generate a new version with changed breaks](../../tests/hr-attendance.test.ts#L612)                   | SQLite / D1 通过 |
| BE13 | [submitted downstream time blocks correction approval and leaves immutable raw evidence](../../tests/hr-attendance.test.ts#L666)                                  | SQLite / D1 通过 |
| BE14 | [source CAS rejects a prepared write after an independent raw event committed](../../tests/hr-attendance.test.ts#L702)                                            | SQLite / D1 通过 |
| BE15 | [historical face projection preserves 22 punches, cross-midnight grouping and idempotent import](../../tests/hr-attendance.test.ts#L716)                          | SQLite / D1 通过 |
| BE16 | [placeholder cancellation preserves original state once raw evidence exists](../../tests/hr-attendance.test.ts#L792)                                              | SQLite / D1 通过 |
| BE17 | [event attachment scope covers a missing middle day and atomically detects later source collection changes](../../tests/hr-attendance.test.ts#L812)               | SQLite / D1 通过 |
| BE18 | [next-day attendance preserves a prior-day calculation and pending correction while current stream CAS stays strict](../../tests/hr-attendance.test.ts#L870)      | SQLite / D1 通过 |
| BE19 | [same-day new evidence still invalidates pending correction and preserves immutable calculation history](../../tests/hr-attendance.test.ts#L966)                  | SQLite / D1 通过 |
| BE20 | [placeholder creation and withdrawal change only their own day business fingerprint](../../tests/hr-attendance.test.ts#L1028)                                     | SQLite / D1 通过 |
| BE21 | [pre-upgrade pending correction hashes tolerate another day but not a later same-day state change](../../tests/hr-attendance.test.ts#L1064)                       | SQLite / D1 通过 |
| BE22 | [calculation timesheet dependencies cover actual dates only, including the next date for overnight work](../../tests/hr-attendance.test.ts#L1151)                 | SQLite / D1 通过 |
| BE23 | [pre-upgrade calculation remains readable with its original hashes and requires a new calculation before draft creation](../../tests/hr-attendance.test.ts#L1212) | SQLite / D1 通过 |

BE17的标题较宽，实际动态断言是32小时完整会话中间日授权及撤派工后旧guard拒绝，不据此宣称已故障注入附件集合变化。BE18–23为跨日期来源/历史修复新增案例，包含相同状态恢复但版本上升仍拒绝、普通同日不依赖次日工时而跨夜仍依赖、旧计算保原hash且只能重算后生成草稿。浏览器修复复验见[Web报告](web-results.md)。

## 本批验收结果与未覆盖范围

Web实际步骤见[正式操作报告](web-results.md)：四条预置原始证据读取、480→更正420、私有JPEG签名拒绝及正确上传、独立批准、围栏修订、缺GPS待核、本人撤回、公司切换和中英文历史入口恢复。没有把读取预置事件当作在浏览器逐个采集四动作；同公司重绑、大分页和取消在飞行请求也未扩大为实际通过。

[Android正式报告](android/README.md)记录最终0.4.0/code5、[APK哈希](android/evidence/apk.json)及83个不同JVM两变体各通过、11项基础仪器、每变体lint0错误/29警告。11个最终业务阶段来自3个测试方法：中文5、英文6，包含实际断网、强停、恢复、重新鉴权上传、公司切换/退出、四操作补卡撤回/私有PNG/独立审核；英文更正阶段59.304秒通过，当前来源计算保存后sourceCurrent=true，显式生成1条480分钟draft，未自动提交批准。合成GPS阶段26.581秒通过，仅在模拟器test provider输入测试坐标，保留mock标记和复核说明；不据此宣称required政策接纳mock或真实位置可信。

构建、最终全量HR496/496及其他59通过/2条件跳过、49个运行源哈希、迁移保留和实际服务读回见[根汇总](README.md)。分项测试已包含在总回归中，不再次相加；本页41个ATT/BIO/ACC条目仍按实际子条件区分实现、部分和未实现，不能把测试总数当完成率。

本批候选B01–B26来自产品提案，仅有明确步骤、断言、运行版本的子条件写为实际通过。早期服务fixture错误、Android平台字段缺失及系统picker/可见控件定位失败均保留原日志，未改写成首次通过。读取13项及主链BE18–23的最后两库证据已归档；跨日期历史入口缺陷已修复，并经中文/英文浏览器与HTTP复验。

M2-C批量/团队/约束排班、津贴数量与累计上限，M3工资金额/来源采用及调整，M1的批准后撤销等扩展，以及M4–M6全部目标继续保留。真实设备GPS、真人/PAD攻击评测、正式生产部署与其他逐行未覆盖项仍须单独验收。M2-B本批验收通过、准备提交，不表示整个M2、全部181检查点或完整M1–M6已完成。
