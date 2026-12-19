# M3A 来源与金额适配：独立审查

日期：2026-10-28。本轮为独立只读源码审查及 ignored 脚本中的纯适配函数反例，不改生产源、测试、主库或服务。适配器仍在开发；本文不声明已完成端到端工资验收。

## 已确证发现

| ID / 级别 | 位置与路径 | 实际反例 | 状态 |
| --- | --- | --- | --- |
| SA01 / MEDIUM | `source-money.ts` 的就业 `covered`；`source-data.ts` 就业集合；core `employmentSchema` | 正式就业输入允许 `ended` 且 `endOn=null`。旧适配把它当持续就业，31日月薪310000分全部计入、issues空；确认结束为15日则150000分 | 已通知根/后端；后端新增 unresolved blocker。独立第二轮实际得到 totals=null；已确认15日仍150000分 |
| SA02 / MEDIUM | `source-money.ts` 的 `add` 组件 key | 同一个 C3B 固定月 code/occurrence，两版各1/2数量、同1分费率，只有显示名称改变：原本同组件1分变两次舍入共2分。根任务建议追加等价费率反例，实测 per=1/2 与等价2/4也会把1分变2分 | 后端已改稳定业务组件身份和经济费率 BigInt 约分；独立第二轮两种反例都为1分。真实服务回归仍由后端执行 |
| SA03 / MEDIUM | `source-money.ts` 的 `mustDeduct` 与按月裁切的 `source-data.segmentWhere` | 已批准 managed 无薪申请2030-03-31周日至04-01周一，唯一收费480分钟在04-01。3月真实0收费，却因为日期范围进入3月且本月无segment，得到 `payroll_unpaid_coverage_missing`，阻断3月工资 | 已通知根/后端。此处须完整核验 managed 来源后区分“本月0收费”和“旧单确实无收费证据”，不得从当前日历猜0或取消完整源校验 |

SA03 采用的是合法的 M1 周一至五日历形状。纯反例只验证工资适配分支，未把它冒称重新走过真实 M1 申请/批准服务；已要求后端用真实跨月 M1 命令补回归。

## 实际执行证据

全部脚本在导入前把 DB URL 指向 memory，且只调用 `preparePayrollMoney`；没有数据库查询和业务写入。

- `source-money-independent-probe.ts/.json`：SA01 原失败；`-second` 同名脚本/结果：修复后复验，未覆盖原文件。
- `allowance-rounding-independent-probe.ts/.json`：SA02 显示名原失败；`-second`：修复后1分。
- `allowance-rate-equivalence-independent-probe.ts/.json`：SA02 等价分数原失败；`-second`：修复后1分。
- `unpaid-empty-month-independent-probe.ts/.json`：SA03 本月0收费原失败。

第2轮仅为适配函数的独立复验，不证明实际新政策链、C3B确认、工资批准、数据库竞争与发布门禁都通过。后端继续执行真实 service 测试，最终公共报告应引用其最终日志。

## 静态已检查且未发现新阻断的边界

1. 月薪以已确认覆盖日/当月总日数计算，月中工资政策按实际日期选版；同一金额组件先汇总后舍入。普通工时模式与固定月薪不同时发正常工时；canonical OT 与细桶互斥。
2. detailed/adjusted 先验证完整考勤计算与 linked 工时，再按业务日规则完成完整两日扣量分配；金额按实际日政策。两个工资月以稳定 group 和完整分配 fingerprint 约束，不把整日桶复制到两月。
3. confirmed_adjusted 的确认单可以真实覆盖某日但没有调整结果：保留计量单来源并使用 counted，不伪造调整政策/数量。若声明有调整则核对 before 与完整 counted。
4. C3B 津贴按已确认且仍新鲜的 statement 采用保存分数/费率，稳定 code+occurrence claim 不带可变版本。固定月跨版本分行共用一项 claim；不同已确认 statement 重复同组件会阻断，不静默相加。
5. 工资无薪以真实批准收费 segments 采用，不使用资金账户 day ticks；absence 只取明确提交区间。纯覆盖内核对两者重叠归无薪一次，缺勤取差集；未配置扣款的项不自动默认费率。
6. 来源指纹及写前 guard 覆盖本期已批准工时、就业、所选工资政策、假期/收费段、确认计量单、预支集合及已占用 claims；日期选择以当前真实集合为准，不仅绑定首20条列表。

## 范围限制

- 此处没有把 `source-time` 只支持已核验两日 rich 计算误称原始36小时事件均能计算；三实际日原始事件继续由原适配层明确拒绝，不能 slice 前两天。
- 当月没有工资/来源资格、员工可见性、原支付/银行锁、整人月保守锁、精确采用与撤销，以及新旧 API/HTML/旧 APK 门禁仍属于根/后端完整服务验收范围。
- 旧截图/Word 的完整工资发布、签收、成本、文件分享、封账与已付补发不能仅靠这些适配函数标记完成。完整目标不缩减。
