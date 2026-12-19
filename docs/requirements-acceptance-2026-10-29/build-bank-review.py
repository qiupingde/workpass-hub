import json
from pathlib import Path

out=Path('docs/requirements-acceptance-2026-10-29/bank-review.json')
log='docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap'
def item(status,note,*paths):
    return {'status':status,'note':note,'evidence':[log,*paths]}
p='部分验证'; gap='存在缺口'; ext='待外部验收'
rows={
'BNK-001':item(p,'有按公司保存并审核格式配置；七家银行默认需确认，真实渠道版本及银行接受未验。','src/modules/hr/bank-export/formats/README.md','tests/hr-bank-formats.test.ts:182'),
'BNK-002':item(p,'更新原账户需另一用户确认、账号保留前导零且批次冻结；独立账户生效日期及历史迁移全情形待验。更正旧报告中双人复核未实现的过期结论。','tests/hr-bank-export.test.ts:1247','tests/hr-bank-formats.test.ts:194'),
'BNK-003':item(p,'隔离服务实测仅批准SGD工资、预留余额及禁止人工付款超付；真实银行结算未验。','tests/hr-bank-export.test.ts:392','tests/hr-bank-export.test.ts:465'),
'BNK-004':item(p,'批次可冻结已选工资；人员/工地/类别组合筛选、跨页选择与大规模完整行为未验证。','tests/hr-bank-export.test.ts:543','src/blocks/hr/bank-export-workspace/batch-creator.tsx'),
'BNK-005':item(p,'格式测试覆盖账户、金额、日期、BIC及字符校验；各银行真实限额、用途和本行渠道规范未验。','tests/hr-bank-formats.test.ts:251','tests/hr-bank-formats.test.ts:317'),
'BNK-006':item(gap,'模板未经配置不能导出；未找到独立内部复核 Excel 和无银行配置付款清单的完整入口。','tests/hr-bank-formats.test.ts:182','src/blocks/hr/bank-export-workspace.tsx'),
'BNK-007':item(p,'测试验证通用模板字段、编码/字节及UOB旧格式校验；不能证明所有银行现行规范已覆盖。','tests/hr-bank-formats.test.ts:404','tests/hr-bank-formats.test.ts:550'),
'BNK-008':item(p,'合成模板验证整数分、十进制输出与边界拒绝；每家实际模板最大金额及规则待验。','tests/hr-bank-formats.test.ts:194','tests/hr-bank-formats.test.ts:282'),
'BNK-009':item(p,'测试验证字符、CSV注入、Unicode与超长不能静默修复；客户银行允许字符、现场冻结文件对照未验。','tests/hr-bank-formats.test.ts:317','tests/hr-bank-formats.test.ts:453'),
'BNK-010':item(gap,'配置可以校验日期/假日；预计到账及不同银行实时截止、全面日历未证明已建模。','tests/hr-bank-formats.test.ts:352','src/modules/hr/bank-export/formats/README.md'),
'BNK-011':item(p,'隔离测试验证并发生成一个不可变工件及重下载冻结账户；实际银行上传及交接尚未验。','tests/hr-bank-export.test.ts:543'),
'BNK-012':item(p,'冻结导出及审计具有实现与服务测试；公司审核和保留策略、实际交接及该条所列每个字段仍需单独核对。','tests/hr-bank-export.test.ts:543','src/modules/hr/bank-export/service.ts'),
'BNK-013':item(gap,'本轮测试明确导出/记录提交不等于付款；实际网银待授权、已授权、处理中、在线同步未具备完整证据。','tests/hr-bank-export.test.ts:607'),
'BNK-014':item(gap,'可人工逐项对账并防重复；银行回执文件解析与批号、账号、币种自动校验导入未找到完整实现。','tests/hr-bank-export.test.ts:663','src/modules/hr/bank-export/reconciliation.ts'),
'BNK-015':item(p,'本轮测试验证单笔拒付释放、已支付不受影响以及退回冲正；失败重试指令与实际银行处理中结果需进一步验收。更正旧报告对拒付状态的过期表述。','tests/hr-bank-export.test.ts:1361','tests/hr-bank-export.test.ts:1419'),
'BNK-016':item(p,'服务区分取消未提交、银行取消证据、回账和冲正；不执行实际网银撤回/止付，真实银行状态未验。','tests/hr-bank-export.test.ts:607','tests/hr-bank-export.test.ts:1419'),
'BNK-017':item(p,'公司作用域、权限检查、账号加密遮罩和撤权阻止下载有测试；银行文件全独立复核状态与任意分权待验。','tests/hr-bank-export.test.ts:278','tests/hr-bank-export.test.ts:1118'),
'BNK-018':item(p,'隔离SQLite测试验证并发预留、手工付款互斥及幂等对账；不能推及生产D1或真实银行。','tests/hr-bank-export.test.ts:519','tests/hr-bank-export.test.ts:1155'),
'BNK-019':item(ext,'本轮只做合成模板和服务测试，未使用任何真实银行非执行测试模式，未有银行校验回执。','src/modules/hr/bank-export/formats/README.md'),
'BNK-020':item(gap,'格式未配置时不会冒充可上传；无银行配置下独立的内部核对清单入口未找到完整实现。','tests/hr-bank-formats.test.ts:182','src/blocks/hr/bank-export-workspace.tsx')}
names=['DBS/POSB','OCBC','UOB','Standard Chartered','HSBC','Maybank','CIMB','Citibank','Bank of China','ICBC','HL Bank']
for i,name in enumerate(names,21):
    extra='UOB有旧版格式和校验和的离线测试，但要求确认当前渠道及填充。' if i==23 else 'Maybank有旧标准ASCII子集离线测试，但不覆盖增强版且要求客户确认。' if i==26 else '尚无该客户当前渠道的完整规格、银行校验回执与接受证明。'
    rows[f'BNK-{i:03}']=item(ext,f'{name}：{extra}本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。','src/modules/hr/bank-export/formats/README.md','tests/hr-bank-formats.test.ts:182')
out.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Recorded 31 bank checkpoint assessments with real-bank boundary.')
