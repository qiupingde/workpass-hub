# 合成报销审批与状态联动

沿用 `claim-duplicate-web-journey.md` 的隔离合成公司和员工，原网页提交的 SGD 14.40 报销从待审批继续验证。真实本地 HTTP 使用合成独立主管、员工及财务身份；主管待办包含该单，申请人及同公司另一员工直接审批均返回 403。

主管通过实际 `decide` 接口批准，同幂等键重试返回同一结果；员工详情及财务列表均显示 `approved`、SGD 14.40。结果存于 `work/business-journey-20261029/claims-recheck-live/approval-result.json`。主管网页加载后曾显示该待办，在 HTTP 批准后点击网页刷新显示“暂无记录”。

上述 SGD 14.40 申请的批准由真实 HTTP 操作完成。后续沿用隔离环境中的另一张 SGD 17.63 合成待办，独立主管实际在网页打开该单、填写审批意见并点击“批准”；页面显示“已批准”，待审批列表为空。真实服务复核该单审批人为合成主管，员工详情和财务列表均为 `approved`、SGD 17.63，主管待办不再包含该单；记录 `work/business-journey-20261029/claims-recheck-live/ui-approval-result.json`。测试没有登记付款或进行银行交易；财务网页的已批准状态、真实生产数据及其他语言未在本次浏览器验收。
