# 员工报销资格与额度

员工在报销新建表单选择类别和费用日期后，可查看当日资格、每次上限，以及月/年额度中的上限、待审批占用、已批准和可用金额。未设置、不限额和数值零分别显示；额度为当前查询结果，提交时仍由服务端检查。页面支持八种语言文字，查询失败提供重试。服务返回前重新核验人员雇佣与当前权限。

SQLite 和本地 D1 的报销服务、八语言文案与组件定向组合各 13/13，通过零额、未设置、不限额、畸形响应、身份切换隔离及同租户其他员工越权拒绝：`work/business-journey-20261029/claim-eligibility-safe-final-sqlite.log`、`claim-eligibility-safe-final-d1.log`。真实隔离 HTTP 本人查询返回 200，同公司其他员工查询返回 403，见 `work/business-journey-20261029/claims-recheck-live/eligibility-http-result.json`。

在 `127.0.0.2:3377` 的合成员工网页中，选择交通类别和 2026-10-31 后看到符合资格、每次/月/年不限额，以及月/年已批准 SGD 44.03；更改日期至 2026-11-01 后，月已批准变为 SGD 0.00，年金额保持。该网页验证使用当前 Vite 源码、合成数据库和合成账号；网页未覆盖所有八种语言、有限额及网络异常场景，未做真实生产数据或移动端验收。

独立正常功能复核覆盖有限、零、不限额、畸形旧响应及缓存错误、缅甸数字、初始身份和公司隔离，以及 QueryObserver 延迟旧响应模拟，SQLite/D1 相关隔离测试通过；证据 `work/business-journey-20261029/claim-eligibility-independent-ui-final.log` 和 `claim-eligibility-independent-ui-final.ts.txt`。未进行真实浏览器多账号切换，亦未人工验证全部语言翻译。正常合成网页月份切换测试发生在响应校验与会话隔离修复之前；修复后由组件及独立功能测试验证。

最终源码 SHA-256：`eligibility.tsx` `F867BAA5545FCCF9413A57DBBD213B912BD96C05240E3DAA3ED58A814D6B72B0`；`claims-workspace.tsx` `654C00598A8E071EBE3821F0CB116321743ED48CEAD16889F00B6666F2B2551B`；`claims/service.ts` `44756DB350DF38392597F4A4A7E3618BADD619607E506D6D33393CFB375910FC`。

后续在隔离合成公司发布“每次 SGD 0、每月 SGD 0、每年 SGD 50”的规则，真实 HTTP 与员工网页均显示每次 0、月可用 0、年可用 50；网页输入 SGD 1 并保存草稿时被额度规则拒绝。HTTP 记录 `work/business-journey-20261029/claims-recheck-live/eligibility-zero-http.json`。开发服务器首屏持续加载，改用现有构建的独立副本：客户端 `hr-claims-9h9ndDl1.js` SHA-256 `ED6414A756848285C55312EF18C0794FD2BE4FA14D698F6D4A4532E6E82DFF9E`，服务端 `hr-claims-xaXl8vqD.mjs` SHA-256 `88CC1DF7603621182FEA085FB1550A2C6D29C0B4CB13B6B520204131B135DF72`；两者均核对包含额度组件及响应校验文本。该证据不证明整个构建与当前工作树逐字一致，也不涵盖真实浏览器账号切换或网络恢复。
