# 未公开分次预支：独立守卫复核

2026-11-01；测试仅使用隔离合成 SQLite 和本地 workerd D1，未连接真实数据或调用银行。被测 `src/modules/hr/operations/advance-installment-staged.ts` SHA-256 `977E1820A0A4F74837E2EEAE4B8F3770424BA269154BD901B0EE2AC8132CA833`；财务投影 `operations/queries.ts` 为 `67918B2CF959CA794CE2B37B8C24BF2242E7B4EAEB4FD46A8B0FE38A6B0250A7`，工资候选 `payroll-settlement/reads.ts` 为 `0EA59B82D0CCD698F107C0D0345E9D41FCA6CCBDEAB275D52AB69B6A6DC34273`。源码若变化须重验。

业务命令注册表尚未引用该模块；财务 workspace 与工资候选遇到 staged 状态会返回升级错误，避免旧读模型把已付款显示为零或批准全额。内部函数目前拒绝任何工资预占或抵扣，因此不能认为分次预支已实现。

独立脚本 `work/business-journey-20261029/staged-advance-independent/audit.test.ts` 在 `sqlite-final3.log` 和 `d1-final3.log` 各通过五项：

1. 预检后修改批准依据或停用操作者，发放被拒且不写付款；
2. 原子批次前插入额外合成现金记录，超过批准额度的新发放被拒；
3. 冲正付款预读后该付款被删除，不会继续写入虚假冲正；
4. 退款冲正日期被注入为早于原退款日期时，后续写入被拒；
5. 对已过账付款分别注入错误人员、币种和公司，真实服务写入均被拒，覆盖 SQL 相关列实际执行。

现有余额计算依赖当前 posted/reversed 状态与日期，并非经验证的逐日 as-of 报表；同一天内事件顺序只有日期精度。尚需实现和审查逐笔资金、工资分配及更正、回滚、历史数据迁移、银行预留、旧客户端门控、Android 和生产交互。测试中的数据篡改/竞态为故障注入，不表示现有公开 API 能制造这些状态；不证明任意历史谱系、跨数据库隔离级别或真实并发与外部支付均安全。
