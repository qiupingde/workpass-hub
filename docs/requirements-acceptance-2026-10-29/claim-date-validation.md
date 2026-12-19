# 报销日期校验和收据能力边界

2026-11-02 核查报销手工输入路径：日期校验原先对无法解析的日期调用 `toISOString()`，会抛出 `RangeError`，而不是返回日期字段的常规校验错误。现先检查日期是否有效，再比较规范化后的日期，仍拒绝不存在的日期。定向测试分别覆盖收据和里程输入的闰日、非闰日、非法月份和非日期字符串：[测试输出](evidence/claim-date-validation.log.txt)。报销服务回归在隔离 [SQLite](evidence/claim-date-regression-sqlite.log.txt) 和 [本机 D1](evidence/claim-date-regression-d1.log.txt) 各通过 24 项，使用合成数据；不证明 Web 或 Android 的全部日期控件和错误文案。

现有报销界面支持手工收据和附件关联；先前 [Android 隔离模拟器验收](../claims-acceptance-2026-10-29/android-multi-receipt.md) 已覆盖两条收据分别关联附件、提交和独立主管审批。该证据使用固定的历史测试包及合成数据，不代表真机或本次构建已复验。先前 [网页验收](../claims-acceptance-2026-10-29/multi-receipt-browser.md) 覆盖两条手工收据，但文件选择器限制使网页多附件上传未验。

收据 OCR 适配器当前返回 `OCR_NOT_CONNECTED`，不能据此宣称支持识别或人工核对 OCR 建议；现有手工输入不能替代该能力。CLM-004 仍为存在缺口。
