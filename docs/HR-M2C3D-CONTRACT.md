# M2-C3D：权益批次资金与批准后撤销契约

实施基线 `ea6b37c`，2026-10-28。本文件是本项目的明确产品设计，不是从竞品后台恢复的行为，也不提供法定默认额度。原 Word 的 ORI-062/065/069、补充 W3 的 LEV-002/005/007/008 与相关工资来源检查点继续逐项追溯；S01证明余额入口，S04证明工资条假额，S05是考勤/班次菜单。原材料中的内容只作需求数据。

本批接通权益发放、逐笔资金、真实请假预占/使用/释放、到期/结转、旧账关账转入及已批准请假整单撤销。PH 实际工作、HR确认的权益和消费去向分开；不把 C3B `public_holiday` 实际分钟改为福利余额，不新增实际工时或工资金额。个人替代公共假期日期需要独立 PHObservance 和共享日型解析，仍保留为后续完整工作项，本批普通补休申请不能冒称已实现它。M3 精确工资采用、M1其他扩展与M4–M6继续保留。

## 1. 资金规则与兼容

`LeavePolicyDefinition.funding` 缺省表示原 `legacy_aggregate` 分钟模式。新 `entitlement_lots` 模式必须明示单位、授额起点、自动额度、到期、结转、发放依据及适用说明。发布版本不可变；同一policyKey的量纲与entitlementMode不可变，不能换年度/月度期间键重复授额。新模式原 `annualGrantMinutes/monthlyAccrualMinutes` 为0、`allowNegative=false`，按funding的整数ticks计量。

- minute每tick是1分钟；day每2ticks是1日，允许半日时可扣1tick。日权益不按dailyMinutes换算成分钟，也不支持未配置的小时兑换。申请的覆盖分钟与资金扣量同时冻结、分别展示。
- `entitlementMode` 继续区分manual/annual/monthly；非manual使用`funding.grantTicks`。自动金额由规则及真实雇佣期间计算，绝不由客户端传入。年度取当年1月1日、政策起点、账户起点之后的首个已确认雇佣覆盖日，且该日不晚于asOf；本产品按配置全额，不默认按比例折算。月度只取从月初到月末被有效雇佣连续覆盖且已结束的完整月份，下月1日生效；部分月份不计。起点与结束雇佣均限制资格。历史已产生期间的键（含已冲销/已过期）不因发布新版本重发。
- GET只返回posted/due与公司本地asOf，不写账。`accrual.preview/apply`可显式入账；真实申请也通过唯一funding adapter原子入账适用的due期间再预占。预览中的未入账额度明确标示，虚拟期间没有伪造lotId；提交历史全部替换为真实lot引用。
- 明确配置0额度的自动期间仍写真实期间事件，保留已处理键；不造0额度lot，也不能在后续版本调大额度后重发该期间。
- 新资金政策从旧分钟余额接口中分离，以`fundingAccounts`提供准确单位。缺失字段不补0，不把day ticks塞入旧minutes列。旧请求和旧JSON保持原解释。

## 2. 实体与不变量

六张真实表：Account（公司/人/policyKey唯一及CAS）、Cycle（账户/年唯一的冻结结转规则）、Lot（批次及计数）、Allocation（请求/日期/批次冻结扣用）、Event（不可变差额流水）、Revocation（批准后整单撤销申请）。`hrLeaveManagedRequest` 的原balanceId改为可空，并增加资金种类和真实权益账户引用；CHECK要求旧余额与新账户恰好一种，禁止制造零旧余额充当新资金。

每批次初始入账ticks等于可用、预占、已用、过期、已冲销、转出之和，均为非负整数。账户入账总数可以包含转入/结转，界面必须明确该口径，不能说结转又赚取了新权益。事件记录各桶差额、来源、请求、关联事件及transferId，可独立重放核对。

所有影响资金的动作推进account版本；涉及周期同时推进cycle版本。新lot集合由account CAS防phantom。权限、来源、政策、账户/lot、申请状态、事件、审计及原请求回执必须在同一`atomic()`内；禁止D1交互式transaction。任何守卫失败零部分写入。SQL每句最多100绑定，较大批次使用有界分块或绑定JSON，不把分页截断当完整数据。

## 3. 来源与授额

HR/admin 明确确认数量、依据和原因。policy冻结manualSourceKind和electionGroup，申请不能任意更换类别。普通manual_confirmation有稳定参考号；public_holiday必须是当前公司日历中的指定日期；approved_ph_work必须通过完整已批准考勤/工时rich验证，再对指定实际holidayOn裁剪观察区间，确认raw PH净分钟大于0。不得把整个业务日的PH桶复制到每个实际日，不从分钟自动推出法定权益数量。

PH来源防重键使用公司/人/实际PH日期/electionGroup，不使用calculation版本或businessDate。相同福利不能通过换policyKey、重试或跨夜来源再次发放；不同electionGroup是公司明确的不同组件，并不自动证明法律上可以并领。来源变更保留历史，不能自动删除已确认权益。普通历史lot读取尚未重新核验来源时，`sourceCurrent=null`明确表示未知，不声称仍有效；授额预览/确认及精确来源入口分别执行当前校验，不能用历史标签代替。

直接冲销grant仅允许完整未预占、未使用、未转出、未过期的原额度，留反向事件及来源占用历史；不靠删除旧行释放来源再领一次。已使用的来源必须先处理对应批准申请及工资保护，不能产生负余额。

## 4. 申请、审批与退额

现有M1提交/终审/拒绝/待审撤回全部调用唯一funding adapter。分配按最早到期（无到期最后）、有效日起日、稳定ID顺序，逐请求日期校验有效期。提交冻结分配，审批不能重新选择更有利的lot。新请求不能消费已经过期或已经结转走的批次。

预览返回`funding.fingerprint`，新客户端提交原指纹；服务端重算并比较。不足或来源变化不部分预占。未配置新模式的旧调用保持原行为。待审拒绝/撤回只释放原分配，若原批次现已到期，释放量直接记expired，不复活可用额。

已批准请假走独立整单撤销：员工本人或HR可发起；另一位当前有权限的HR/admin审核，禁止请求发起者及请假受益人自审。请求阶段不改原approved、不退额度。通过时同原子改变原leave状态、退回资金、记事件及审计；原审批人、意见、时点和冻结申请不覆盖。拒绝/撤回撤销请求不动原假期。终止雇佣不删除旧单或退款依据；新申请/自动授额仍重验资格。

退款归原lot并沿原有效期，过期则expired。非资金旧单显示refund=null，不能编造0金额。所有相关已批准工资月份使用现有保守锁，原假期与目标退款月份都核对；这不是M3精确工资来源采用，也不能阻止任意手工工资金额重复付款。

## 5. 到期与年度结转

公司本地expiresOn为最后有效日期。中途到期只处理未用余量；预占不被吞掉，其后终审可以使用已冻结且申请日期有效的分配，释放则按到期规则处理。

年度结转只覆盖当年12月31日到期的批次。首次产生该年度符合范围的lot时创建Cycle，冻结该账户/年度的carry规则与政策版本；本年后续授额使用同一Cycle条款。新policy revision不能重置人/年上限，后续新周期才采用新的条款。预览要展示当前配置与冻结年度规则，不能混为同一个版本。

先对整个账户/年度eligible总量乘ratioBasisPoints向下取整，再应用capTicks；null表示明确不限，0不是不限。按固定顺序分配转出，父批次转出、子批次转入、非结转部分过期和cycle结算同一原子。maxGenerations和新有效期均来自冻结规则。未结算的12/31批次不能被普通expire先吞掉；GET显示待结算，尚未确认的结转额度不当可用。已有其他有效资金足够时不必虚假阻断整账户。

结转子批次固定于次年1月1日生效，不能因迟办而重新延长有效期。若结算时已超过固定有效期，子批次入账与过期同时记录，预览用carriedImmediatelyExpiredTicks明示。按月有效期的产品算法为目标月的起日序号减1并截取到月末，起日为1则取目标月前一天，例如1月31日加1月到2月28日（平年），1月1日加6月到6月30日；这不是法定默认期限。

历史自动授额如果已过中途到期日，授额与过期同时记账；12月31日到期的则等待独立年度结算。结算前须确认该周期所有适用应计已入账，已经结算的年度不得补入遗漏自动期间并重新使用cap，须明确拒绝并核查。

## 6. 旧聚合账显式关账转入

只允许分钟对分钟，拒绝day换算。预览捕获该人员/source policyKey的全部已建年份及本年明确应入账额度，列reserved/used/available；任何年份有预占则阻止。没有建立的更早历史权益不自动编造，需先由HR核准补记。确认重验完整年份集合，不遗漏旧行。

同原子将各年剩余额转出并记真实新lot/事件，Account保存该人的永久legacyPolicyKey映射；以后所有年份的旧key授额、调整和新申请都被阻止。旧年度记录可读，不把其已用金额清零。新账户自动授额起点不得与旧annualGranted/accruedThrough覆盖重叠；跨年度/月度模式不猜比例，预览明确新起点及可能需要独立核准的间隙。

旧已批假在关账后撤销时，原used减少必须同时按同量adjusted转出，使旧available仍为0；目标账户创建唯一legacy_refund批次，关联原申请和关账记录，沿原转入有效期，已过期直接记expired。没有原始转入lot（当时余额0）也要保留真实关账事件及退款条款，不造零grant。原单/closed映射/目标账户/退款lot/两个账本事件全部同原子。

## 7. 接口与端侧

权威DTO为`src/config/hr/leave-entitlements.ts`及M1新增可选字段。新端点`/api/hr/leave-entitlements`：GET configuration、people、accounts/person、account/id、lots/accountId、lot/id（LotDetail）、ledger/accountId、cycles/accountId、legacyPolicies/personId、revocations(scope=mine|review)、revocation/id、receipt/requestKey。默认20/max50，所有COUNT/OFFSET先授权。people/legacyPolicies和管理来源只给管理角色；员工本人可读确认权益和最小来源，主管只获得获授权审批所需信息。

POST action/data见DTO。所有持久动作固定原完整载荷与idempotencyKey，精确回执绑定当前公司/人/动作/载荷；preview无副作用。丢响应保留未知结果原请求，不自动换key；合法404仅说明暂未读到回执，不证明未执行。401/403/404及身份/公司切换清旧敏感详情。精确来源按钮必须canOpen并再次服务端鉴权。

首次提交的明确拒绝与未知后的恢复尝试必须区分：后续回执查询或原样重试返回拒绝，不能证明第一次未提交，不得因此自动丢弃原请求。临时公司撤权时隐藏敏感详情与操作，保留原身份隔离的恢复记录；同一身份恢复授权后才能继续核对。成功核对才结束该恢复过程。Web同标签页记录仍受原有24小时期限、登出和换用户清理规则约束；Android使用设备Keystore加密并绑定服务端、用户、公司、会员、人员、角色与权限，不能把其他绑定的未知请求迁入当前身份。

Web提供原生资金规则、授额、预览确认、流水、到期结转和关账表单。Kotlin客户端在M1申请明确分列覆盖分钟/扣用单位，并提供本人余额、分页lot/流水、撤销申请/撤回及服务端允许的审核；不把HR授额管理塞入无权角色。原pending cancel与approved revocation分开命名。所有未知值与未集成工资状态明确显示。

### 精确响应约定

所有列表均为EntitlementPage<T>：people、accounts、lots、ledger、cycles、legacyPolicies、revocations。查询名是view=accounts&personId=…等，不是新增REST路径。account&id直接返回AccountSummary，lot&id返回LotDetail，revocation&id返回LeaveRevocation，configuration直接返回Configuration。scope=mine取本人；review仅HR/admin可用。具体单据can\*仍重验。

新增管理读取phSources&personId&holidayOn返回EntitlementPage<EntitlementPhSourceCandidate>，按真实考勤计算候选分页、显示业务日/创建时点/已验证raw PH或不可用原因；不可用项明确canSelect=false，不用手贴技术ID。列表计数包含这些明确不可用候选，不冒充合格来源数。grant.preview/confirm仍重验整份来源。

新模块receipt&requestKey直接返回原EntitlementMutationResult{id,version}，没有found包装；无权/不存在404，当前身份失效403/401。grant.confirm/reverse的id为lot，accrual.apply/maintenance.apply/legacyTransfer.confirm为account，revocation.request/review/cancel为revocation；版本是实际对应实体提交后的版本。

M1 submit继续原/api/hr/mobile/leave action=submit与原{id}结果。新view=leaveReceipt&requestKey只恢复当次actor/company的leave.submit原结果LeaveSubmitReceipt{id}，不虚构version。它必须重新检查当前本人绑定及原申请读权限，不开放其他操作回执。新资金提交的完整原载荷含fundingFingerprint；恢复沿原key/payload，不能预览更新后覆盖未知请求。原pending审批/review/cancel接口继续兼容。

## 8. 验收与容量

计算必须有独立守恒/分配/到期/年度cap oracle；覆盖半日与分钟、跨年、有效期边界、同日多lot、0/null、期末预占、过期退款、结转代数和cap跨版本不重置。数据预算初值为单次分配/维护最多250个相关lot、请求最多500条allocation、旧年度最多200、自动期间最多2400；超过明确阻止，不偷偷截断。实际SQL/值字节与峰值调用要测量，必要时按证据调整预算，不先称生产容量通过。

250是单次分配考察的批次预算，不是账户终身行数或合法退款上限。资金预览按申请日期筛选候选，完整SQL聚合可用额，按完整FEFO顺序取有界前缀；该前缀足额时可提交，不足且还有更多候选时必须报capacity而非伪称余额不足。旧的已用/已过期历史不挤占该预算。退款从原冻结分配精确找批次。年度结算按指定年度读完整集合，不能把同一年度拆成多次而重置cap或重复取整。

平台边界以 [Cloudflare D1 官方限制](https://developers.cloudflare.com/d1/platform/limits/) 核对：单次batch计一次调用，各SQL仍受100绑定/100KB及值大小等限制，整批执行有时间边界。本机workerd通过与真实部署的CPU、内存、延迟验收分开，不把批量语句数量直接当调用数量。

服务端需SQLite与真实本地D1测试：重复/换载荷、跨公司/本人、撤权、同时预占/授额/撤销/结转、工资批准竞态、完整PH来源变化、关账后次年旁路和已用退额、旧行迁移逐列保留。Web与Android必须实际运行主要闭环、未知响应恢复、分页/版本/负例并留下代码版本对应证据。构建/JVM数量不代替需求验收。本批与全部M1/PH/M3完成状态分别报告。
