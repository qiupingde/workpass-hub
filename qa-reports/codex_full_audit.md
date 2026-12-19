# WorkPass Hub 新加坡部署审计

2026-12-12 · 新加坡时间 UTC+8 · 员工端真机、银行导出、考勤与工资

## 一、上线判断

**可以继续受控试点。暂不建议独立承担法定计薪、报税或无人复核发薪。** 001 的四步手工打卡闭合，银行模块能冻结、校验和生成文件。要把这两端用于实际工资，还需证明中间的异常审批、法规算薪及银行接收与对账。此次未做银行沙箱或生产验收。

|优先级|证据与影响|放行条件|
|---|---|---|
|P0 法定计薪|有配置式薪项、分钟和倍率相关费率输入，未找到完整新加坡法定计算及申报链。即使净额平衡也可能漏缴漏扣。|接入已验证的本地薪资服务或补齐规则，以本地员工、不同年资 PR、WP、S Pass 做至少两个周期平行算薪，逐人对账。|
|P0 银行渠道|七家均需确认。两种历史格式存在渠道、字段上限或填充不确定性。|每个公司、银行产品和版本分别取得现行规范、测试通过凭证、双人复核及拒付处理演练记录。|
|P1 考勤证据|有定位权限却显示无可用定位，服务端仍接纳证据。12 月 6 日已批年假与已提交工时同日。|核对必需围栏模式下的人审、异常审批和发薪阻断。核实请假覆盖时段和冲突解决记录。|
|P1 工资单与对账|本人暂无可读工资单，不能用空页面验收法定字段。银行比较表不覆盖原始回盘。|检查实际发布单、补发单、离职单、银行拒付及部分退回人工流程。|
|P2 易用性|考勤日短暂要求选择人员，稍后自动加载本人。工时空筛选提示像整月无记录。|区分加载、未授权、无匹配和真正空月，避免错误引导。|

## 二、真机实测与证据

设备 vivo X90（V2241A），Android 16，1260×2800，com.workpasshub.android.debug 0.16.0（18）。登录会话有效，QA Mobile Test 01，员工 001，WorkPass QA 演示公司。无需读取凭据。通过指定 adb 定向设备，使用 input tap / swipe、uiautomator dump、screencap -p 和 pull。下表编号对应同目录 [phone-full-test](./phone-full-test/) 中的 PNG 文件，无前导零。共 50 张，逐张校验可解码及尺寸，页面判断结合 UI 树。截图含测试联系资料、公司与考勤记录，仅限内部使用。

|页面与实测操作|观察结果|截图|
|---|---|---|
|今天、刷新、轻点人脸标题|已提交待人事审核。无崩溃，未进入重录、未撤回。结束时仍待审核。|[1](phone-full-test/1.png)|
|打卡、定位说明、队列、签退|初始无未闭合时段，QA 测试工地 A，签到可点。确认前台一次定位后先本地保存，进入回执页。四步均在线接纳。|2–9|
|查看本机队列与服务端回执、原始证据、考勤日、补卡申请|队列有同步入口及服务端回执。原始证据显示工地与签退。月日历先提示选择人员，等待后列出逐日观察值。补卡“我的申请”无匹配。11、12 捕获过渡状态，以 11b、12b 为准。切回打卡再用左上返回成功，未使用系统 Back。|[9](phone-full-test/9.png)、10、11、12、[11b](phone-full-test/11b.png)、[12b](phone-full-test/12b.png)|
|班次与规则|点 12 日，返回后选中 12 日，未安排班次。Asia/Singapore，公司日历版本 0，当前个人预测 0 分钟，已发布历史无投影。应用内返回正常。|13–16|
|工时|12 月切至 11 月为空，再回 12 月。草稿、已退回为空，已提交见 6 日，已批准见 8 日 08:00–17:00、普通 8h、加班 0h，全部恢复。计量与津贴可加载，未配置政策，无可读计量单。|17、18、19-413/675/962/1183/175、20|
|请假|已批准筛选确认 2026-12-06 至 12-07 年假。公假安排显示日历及历史入口。权益、流水与撤销申请页面无可读权益账户。我的余额显示 2026 未配置政策。团队月历有假别和状态过滤。|21、[22](phone-full-test/22.png)、23–26|
|申请请假|年假，开始与结束默认 12 月 12 日，原因必填，显示提交按钮。左上返回，未提交。|27|
|工资|按入账月切 11 月、返回 12 月。点已批准、已作废历史、全部可读状态，展开查看说明，打开工资更正再返回。无可读工资单或更正，无法验证有数据时的筛选准确性。|28、29、30-633/969/273、31、32|
|我的|部门、岗位及员工组未设置。过往工作经历为空。家庭成员未启用。联系资料有变更流程和历史。外观打开浅色、深色、跟随系统选项。|33–38|
|我的下半页|滑动后打开语言选择、公司与账号，当前公司勾选。账户与安全展开权限说明。未改语言、外观、公司或账号，最终回到今天。|39–42|

### 实际写入的四条测试证据

|事件|设备时间|回执接收时间|返回打卡页|
|---|---|---|---|
|签到|16:35:02|16:35:05|工作中，见 [5](phone-full-test/5.png)|
|开始休息|16:35:45|16:35:46|休息中，见 [6](phone-full-test/6.png)|
|结束休息|16:36:02|16:36:05|工作中，见 [7](phone-full-test/7.png) 的队列|
|签退|16:36:20|16:36:22|无未闭合时段，见 [8](phone-full-test/8.png)|

按设备时间推算跨度 78 秒、休息 17 秒、净 61 秒。未验证分钟舍入和批准结果。四次均为手工证据，不含人脸核验。未见需处理的系统授权弹窗，事后查询粗略和精确定位权限均已授予。确认签到后一度出现 ADB 连接不可用，复连后核对回执，未重复签到。不能仅凭界面判断 GPS、围栏配置或服务器判定原因。

**日志范围**。adb logcat -d --pid=26851 -v threadtime 取到 288 行，覆盖打卡时段。FATAL EXCEPTION、AndroidRuntime、HTTP 或状态码样式 5xx 各命中 0。另查 crash 缓冲区包名命中 0。仅输出计数，未保存原始日志。缓冲区会滚动，客户端也可能不记录响应码，无法排除未记录的服务端错误。

## 三、银行导出

### 测试可复现性

工作目录 D:/项目Cloudflare部署/workpass-hub-main，pnpm@10.20.0，pnpm-lock.yaml，tests/hr-bank-*.test.ts 共 10 个文件。两次退出码均为 0。

|命令及范围|总数|通过|失败|跳过|取消 / TODO|
|---|---:|---:|---:|---:|---:|
|默认 corepack pnpm exec tsx --test tests/hr-bank-*.test.ts|135|126|0|9|0 / 0|
|仅测试子进程设置 HR_PAYMENT_REVIEW_CANDIDATE=1 后同命令|135|135|0|0|0 / 0|

tests/hr-bank-export.test.ts:40 起由 reviewGate 控制 9 项，候选迁移 0056/0057 用隔离测试库。两轮为同一组测试，无生产开关变更。覆盖格式字节、导出、并发与权限、审计展示、收款槽位迁移、会话隔离、内部复核表和比较 UI 等。通过不代表银行接收。

### 七行能力矩阵

依据 docs/HR-BANK-EXPORTS.md、src/config/hr/bank-export.ts、src/modules/hr/bank-export/formats/{README.md,index.ts}。七行均标为 requires_bank_confirmation，门户、H2H、API 能力标记不能证明已接通。**零配置可生产直传为 0 家，选配历史序列化器 2 家，另 5 家只能配置企业模板。** 所有渠道均可在引擎能力内使用经批准的 JSON。一次只能选一种，未配置或银行不符即拒绝。

|银行|已内置|企业仍须补齐|
|---|---|---|
|DBS / POSB IDEAL|DBS 注册项、通用引擎|确认 UFF 2.2 或实际签约版本、代码表、回执，手工建模板。|
|OCBC Velocity|OCBC 注册项、通用引擎|取得薪资布局、编码、逐项结果定义，手工建模板。|
|UOB Infinity|UOB 可选旧 BIBPlus GIRO|书面确认旧版和填充，或按现行模板另配。FAST 未实现。|
|Standard Chartered Straight2Bank|SCB 注册项、通用引擎|新加坡映射、截止时间、结果规范，手工建模板。|
|HSBC HSBCnet|HSBC 注册项、通用引擎|取得当地 MIG 和渠道配置。若要求 XML，现有模板不足。|
|Maybank Singapore|MAYBANK 可选普通 APS+ 2018|确认普通版、ASCII、CRLF、字段限制。增强版和 PayNow 不能直接生成。|
|CIMB BizChannel|CIMB 注册项、通用引擎|取得账户适用上传格式和确认规范，手工建模板。|

### Maybank 普通 APS+ 2018

formats/maybank-aps.ts。格式 maybank-aps-standard-2018-ascii，要求公司批准、审核来源与时间、当前渠道接受及 ASCII/CRLF 证据。文件名含小写 .txt 最长 20 字符，首位字母数字，主体另准下划线及连字符。ASCII 无 BOM，无表头尾、无填充、无引号转义，每行逗号分隔，**末行也有 CRLF**。

|顺序|内容与本地约束|
|---|---|
|1、2|新加坡 BIC 8 或 11 个字符，Branch 留空，形成两个连续逗号。|
|3、4|账号 1–34 位数字字符串，保留前导零。金额正整数分以 BigInt 转为元，固定两位小数，无千分位。|
|5、6|收款户名、交易参考各受共享层 140 字符上限。参考为空时代码拟用短横线，但共享校验先拒绝空值。|

逗号、双引号、非 ASCII、控制字符、以 =、+、@ 起始或负号紧接字母数字或左括号的值会被拒绝。无自动截断。**这些长度是应用约束，未核实为银行字段上限。** 服务层使用 WP 加去连字符的指令 ID，常规 UUID 对应 34 字符，要向银行确认备注容量。文件不含扣款户和日期，门户必须逐项对照冻结信息。默认检查日期不早于基准日，未提供该银行专用假日、截止时间和未来窗口。[历史 APS+ 指南](https://www.maybank2u.com.sg/iwov-resources/sg/pdf/eservices/aps-guide.pdf)不能证明当前渠道准入。

### UOB BIBPlus v3.04（2016-06-28）

formats/uob-v304.ts 与 formats/README.md。以下是程序输出规格。[UOB 历史 PDF](https://forms.uob.com.sg/secure/forms/business/pdfs/Bulk_FAST_GIRO_with_Advice.pdf)本次无法直接读取，未独立验证现行 Infinity 接受性。配置 uob-giro-payroll-v3.04-legacy，须公司批准、legacyUobAcknowledged、确认现渠道接受旧版及 1055 字节解释并留证。README 指出头部 616–810 未明、尾部填充表只到 615。

ASCII 无 BOM，每条 1055 字节，未列位置全为空格，文本左对齐右补空格，数字左补零，超宽报错。记录之间 CRLF，**末条后无换行**。N 笔共 (N+2)×1055 + (N+1)×2 字节。文件 UGAI + DDMM + 两位序号 01–99 + .txt，日期取创建日。位置从 1 起，含首尾。

|记录|位置、长度与内容|
|---|---|
|头|1 为 1，2–11 文件主名，12 为 R，13–22 服务类型，23 空，24–35 公司 ID 可空，36–46 付款 BIC，47–49 SGD，50–83 付款账号（实际 10 位数字右补空格到 34），84–223 户名 140，224–231 创建日、232–239 付款日均 YYYYMMDD，380–395 批次参考 16。|
|明细|1 为 2，2–12 收款 BIC 11，13–46 账号 34，47–186 户名 140，187–189 SGD，190–207 金额分 18，208–242 端到端 ID 35，278–281 SALA，578 为 N（关闭通知）。|
|尾|1 为 9，2–19 总分 18，20–26 笔数 7，27–42 校验值 16。|

- 扣款 BIC 仅 UOVBSGSGXXX 或 FAEASGSGXXX。收款 BIC 必须 11 位，不补 XXX。NORMAL 周一至五，EXPRESS 周一至六且所有收款 BIC 也须在这两者中。排除配置假日，付款日在基准日起 30 个自然日内，创建日不晚于基准日。假日列表允许为空，须另管更新及银行截单时间。
- 批次与明细参考禁用反引号、波浪号、"'!、@、#、$、%、''^、&、*、_、=、尖括号、方括号、花括号、反斜杠和竖线。明细 ID 批内唯一。名称仅按共享文本和 ASCII 限制，不能推定银行允许所有标点。
- 校验 F 为各填充后字符 ASCII 码乘字段内从 1 起位置求和。头计 F(付款 BIC)+F(付款账号)+F(付款户名)。逐笔加 F(收款 BIC)+m×[F(收款账号)+F(收款户名)+22]+F(SGD)+F(18 位金额)+F(SALA)，m 从 1 到 9 循环。22 为薪资，函数也允许 20，但本路径默认 22。此校验不能替代签名。公司每日 GA 序号由服务层防重复，跨系统上传仍须统筹。

### 通用引擎、持久化及对账

以下路径均相对于 src/modules/hr/bank-export/。按职责检查目录 17 个文件，包含上文 3 个专用格式及说明文件。

- index.ts、types.ts、formats/index.ts 对外导出命令、下载、比较与共享契约，按 bankId 分派。formats/validation.ts 校验真实日期、新加坡 BIC（4 字母 + SG + 2 位字母数字 + 可选 3 位）、账号字符串、正安全整数分及总额、唯一指令 ID。拒绝首尾空白、控制和格式字符、非法代理项。共享快照允许 1–10000 笔。
- formats/template.ts 使用白名单字段，一个字段只取来源或常量。审批需 approvedBy、approvedAt、source。CSV 支持逗号、百分号、竖线、分号、制表符，可选 RFC4180 或无引号。定宽按编码后的字节计宽，左右对齐补位，逐行核宽。ASCII 或 UTF-8，仅后者可 BOM，显式 CRLF/LF 和末行换行。可选头尾、总额及笔数，每组 1–100 字段，明细至少有收款账号与金额。可设单字段字节上限、银行日、假日、未来天数、笔数和文件大小，应用文件上限 16 MiB。
- service.ts:608–799 对 batch.create 和 batch.createPartial 限 1–50 个不重复工资 ID，逐单生成一条。**50 是应用限制**，模板可更低。核对已批 SGD、公司与受益人、可付余额，普通批取剩余，部分批按预期金额且不得超过可用额。先试渲染再预留，工资、收款户和规范冻结。批次总参考输入可达 140，UOB 只有 16，公司 ID 输入可达 140，UOB 只有 12，超长在导出前被拒，建议录入处即时提示。
- persistence.ts、service.ts:1051 起及 src/lib/crypto.ts。账户私有详情、冻结快照和文件经 seal 加密，底层 AES-256-GCM，拒绝无加密结果，展示掩码。文件 SHA-256、会话与公司权限复核、原子守卫和幂等记录保护下载与并发写入。下载后的明文需另设受控存储和清理期限。未审查部署密钥或生产数据库。
- split-rule.ts、saved-split-preview.ts、payment-split-candidate.ts、split-plan-draft.ts 包含分配规则、版本与账户校验、金额预览、草稿、取消和分页。inflight-recovery-candidate.ts 需候选开关和公司模式，检查凭证哈希及人员隔离。预览、草稿或候选代码不等同于已执行分账或已启用复核。
- receipt-preview.ts 只读标准化比较表，列为 batch_reference、instruction_reference、account、currency、amount_cents，上限 500 数据行、100000 字节，按已提交批次和冻结明细核对。reconciliation.ts 支持释放及重开更正，核对日期、币种、状态和付款关联。**无七行原生回盘解析、自动查款或部分退回闭环**。部分发薪与部分退回是不同流程。不得仅凭下载或上传就记为到账。

### 格式缺陷及复测建议

1. **可静态确认**。Maybank 的空备注回退不可达。通用模板仅强制账号及金额，允许缺少银行实际必填的 BIC、姓名或参考。企业审批字符串和可解析时间不能自行证明渠道认可。建议用银行签字样例锁定字段与版本，并校验批次参考和收款参考可回查。
2. **拒件风险**。两种历史格式均不能原样写中文、泰米尔文等姓名。不要自动转写或裁剪，应采集银行登记英文名。验证连字符、撇号、逗号、长姓名、8/11 位 BIC、前导零、假期与节前截单，分别比较整文件字节。Maybank 未见固定栏宽依据，不能套用 UOB 字段长度。
3. **模板复核风险**。CSV 公式样式检查针对来源字段，常量不走同一判断。固定宽度和 CSV 都不验证账户归属。避免用表格软件打开再另存发薪文件，双人核对户名、账号尾号、笔数和总额。
4. **渠道缺口**。未见 PayNow 代理标识支付、FAST 实际发起、ISO 20022 pain.001 XML 生成、pain.002 解析或银行签名传输。建议逐行测试 1、50、51 笔、重复序号、重复提交、混合成功拒绝、次日退汇和重试。51 笔应明确拆批并验证无重复。

## 四、新加坡考勤与薪资产品差距

将 docs/HR-FINANCE-GAP-REVIEW.md、HR-TIME-GAP-REVIEW.md、HR-COMPLETION-PLAN.md 作为历史基线。旧文中的“人工工资、缺工时来源、报销待实施”已有部分后续实现。以下“未见”仅限此次仓库及入口，不能推断外接服务或生产开关状态。

### 现有业务链与断点

|领域|现有能力与代码证据|还需验证或补齐|
|---|---|---|
|现场考勤|attendance/events.ts、geolocation.ts、corrections.ts 支持原始证据、补卡、位置精度与围栏内外、边界不确定、离线标记。required 且有策略异常转 manual_review_required，其他标记可为 warning。face 模块配合人脸登记。|接纳证据与允许计薪要分层。验证无定位、围栏外、弱网重传、换工地和待审人脸，检查异常能否直接进入已批工时。此次未做人脸识别或反欺骗测试。|
|排班和工时|roster-planning、scheduling、time-batches、work-limits、holiday-observances、leave-management、leave-entitlements 已有排班诊断、工时批次、额度及假日安排。operations/time-plan.ts:76–90 校验起止与净分钟。|该录入路径拒绝结束早于开始，22:00–06:00 要拆日，不能因排班支持夜班就假定全链支持。测试跨公假、跨月、休息跨零点和多工地重叠。12 月 6 日先查时间覆盖，再决定是否阻断，不推定重复发薪。|
|计薪|payroll-settlement/source-time.ts 引用工时版本，policy-validation.ts、math.ts 支持月薪、普通工时、分数运算、早晚加班或规范加班、休息日和公假费率、缺勤和无薪假。另有计量来源、预支、工资审批与发布、payroll-windows、payroll-adjustments。|费率由配置驱动。月薪 calendar_days 分摊应对照当地不完整月份适用公式。验证更正重算、旧人工单并存、撤销已付工资、来源变更及舍入差额。|
|报销与平台|src/modules/hr/claims、payroll-settlement/claim-sources.ts 和 mobile/android/app/src/main/java/com/workpasshub/android 下 ui/ClaimScreen.kt、ClaimDraftEditor.kt、ClaimDraftWithdrawal.kt、data/ClaimEligibility.kt 存在。|不能写成 Android 完全没有报销。当前五项底栏未见独立报销项，构建、权限、其他入口和端到端操作未核实。mobile 下仅见 android，未发现本仓原生 iOS 工程。|

### 法规核对与验收用例

以下是上线核对清单，未进行法律认证。建议按生效日期保留计算规则、输入、逐项结果、例外审批和申报回执。

- **CPF**。公司及 IPA 资料有 cpfNumber。未见完整公民／PR 身份、PR 年资、年龄、普通及额外工资上限、双方份额、舍入及追补引擎。分别模拟入籍、转 PR 和年终奖金。外籍非 PR 不应因存在公司 CPF 编号就自动扣缴。[CPF Board 外籍雇员说明](https://www.cpf.gov.sg/service/article/if-my-foreign-employees-request-to-contribute-to-cpf-can-i-make-cpf-contributions-for-them)
- **FWL**。未见按准证类别、来源、技能级别、有效期间计算雇主 levy 并与账单核对的完整流程。建筑业还需核对配额及技能分类。列雇主成本，勿设计成工人个人扣款。[MOM 建筑业准证与 levy](https://www.mom.gov.sg/passes-and-permits/work-permit-for-foreign-worker/sector-specific-rules/construction-sector-requirements)
- **SDL 与自助团体**。SDL 对适用本地和外籍人员按月工资 0.25%，每人最低 S$2、最高 S$11.25，需处理雇主合计取整。SHG 要分别判断 CDAC、MBMF、SINDA、ECF 适用资格、工资档、豁免及变更。未见相应完整规则表与申报核对。[CPF Board SDL](https://www.cpf.gov.sg/employer/employer-obligations/skills-development-levy) · [SHG](https://www.cpf.gov.sg/employer/employer-obligations/contributions-to-self-help-groups)
- **IRAS**。未找到 IR8A、适用附表、AIS 提交与更正回执，或 IR21 离职税务清算及资金暂扣释放闭环。检查次年 3 月 1 日申报节点、五人及以上或被指定雇主的 AIS 义务、非公民离职或离境的例外与清税指令。应在最终发薪前判断暂扣。[IR8A](https://www.iras.gov.sg/taxes/individual-income-tax/employers/auto-inclusion-scheme-%28ais%29-for-employment-income/reporting-employee-earnings-%28ir8a-appendix-8a-appendix-8b%29) · [AIS](https://www.iras.gov.sg/taxes/individual-income-tax/employers/auto-inclusion-scheme-%28ais%29-for-employment-income/join-the-auto-inclusion-scheme-%28ais%29-for-employment-income) · [IR21](https://www.iras.gov.sg/taxes/individual-income-tax/employers/tax-clearance-for-foreign-spr-employees-%28ir21%29/clearance-directives)
- **MOM 工资单**。src/server/hr/payslip.ts 有公司、姓名、期间、收入和扣项行、预支抵扣、毛净额及按 paidOn 排列的付款记录。未见该通用行结构强制完整区分基本工资、计时或计件单价及数量、起止日、各类津贴与额外支付、CPF 等扣项、OT 小时／金额及不同 OT 期间。核对实际支付日期、净额与每笔付款，抽验分次付款及多语言成单。[MOM 雇佣法规指南](https://www.mom.gov.sg/-/media/mom/documents/employment-practices/workright/workright-guide-employment-laws.pdf#page=10)
- **Part IV 加班与休息日**。work-limits/math.ts 可设日周月、工作或 OT 分钟及保存／提交／审批阶段。未见默认按工种和基本月薪自动判定适用性并强制 4320 分钟。核对体力劳动者 S$4500、其他适用人员 S$2600 门槛和经理主管等排除情形。适用加班至少基本时薪 1.5 倍，通常每月 72 小时，另核例外与豁免。测试 71:59、72:00、72:01。休息日或公假正常时数与超出正常时数应分开累计。[MOM 工时、加班与休息日](https://www.mom.gov.sg/employment-practices/hours-of-work-overtime-and-rest-days)
- **2.0 倍与公假**。不可统一套用双倍时薪。休息日按雇主要求或员工请求、是否超过半天、是否超过正常日工时分档，例如雇主要求且超过半天至正常日工时对应两天薪，超出部分再算 OT。公假工作通常涉及额外一天基本薪，需区分公假落在休息日或非工作日、替代安排及超时。现有费率桶未证明这些判断会自动完成。[MOM 公假工作](https://www.mom.gov.sg/faq/public-holidays/can-an-employee-be-required-to-work-on-a-public-holiday)

## 五、边界及交付

仅写指定报告和手机证据，未编辑项目源文件。原报告为 0 字节。工作目录无可用 Git 元数据，不能提供 git diff 证明。只运行银行专项，未执行全量构建、类型检查、生产迁移、真实银行上传、汇款或外部通知操作。未操作 CLOUD-QA-001 报销，未变更人脸、审批或账号设置。实测新增的四条 001 证据保留，未回滚。未验收系统返回键修复、真实工资单、iOS 或银行实收结果。

Context7 查询返回月额度耗尽，改查 [Android 官方 ADB 文档](https://developer.android.com/tools/adb) 与上述机构资料。银行格式结论优先描述实现，现行产品应由签约银行书面确认。
