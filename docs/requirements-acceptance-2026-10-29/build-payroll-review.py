import json
from pathlib import Path
out=Path('docs/requirements-acceptance-2026-10-29/payroll-review.json')
pay='docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap'
ops='docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap'
def item(status,note,*paths):return {'status':status,'note':note,'evidence':list(paths)}
p='部分验证'; g='存在缺口'; u='待验证'
rows={
'PAY-001':item(p,'预支服务和付款/退款历史有隔离测试；每类客户凭证与网页余额展开需验。',ops,'tests/hr-operations.test.ts:189'),
'PAY-002':item(p,'隔离测试覆盖多笔预支、多个工资及部分付款反查关联；两端网页逐笔反查尚未复验。',ops,'tests/hr-operations.test.ts:189'),
'PAY-003':item(p,'隔离测试覆盖分配并发、重试及冲正余额；不同数据库及所有撤销交叉组合待验。',ops,pay,'tests/hr-operations.test.ts:303','tests/hr-payroll-settlement.test.ts:501'),
'PAY-004':item(g,'现有预支申请、批准和实际发放状态分开；测试明确部分金额发放被拒绝，并非支持分次发放。',ops,'tests/hr-operations.test.ts:979'),
'PAY-005':item(p,'工资按整数分处理收入、扣减、预支等；不代表 CPF 等法定项目已具备。',ops,'tests/hr-operations.test.ts:922'),
'PAY-006':item(p,'来源窗口及跨月来源保护已有实现；多人多原单补发和所有月中月末组合未验。',pay,'tests/hr-payroll-source-bridge.test.ts:92','tests/hr-payroll-settlement.test.ts:890'),
'PAY-007':item(g,'当前来源工资以个人为中心；未找到完整公司批次初始化的名单、排除原因与复制防重复规则。','src/blocks/hr/payroll-settlement/preview.tsx'),
'PAY-008':item(p,'测试验证无薪假、缺勤与来源工资去重及来源保护；没有报销业务来源，人工调整覆盖范围亦需单独验。',pay,'tests/hr-payroll-settlement.test.ts:656','src/modules/hr/payroll-settlement/validation.ts:50'),
'PAY-009':item(g,'工资政策版本和工资类型存在；计税及 CPF 工资类别未见完整引擎，不能以版本字段代替。','src/modules/hr/payroll-settlement/policy-validation.ts:31','src/config/hr/payroll-settlement.ts'),
'PAY-010':item(p,'已有原结算重新估值及防重复计算测试；未采用来源补发、多原单/任意差额与所有生效期间尚未覆盖。',pay,'tests/hr-payroll-adjustment-sources.test.ts:523'),
'PAY-011':item(p,'服务区分批准、支付与余额；仅隔离账本验证，真实银行回盘尚无证据。',ops,'tests/hr-operations.test.ts:189'),
'PAY-012':item(p,'隔离测试覆盖分次付款、反向记录及并发超付保护；真实支付凭证与银行回盘未验。',ops,'tests/hr-operations.test.ts:189','tests/hr-operations.test.ts:402'),
'PAY-013':item(g,'工资批准有制单复核限制；付款登记服务直接入账，不能称已有付款独立草稿与复核。',ops,'src/modules/hr/operations/payment-commands.ts:79'),
'PAY-014':item(p,'测试覆盖发布撤回与原工资不可修改，调整记录有原单重估；公司封账及任意已批来源重算未齐。',pay,'tests/hr-payroll-settlement.test.ts:315','tests/hr-payroll-settlement.test.ts:350','tests/hr-payroll-adjustment-sources.test.ts:426'),
'PAY-015':item(g,'有工资明细和来源计算；MOM 必需字段逐项符合性、现代可打印工资单 PDF 尚无验收证据。',pay,'src/blocks/hr/payroll-settlement/detail.tsx'),
'PAY-016':item(g,'隔离测试覆盖发布、撤回与已阅独立状态；现代 PDF、真实邮件投递及独立交付状态未找到完整能力。',pay,'tests/hr-payroll-settlement.test.ts:315'),
'PAY-017':item(p,'本轮测试核对批准时假额快照状态及来源；分期标记、脱敏账户完整组合、限时分享和下载未全面验证。',pay,'tests/hr-payroll-leave-snapshot.test.ts:213','src/blocks/hr/payroll-settlement/detail.tsx:235'),
'PAY-018':item(g,'当前概览显示基础人数/案件/待审等，不具备截图所列本期上期工资比较及零基数下钻完整证据。','src/blocks/hr/workspace/overview.tsx:74'),
'PAY-019':item(g,'未发现根据SC/PR身份、年龄、OW/AW/TW和生效版本自动计算的完整 CPF 引擎；不将工资普通扣减冒充该功能。','src/modules/hr/payroll-settlement/math.ts','src/modules/hr/core/company.ts:59'),
'PAY-020':item(g,'未发现 SDL 适用范围、上下限、舍入与来源版本的完整法定计算引擎；本条不作法律结论。','src/modules/hr/payroll-settlement/math.ts'),
'PAY-021':item(g,'未找到完整 FWL 雇主成本独立账本及禁止向员工转嫁的专门守卫；普通扣款检查不足以证明。','src/modules/hr/payroll-settlement/policy-validation.ts'),
'PAY-022':item(g,'普通扣款配置不等于按类别记录适用依据、同意、通知和限制；未找到完整闭环。','src/modules/hr/payroll-settlement/policy-validation.ts'),
'PAY-023':item(g,'预支或工资可分次付款，但未发现工资在两银行/现金/支票之间按比例分摊及尾差处理。',ops,'tests/hr-operations.test.ts:189','src/modules/hr/bank-export/service.ts:278'),
'PAY-024':item(g,'未找到工资 Excel 导入的字段映射预览、逐行校验、批次去重和锁定保护完整入口。','src/blocks/hr/payroll-settlement-workspace.tsx'),
'PAY-025':item(p,'来源工资的输入/费率快照、独立审批和来源变化保护经隔离服务测试；不是完整法定引擎或客户数据验收。',pay,'tests/hr-payroll-settlement.test.ts:170','tests/hr-payroll-settlement.test.ts:241')}
assert len(rows)==25
for c in rows.values():
 for e in c['evidence']:
  path=e.rsplit(':',1)[0] if ':' in e and e.rsplit(':',1)[1].isdigit() else e
  assert Path(path).is_file(),e
out.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Recorded 25 payroll checkpoint assessments, with unsupported scenarios retained.')
