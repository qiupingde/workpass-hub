# M3 首组工资金额与扣减覆盖内核独立审查

审查日期：2026-10-28。范围是纯函数，不涉及业务数据库、HTTP、Web、Android 或真实工资。审查者只读根任务的源码与测试；只在 ignored `work/m3a/` 新建探针与本报告。没有修改共享运行代码。

本轮未发现金额计算错误或无薪假与缺勤重复扣分钟的 HIGH/MEDIUM 问题。首轮发现一个输入顺序影响精度容量拒绝的边界，根任务已经修复；第二轮独立对照实际通过。此结论仅适用于下列内核，不表示 M3 来源采用、工资发布或财务业务已交付。

## 1. 审查范围与证据

| 文件 | 核对内容 | 证据层级 |
| --- | --- | --- |
| [payroll-calculation.ts](../../src/config/hr/payroll-calculation.ts) | 有理数、货币最小单位、单项费率/单位、扣减覆盖 DTO | 静态读取；金额/覆盖字段实际用于探针 |
| [math-fractions.ts](../../src/modules/hr/payroll-settlement/math-fractions.ts) | 安全整数转 BigInt、约分、精度预算、显式舍入、修复后的规范求和 | 静态 + 独立纯函数执行 |
| [math.ts](../../src/modules/hr/payroll-settlement/math.ts) | 同项数量先合并、项后舍入、总额上限、借支单列、净额非负 | 静态 + 独立纯函数执行 |
| [math-coverage.ts](../../src/modules/hr/payroll-settlement/math-coverage.ts) | 半开区间、无薪优先归属、缺勤并集、来源冲突、日期/容量 | 静态 + 独立端点扫描 oracle |
| [hr-payroll-calculation.test.ts](../../tests/hr-payroll-calculation.test.ts) | 根任务原 16 项及修复新增第 17 项的断言范围 | 读取；17/17 为根任务执行结果，本审查未重跑该套 |
| [math-time.ts](../../src/modules/hr/payroll-settlement/math-time.ts) | 审查期间新增的跨日调整分配 | 仅补充静态阅读，不计入下述探针覆盖 |

当前文件 SHA256、大小及本报告/探针元数据见 [math-review-manifest.json](math-review-manifest.json)。这是修复后的审查快照；不把当前源码 hash 冒称为首轮原版本。首轮探针源码与 JSON 原字节保留。

## 2. 实际执行的独立检查

首轮：`node --import tsx work/m3a/math-independent-probe.ts`。结果见 [math-independent-probe.json](math-independent-probe.json)。

修复后第二轮：`node --import tsx work/m3a/math-independent-probe-second.ts`，exit 0。结果见 [math-independent-probe-second.json](math-independent-probe-second.json)。

| 独立对照 | 组合数 | 结果与确切边界 |
| --- | ---: | --- |
| 两数量有理金额 | 7500 | 分母 1/2/3/4/6，分子 0..4，4 个费率，3 种舍入；用独立“十二分之一单位”的安全整数 oracle，比对金额、精确分数交叉乘积及反向输入结果 |
| 无薪/缺勤覆盖 | 10000 | 端点范围 0..4，两段同源无薪与两段缺勤，采用端点扫描计算并集/交集，未复制内核逐分钟位图；五项分钟数与输出 slices 守恒均一致 |
| 不同无薪来源归属 | 100 | 两段不同来源；有严格交集必拒绝、只接触边界允许，合法总分钟正确 |
| 精度容量排列反例 | 5 种排列/集合 | 三种互补排列都接受且金额为 15；两种真正超精度排列都以同一 code 拒绝 |

这些是纯函数组合，不是 17600 个业务验收案例，也不替代根任务 17 个 Node 测试或其 1836 个单分数对照。

## 3. 已发现并修复的顺序边界

首轮原实现逐行求和。对 15 个合法素数分母 `p`，各提供唯一来源的 `1/p` 和 `(p-1)/p`：每个输入整数均小于 1e9，30 行精确总量为 15。

- 交错排列每对相邻，计算得到 15。
- 先全部 `1/p`，再全部补余量，中间分母达到 80 位预算，返回 `payroll_fraction_capacity`。

这不是算错钱，但使相同规范输入的接受/拒绝取决于来源顺序。根任务修改为每行约分、同分母合并并化简，再按分母/分子规范排序求和；本审查复读 [math-fractions.ts](../../src/modules/hr/payroll-settlement/math-fractions.ts) 的 `sumFractions` 和 [math.ts](../../src/modules/hr/payroll-settlement/math.ts) 的调用，第二轮证实 grouped/interleaved/reverse 均返回 15，非互补超精度正逆序均拒绝。

明确保留的边界：80 位是安全计算预算，并不承诺接受所有最终可化简的任意有理数表达；现在预算决策与输入行排列无关。常见分钟/天/月份分母远低于此边界。无需据此宣称无限精度。

## 4. 数学与产品语义结论

### 整数、金额上限与舍入

输入先验证 safe integer 才转 BigInt；输入分子/分母最大 1e9，分母和费率 `per` 的分子必须为正。分数约分，结果精确分子/分母用十进制字符串输出。BigInt 中完成乘除与舍入后，金额才转 Number。每项和分类合计最大 100000000 个最小货币单位，净额减法在安全整数范围内。没有二进制浮点金额误差路径。

同 component 的全部数量先合并，再按其明确规则舍入，收入/扣款各自累计已经舍入的明细。`half_up` 对正数中点向上，`down`/`up` 分别向下/向上；负数输入被拒绝，不能据此推断未来负调整的舍入语义。

服务层必须规范 component 的业务分组：同项目、规则版本、费率、单位、币种、舍入方式不能仅因翻页或工地拆成更多金额行。不同 component 分别舍入会产生合法但不同的分差；本纯函数不能辨认业务等价的任意 key。界面需要展示行舍入和合计，不应另算一个未说明的“先总额再舍入”。

### 货币与单位

当前币种检查是三个大写字母且费率币种一致，不是 ISO 币种目录、汇率或最小单位位数引擎。M3 接入现有 SGD 财务链时应明确限制 SGD；不可把一个通过纯函数的三字母字符串解释为多币种产品已支持。

`unit` 是该 component 的统一业务约定。纯函数可拒绝未知枚举，但不能识别调用者把 480 分钟误标成 480 天。来源适配器必须把分钟/小时、C3D 的 day ticks、C3B occurrence/period 的分数与 `rate.per` 同量纲绑定，并留冻结换算说明，不能默认一天等于 480 分钟。

### 无薪与缺勤互斥

区间是 `[startMinute,endMinute)`，允许午夜结束 1440。每个日期分别 union，重复的同来源无薪片段只算一次；不同无薪来源重叠直接拒绝。无薪覆盖部分从缺勤中移除，`totalDeductibleMinutes = unpaidMinutes + absenceMinutes`，不会把同一分钟双扣。输出合并连续同归属区间，便于工资说明。

输入必须已由服务确认：真实批准、属于本人/公司、适用于该计薪方式、在有效工作范围内的无薪时段；缺勤是显式提供的来源，不因空考勤自动推断。这里没有工作日/公假/假额资格判断，更不把 C3D 按天资金扣额当工资扣减分钟。

月薪基数的按月规则与无薪/缺勤扣款必须有显式分母与适用政策；时薪只对实际已核准量计收入时，不应再因未赚取的同一小时额外扣一次。本函数能计算两种行，却不会替服务选择合法组合。

### 去重、借支与安全边界

`sourceKey` 在 component 内唯一，不是跨 component 的结算占用。相同工时可能合法支持基本工资与某项津贴，因此不能简单全局拒绝；canonical 原量与 C3B 调整后量的互斥、来源是否已经在另一工资单结算，仍需要服务的精确 source claims。

`allocatedCents` 单列从净额扣除，函数不自动再造借支行；但它不核对借支台账，也不能阻止调用者把同借支伪装成另一扣款 component。应由受控 DTO/适配器禁止重复采用。测试“借支不自动作为行”不能扩写成所有输入下都能识别重复借支。

这是受限纯运算，不含身份、数据库事务、策略发布、来源版本重验或支付。当前有明确容量（250 components、单项 5000 rows、总 10000 rows；coverage 62 天、总 5000 区间）。覆盖扫描工作量有界，但本轮未做最大容量耗时基准。

## 5. 新增实际日期分配的接入提醒

审查末段看到新增 `math-time.ts`，只做了静态阅读，不把金额 probe 当它已通过的证据。实现显式按 earliest/latest 分配每桶扣减，保留 canonical buckets，不把扣减量伪造成某个真实打卡时点，这与产品层分离要求一致。

已向根任务核对只接受 businessDate/次日的边界。原始考勤可接收最长 36h、可能涉及第三个实际日期，但这不等于现有 rich 来源可计算/批准三天。复读 [attendance/time-bridge.ts](../../src/modules/hr/attendance/time-bridge.ts) 183–197 行、[scheduling/calculation.ts](../../src/modules/hr/scheduling/calculation.ts) 的 2880 分钟上限，以及 [calculation-history.ts](../../src/modules/hr/attendance/calculation-history.ts) 的 `savedCalculationDates`，均明确最多业务日及次日；超出原始事件返回 `outside_business_window`。另 [source-rich.ts](../../src/modules/hr/work-quantities/source-rich.ts) 282 行核对已采用 link 数与完整集合一致。

因此两日上限与当前已验证 rich 计算一致，本审查不把原始事件窗口误称合法三日 rich 来源。服务适配仍必须重验完整 links，不能 `slice(0,2)` 截取；canonical 已批逐日手工工时另按实际日汇总。每个 timesheetId 的唯一片段约束仍需接入真实派生工时验证。未在本轮构造该新增模块的端到端错误。

## 6. 必要后续测试与完整 M3 距离

建议下一步重点是服务契约与整链，不为纯实现镜像重复测试：

1. 总量 10000/10001 rows 跨 component，以及 250/251 components 的容量边界；当前主测试明确了单项 5000 边界，但不能据此替代总界限。
2. 分页/跨工地顺序不改变同一业务 component 的金额；费率版本确实不同才拆项，并解释舍入差。
3. minute/hour/day/occurrence/period 与实际冻结费率转换；SGD 限定、未知量不当 0、缺费率阻止。
4. 真实 approved 无薪与明确 absence 来源相交，只采用 union；时薪/月薪防重复扣，C3D 资金单位不串用。
5. 全业务日非线性调整先完成，再分配跨月实际日期；缺某片、超出既有两日 rich 窗口、原量与调整后量双选均不能静默入账；按日手工 canonical 来源不错误套 rich 限制。
6. 草稿→来源重验→批准原子 claims；并发双采用、策略/工时/假期更改、跨夜外月保护，以及既有借支/银行占用均要有服务和 HTTP 证据。
7. 新 source 工资单批准后仍需显式发布才员工可见；员工签收不等于付款。所有 API/HTML/旧 APK 入口统一 origin/visibility，legacy_manual 原 approved 可读且无伪造 source/publishedAt。

本内核不覆盖：源选择/快照/claims、政策有效期与权限、发布/签收、原批准整人整月保守锁及外月保护、银行与付款/冲正兼容、成本和法定项目、正规已付调整/补发/封账。保留整个 M1–M6 与 181 检查点目标，不能以纯数学通过宣称 M3 完成。
