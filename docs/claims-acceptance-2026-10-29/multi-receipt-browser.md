# 报销多收据与外部付款浏览器验收（隔离数据）

固定构建、localhost:3288 和 `work/business-journey-20261029/claims-edit-browser/synthetic.db`，该库为合成库独立副本，单独迁移 0030；将合成员工以外的 `journey-hr` 在公司 A 角色设置为 finance。无生产数据或真实银行付款。

员工打开已有草稿，在网页修改用途、增加第 2 张手工收据并保存：SGD 12.00 + SGD 2.30，服务端合计 SGD 14.30。刷新、重新打开后两条日期、商户和金额仍在；原重复核对说明被清除，页面显示可能重复并要求再次核对。截图 `work/business-journey-20261029/claims-edit-browser/multi-receipt-persisted.png`。5/5 编辑、金额和八语言文案定向测试通过；此次正式构建 exit 0。

Chrome 文件选择器调用后报告扩展尚未开启本地文件访问，无法选择测试文件；未更改浏览器权限，没有绕过限制。网页上传和两条收据分别关联附件未完成浏览器验证，不得报告通过。原有自动化定向测试验证保存时已关联附件 ID 被保留，但不代表浏览器上传体验完成。

财务在网页打开合成已批准 SGD 12.00 报销，登记虚构的现金 SGD 4.00；数据库只读核对报销状态 partially_paid，paid_cents=400，allocated_cents=0；外部付款事实为 400、SGD、cash、SYNTHETIC-TEST-001、recorded。该操作只在隔离数据库登记，不涉及真实转账。截图 `finance-copy-failed.png` 保存发现的问题：财务列表状态、方式、日期、参考号及余额标签错位，纠正界面输入框、确认勾选和按钮文案也错位，暂停纠正并已交实现组修复。修复后的真实浏览器复验仍待完成。

财务字段修复后重新构建并在相同隔离库复验：SGD 4.00 合成记录正确显示“已登记”、日期 2026-10-29、现金、参考号 SYNTHETIC-TEST-001、合成凭证及未分配余额 SGD 8.00；纠正表单显示正确的原因、未发生付款确认及纠正按钮。实际纠正后页面显示“已纠正”、余额 SGD 12.00；只读数据库为 claim approved / paid_cents=0 / allocated_cents=0，付款事实 void / version=2。截图 `finance-copy-fixed.png`、`finance-corrected.png`。这一过程仅操作虚构测试事实，不是转账或退款。
