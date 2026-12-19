# 随薪报销：实验银行链隔离测试（2026-10-29）

功能开关 `HR_PAYROLL_CLAIM_SOURCES_ENABLED` 默认关闭；下列测试在独立临时 SQLite 数据库或本地 workerd D1 内用合成数据显式启用。没有真实银行连接、真实转账或生产数据。

- `node --import tsx --test --test-name-pattern='experimental' tests/hr-payroll-settlement.test.ts`：4/4，[日志](experimental-sqlite.log)。
- `$env:HR_PAYROLL_SETTLEMENT_D1='1'; node --import tsx --test --test-name-pattern='experimental' tests/hr-payroll-settlement.test.ts`：4/4，[日志](experimental-d1.log)。
- `node --import tsx --test tests/hr-bank-export.test.ts tests/hr-bank-export-errors.test.ts`：26/26，[日志](bank-sqlite.log)。
- `$env:HR_BANK_EXPORT_D1='1'; node --import tsx --test tests/hr-bank-export.test.ts tests/hr-bank-export-errors.test.ts`：26/26，[日志](bank-d1.log)。
- `node --import tsx --test tests/hr-d1-migration-chain.test.ts`：4 通过、1 跳过（缺少系统 sqlite3 CLI；本地 workerd D1 的完整迁移链通过），[日志](migration.log)。
- `npx tsc --noEmit --pretty false`：退出码 0，[日志](tsc.log)为空是正常现象。

实验端到端覆盖两员工同一合成批次、每工资最多五笔报销、已批准工资来源、付款与银行预留竞态、导出/提交不等于已付款、缺证据拒绝、重复对账重放、对账纠错重开、二次对账、银行全额退回、单项退回不改变另一员工预留、取消剩余项目、银行拒绝、关闭开关后有凭证地释放和作废。银行回盘证据由操作员录入，不代表系统能验证银行。

2026-10-29 后续更新：实验性财务来源选择界面已接入，已批准工资的 `sourceCurrent` 判断已修复；后续定向测试包含关闭开关后已提交银行批次的成功回盘。隔离网页已演练两笔报销随薪审批、虚构银行提交、人工登记全额付款和退回，详见[浏览器验收记录](selector-browser-result.md)；该演练和上述历史日志不能代替全部场景或真实银行验证。

当前限制：仅月工资源模式、同公司/同员工/SGD、最多五笔报销、工资单次全额结算；单条工资的部分付款或部分退回、跨窗口、超过上限、历史手工工资来源均不支持并保持服务端阻断。银行批次可逐工资项目记录成功/失败，不能把一笔工资的部分回盘推断成已全额结清。同一工资不能混用手工报销与关联来源，但系统不能自动发现其他工资中手工报销与申请的重复。平台开关之上现有公司级配置和审计；配置网页已在隔离公司验证英文启用和中文关闭；其余语言、真实银行格式和回盘规范仍待验收。已有银行文件的实际提交状态须以银行证据确认。因此 CLM-008 不可标为完成，也不得开启生产。
