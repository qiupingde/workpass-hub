# 工资付款日期：隔离回归

后续更新：人工工资付款及银行实际事件现按租户配置时区计算业务日；下文的新加坡日期是前一轮验证基线。最新实现和测试范围见 [人工付款日期](payroll-payment-tenant-clock.md)及[银行事件日期](bank-event-tenant-clock.md)；银行计划付款日期仍按新加坡渠道规则处理。

新增人工工资付款及工资付款冲正不得晚于新加坡业务当天的校验；原有请求回执先恢复，已有历史流水不会自动更改。SQLite 与本地 D1 的定向测试各 2 项通过，覆盖 UTC/新加坡跨日、当天和未来日期、无部分写入，以及真实合成历史付款对应的回执重放。银行和预支路径不在这次修改内，当前规则不是租户独立时区。

两数据库的传统运营回归各 29 项通过；模拟时钟固定在 2031 年后的来源工资回归各 29 项通过，原有 2030 年工资及付款时间未被改写。此时钟仅用于测试进程，不影响生产。不同套件的银行未来付款日期与人工已发生付款日期要求相反，工资窗口用例在对应付款日当天验证两者。

这些回归使用合成数据，不证明真实银行付款、所有工资组合或所有租户时区。完整动态验收仍需进行。

额外回归：工资窗口 SQLite/D1 各 34 项通过，预支与工资更正的旧路径 SQLite/D1 各 16 项通过；不限额请假 SQLite 7 项通过，隔离排班工资跨月 SQLite/D1 各 1 项通过。测试时间根据夹具设为相关业务时间之后，工资窗口的银行批次测试则设为付款日当天。排班工资测试使用仅测试用途的候选数据库约束，不代表生产迁移已部署。

可复核输出：[工资窗口 SQLite](evidence/payroll-window-clock-sqlite.log.txt)、[工资窗口 D1](evidence/payroll-window-clock-d1.log.txt)、[工资更正 SQLite](evidence/payroll-legacy-clock-sqlite.log.txt)、[工资更正 D1](evidence/payroll-legacy-clock-d1.log.txt)、[排班工资 SQLite](evidence/roster-payroll-clock-sqlite.log.txt)、[排班工资 D1](evidence/roster-payroll-clock-d1.log.txt)、[不限额请假 SQLite](evidence/unlimited-leave-clock-sqlite.log.txt)。
